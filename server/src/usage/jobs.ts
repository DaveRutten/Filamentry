import { randomUUID } from "node:crypto";
import { NeedsLoginError, type CloudTask } from "../bambu/cloud.js";
import type { PrintJobRow, PrintUsageRow, Repo } from "../db/repo.js";
import type { JobSource, JobState, UsageMethod, UsageStatus } from "../db/schema.js";
import { slotLabel } from "../inventory/ams.js";
import { InventoryConflict, InventoryInvalid, InventoryNotFound } from "../inventory/errors.js";
import type { InventoryService } from "../inventory/service.js";
import type { Notifier } from "../notifications/service.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import { toBrief, type SpoolBrief } from "./brief.js";

/** The Bambu cloud as far as usage needs it. `BambuService` fits. */
export interface CloudSource {
  hasSession(): boolean;
  tasks(deviceId: string | undefined, limit?: number): Promise<{ tasks: CloudTask[] }>;
}

export interface JobLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

const quiet: JobLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export const START_MATCH_MS = 5 * 60_000;
const END_MATCH_MS = 15 * 60_000;
const READY_AFTER_MS = 5 * 60_000;
const NEW_JOB_PERCENT_DROP = 30;
const FINISHED_PERCENT = 99;
const DEFAULT_RETRY_MS = [30_000, 120_000, 600_000];
const round1 = (n: number) => Math.round(n * 10) / 10;
const ACTIVE_STATES = new Set(["PREPARE", "RUNNING", "PAUSE"]);

export interface UsageRowView {
  id: number;
  amsId: number | null;
  slotId: number;
  label: string;
  material: string | null;
  color: string | null;
  /** Null = unknown, fill in by hand. */
  grams: number | null;
  method: UsageMethod;
  /** Scaled from the slicer weight because the print did not finish. */
  estimated: boolean;
  booked: boolean;
  spool: SpoolBrief | null;
}

export interface JobView {
  id: string;
  printerId: string | null;
  printerName: string;
  title: string;
  startedAt: number;
  endedAt: number | null;
  durationSeconds: number | null;
  state: JobState;
  percent: number | null;
  layer: number | null;
  totalLayers: number | null;
  source: JobSource;
  usageStatus: UsageStatus;
  totalGrams: number | null;
  /** Any usage row is scaled from the slicer weight. */
  estimated: boolean;
  /** Rows that used a slot without a known spool. */
  unassigned: number;
  usage: UsageRowView[];
}

export interface ImportResult {
  /** Past jobs added (usage not booked). */
  imported: number;
  /** Jobs that were already known. */
  skipped: number;
  /** Live jobs without usage that got their numbers from the cloud. */
  resolved: number;
  /** Cloud tasks looked at. */
  seen: number;
}

/** Cloud task status to job state. Only 2 and 3 are believed; anything else stays "unknown" (to verify, see the logged statuses). */
export function stateFromCloudStatus(status: number | null): JobState {
  if (status === 2) return "finished";
  if (status === 3) return "failed";
  return "unknown";
}

/** AMS unit id from the cloud; the external holder shows up without one or with an id above the AMS range (to verify). */
export function normalizeAms(amsId: number | null): number | null {
  return amsId === null || amsId < 0 || amsId >= 128 ? null : amsId;
}

const stripTitle = (s: string) => s.trim().toLowerCase().replace(/\.(gcode\.3mf|3mf|gcode)$/, "");

function taskKey(t: CloudTask, serial: string): string | null {
  if (t.id) return `cloud:${t.id}`;
  return t.startTime ? `${t.deviceId ?? serial}:${t.startTime}` : null;
}

const parseTime = (s: string | null): number | null => {
  if (!s) return null;
  const n = Date.parse(s);
  return Number.isFinite(n) ? n : null;
};

/**
 * Print jobs from printer snapshots, and the usage they booked on spools.
 * A job is written the moment it starts, closed when the printer says it ended, and its grams come from the Bambu
 * cloud task of that print (slicer weight per slot). Nothing is booked twice: booking only happens through a
 * conditional status change on the job row.
 */
export class JobService {
  /** Last gcode state seen per printer in this process while connected: tells a live cancel from a missed end. */
  private lastState = new Map<string, string>();
  private inflight = new Set<string>();
  private running = new Set<Promise<void>>();
  private timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly repo: Repo,
    private readonly inventory: InventoryService,
    private readonly cloud: CloudSource,
    private readonly opts: { now?: () => number; logger?: JobLogger; retryDelaysMs?: number[]; notifier?: Notifier } = {},
  ) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }
  private get log(): JobLogger {
    return this.opts.logger ?? quiet;
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ---- lifecycle from snapshots ----

  /** Feed every printer snapshot. Synchronous; the cloud lookup after a job ends runs in the background. */
  onSnapshot(snap: PrinterSnapshot): void {
    if (snap.status !== "connected") {
      this.lastState.delete(snap.id);
      return;
    }
    const s = snap.summary;
    const state = s.gcodeState;
    if (snap.lastMessageAt === null || !state) return;
    const printer = this.repo.getPrinter(snap.id);
    if (!printer) return;
    const seenBefore = this.lastState.get(snap.id);
    this.lastState.set(snap.id, state);
    const at = this.now();
    const active = ACTIVE_STATES.has(state);
    let job = this.repo.findOpenJob(snap.id);

    if (job && active && this.looksLikeNewJob(job, snap)) {
      // The old job ended while nobody was watching and a new one started.
      this.end(job, "unknown");
      job = null;
    }
    if (job && !active) {
      if (state === "FINISH") this.end(job, "finished");
      else if (state === "FAILED") this.end(job, "failed");
      else if (state === "IDLE") this.end(job, seenBefore && ACTIVE_STATES.has(seenBefore) ? "cancelled" : "unknown");
      return;
    }
    if (!job && active) {
      job = this.start(snap, printer.name, at);
    }
    if (job && active) this.progress(job, snap, at);
  }

  private looksLikeNewJob(job: PrintJobRow, snap: PrinterSnapshot): boolean {
    const title = this.titleOf(snap);
    // At the very start the printer may still report the name of the previous print: that is a rename, not a new job.
    if (title && job.title && stripTitle(title) !== stripTitle(job.title)) return (job.percent ?? 0) >= 5;
    const p = snap.summary.percent;
    return p !== null && job.percent !== null && p < job.percent - NEW_JOB_PERCENT_DROP;
  }

  private titleOf(snap: PrinterSnapshot): string {
    return (snap.summary.subtaskName ?? snap.summary.gcodeFile ?? "").trim();
  }

  private start(snap: PrinterSnapshot, printerName: string, at: number): PrintJobRow {
    const s = snap.summary;
    const row: PrintJobRow = {
      id: randomUUID(),
      printerId: snap.id,
      printerName,
      title: this.titleOf(snap) || "Print",
      startedAt: at,
      endedAt: null,
      state: "running",
      percent: s.percent,
      layer: s.layer,
      totalLayers: s.totalLayers,
      lastSeenAt: at,
      source: "live",
      usageStatus: "pending",
      totalGrams: null,
      costTime: null,
      dedupeKey: null,
      cloudStatus: null,
      slotsSeen: [],
    };
    this.repo.insertJob(row);
    this.log.info({ jobId: row.id, title: row.title }, "print job started");
    return row;
  }

  private progress(job: PrintJobRow, snap: PrinterSnapshot, at: number): void {
    const s = snap.summary;
    const patch: Partial<PrintJobRow> = { lastSeenAt: at };
    if (s.percent !== null) patch.percent = s.percent;
    if (s.layer !== null) patch.layer = s.layer;
    if (s.totalLayers !== null) patch.totalLayers = s.totalLayers;
    const title = this.titleOf(snap);
    if (title && title !== job.title && (job.percent ?? 0) < 5) patch.title = title;
    // Which slot is feeding the print, with the spool that sits there now (identity follows the slot).
    const ref = s.trayNowKind === "ams" && s.trayNowAms !== null && s.trayNowSlot !== null ? { amsId: s.trayNowAms, slotId: s.trayNowSlot } : s.trayNowKind === "external" ? { amsId: null, slotId: 0 } : null;
    if (ref && !job.slotsSeen.some((x) => x.amsId === ref.amsId && x.slotId === ref.slotId)) {
      const spoolId = this.repo.findActiveAssignmentBySlot(job.printerId ?? "", ref.amsId, ref.slotId)?.spoolId ?? null;
      patch.slotsSeen = [...job.slotsSeen, { amsId: ref.amsId, slotId: ref.slotId, spoolId }];
    }
    this.repo.updateJob(job.id, patch);
  }

  /** Closes a running job and starts the usage lookup. Only the first call for a job does anything. */
  private end(job: PrintJobRow, state: JobState): void {
    const at = this.now();
    const done = this.repo.closeJob(job.id, {
      state,
      endedAt: at,
      lastSeenAt: at,
      percent: state === "finished" ? 100 : job.percent,
      usageStatus: "pending",
    });
    if (!done) return;
    this.log.info({ jobId: job.id, state }, "print job ended");
    this.resolveInBackground(job.id, 0);
  }

  // ---- usage from the cloud ----

  private resolveInBackground(jobId: string, attempt: number, final = false): void {
    const p: Promise<void> = this.resolve(jobId, attempt, final)
      .catch((e: unknown) => this.log.error({ jobId, err: (e as Error).message }, "usage lookup failed"))
      .finally(() => this.running.delete(p));
    this.running.add(p);
  }

  /** Resolves when no usage lookup is running (retries waiting on a timer do not count). For tests and shutdown. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  /** Jobs that ended without usage (restart, cloud not ready): try again. Call on startup and when a printer connects. */
  retryPending(): void {
    const staleBefore = this.now() - 60 * 60_000;
    for (const j of this.repo.listJobsByUsageStatus("pending")) this.resolveInBackground(j.id, 0, (j.endedAt ?? 0) < staleBefore);
  }

  /**
   * Find the cloud task of a finished job and book its usage. When the cloud has nothing (yet) it tries again
   * after 30 s, 2 min and 10 min; then the job keeps "unknown" usage that can be filled in by hand.
   */
  async resolve(jobId: string, attempt = 0, final = false): Promise<void> {
    if (this.inflight.has(jobId)) return;
    this.inflight.add(jobId);
    try {
      const job = this.repo.getJob(jobId);
      if (!job || job.state === "running" || (job.usageStatus !== "pending" && job.usageStatus !== "unknown")) return;
      const printer = job.printerId ? this.repo.getPrinter(job.printerId) : null;
      if (!printer || !this.cloud.hasSession()) {
        this.markUnknown(job);
        return;
      }
      let tasks: CloudTask[];
      try {
        tasks = (await this.cloud.tasks(printer.serial, 20)).tasks;
      } catch (e) {
        if (e instanceof NeedsLoginError || !this.scheduleRetry(jobId, attempt, final)) this.markUnknown(job);
        return;
      }
      const task = this.matchTask(job, printer.serial, tasks);
      if (!task) {
        if (!this.scheduleRetry(jobId, attempt, final)) this.markUnknown(job);
        return;
      }
      this.applyTask(job, task, printer.serial);
    } finally {
      this.inflight.delete(jobId);
    }
  }

  private scheduleRetry(jobId: string, attempt: number, final: boolean): boolean {
    const delays = this.opts.retryDelaysMs ?? DEFAULT_RETRY_MS;
    if (final || attempt >= delays.length) return false;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.resolveInBackground(jobId, attempt + 1);
    }, delays[attempt]);
    timer.unref?.();
    this.timers.add(timer);
    return true;
  }

  /** The cloud task of this job: started within a few minutes of it, else the same title ending around the same time. */
  matchTask(job: PrintJobRow, serial: string, tasks: CloudTask[]): CloudTask | null {
    const now = this.now();
    const free = tasks.filter((t) => {
      const key = taskKey(t, serial);
      if (!key) return false;
      const owner = this.repo.findJobByDedupeKey(key);
      if (owner && owner.id !== job.id) return false;
      return t.endTime !== null || (job.endedAt !== null && now - job.endedAt > READY_AFTER_MS);
    });
    let best: { task: CloudTask; gap: number } | null = null;
    for (const t of free) {
      const st = parseTime(t.startTime);
      if (st === null) continue;
      const gap = Math.abs(st - job.startedAt);
      if (gap <= START_MATCH_MS && (!best || gap < best.gap)) best = { task: t, gap };
    }
    if (best) return best.task;
    const title = stripTitle(job.title);
    const byTitle = free
      .filter((t) => stripTitle(t.title) === title)
      .filter((t) => {
        const end = parseTime(t.endTime);
        return end === null || job.endedAt === null || Math.abs(end - job.endedAt) <= END_MATCH_MS;
      });
    // Newest first is how the cloud lists them.
    return byTitle[0] ?? null;
  }

  /** The job has no usable cloud data: keep one empty row per slot that was used, for the owner to fill in. */
  private markUnknown(job: PrintJobRow): void {
    const fresh = this.repo.transaction(() => {
      const moved = this.repo.updateJobIfUsage(job.id, ["pending", "unknown"], { usageStatus: "unknown" });
      if (!moved) return false;
      if (this.repo.listUsage([job.id]).length > 0) return false;
      for (const s of job.slotsSeen) {
        this.repo.insertUsage({ jobId: job.id, spoolId: this.spoolFor(job, s), amsId: s.amsId, slotId: s.slotId, grams: null, method: "manual", material: null, color: null, booked: false });
      }
      return true;
    });
    if (fresh) this.notifyEnd(job.id);
  }

  /**
   * Tells the owner how a print ended: finished and booked, stopped (with what was booked), or finished with a
   * tray that has no spool linked (then only the "needs a spool" message, which links to Prints).
   */
  private notifyEnd(jobId: string): void {
    const n = this.opts.notifier;
    const job = this.repo.getJob(jobId);
    if (!n || !job || job.source !== "live" || job.state === "running" || job.state === "unknown") return;
    const rows = this.repo.listUsage([jobId]);
    const grams = Math.round(rows.filter((r) => r.booked).reduce((a, r) => a + (r.grams ?? 0), 0));
    const unlinked = rows.filter((r) => r.spoolId === null).length;
    const params = { title: job.title, printer: job.printerName, grams };
    const link = { type: "job" as const, id: jobId };
    const dedupeKey = `job:${jobId}`;
    if (job.state === "finished") {
      if (unlinked > 0) n.notify({ kind: "print", level: "warning", titleKey: "notif.print_needs_spool.title", bodyKey: "notif.print_needs_spool.body", params: { ...params, count: unlinked }, link: { type: "prints" }, dedupeKey });
      else if (job.usageStatus === "booked") n.notify({ kind: "print", level: "good", titleKey: "notif.print_finished.title", bodyKey: "notif.print_finished.body", params, link, dedupeKey });
    } else {
      n.notify({ kind: "print", level: job.state === "failed" ? "error" : "warning", titleKey: job.state === "failed" ? "notif.print_failed.title" : "notif.print_cancelled.title", bodyKey: "notif.print_stopped.body", params, link, dedupeKey });
    }
  }

  /** The spool in a slot during a job: the one seen when the slot was first used, else the one sitting there now. */
  private spoolFor(job: PrintJobRow, ref: { amsId: number | null; slotId: number }): string | null {
    const seen = job.slotsSeen.find((x) => x.amsId === ref.amsId && x.slotId === ref.slotId)?.spoolId;
    const id = seen ?? (job.printerId ? this.repo.findActiveAssignmentBySlot(job.printerId, ref.amsId, ref.slotId)?.spoolId : null) ?? null;
    return id && this.repo.getSpool(id) ? id : null;
  }

  private decideState(job: PrintJobRow, task: CloudTask): JobState {
    if (job.state !== "unknown") return job.state;
    const fromCloud = stateFromCloudStatus(task.status);
    if (fromCloud !== "unknown") return fromCloud;
    return job.percent !== null && job.percent >= FINISHED_PERCENT ? "finished" : "cancelled";
  }

  /** Writes the usage of a task onto a job and books it. Idempotent: only the first call for a pending/unknown job wins. */
  private applyTask(job: PrintJobRow, task: CloudTask, serial: string): void {
    const state = this.decideState(job, task);
    const factor = state === "finished" ? 1 : job.percent === null ? null : Math.max(0, Math.min(1, job.percent / 100));
    // Slots of the task, with equal slots added up.
    const grams = new Map<string, { amsId: number | null; slotId: number; weight: number; material: string | null; color: string | null }>();
    for (const sl of task.slots) {
      if (sl.weight === null || sl.weight <= 0) continue;
      const amsId = normalizeAms(sl.amsId);
      const slotId = amsId === null ? 0 : (sl.slotId ?? 0);
      const k = `${amsId}:${slotId}`;
      const cur = grams.get(k);
      if (cur) cur.weight += sl.weight;
      else grams.set(k, { amsId, slotId, weight: sl.weight, material: sl.filamentType, color: sl.sourceColor });
    }
    // A task without a slot mapping but one used slot: all grams belong to that slot.
    if (grams.size === 0 && task.weight !== null && task.weight > 0 && job.slotsSeen.length === 1) {
      const only = job.slotsSeen[0]!;
      grams.set(`${only.amsId}:${only.slotId}`, { amsId: only.amsId, slotId: only.slotId, weight: task.weight, material: null, color: null });
    }
    const key = taskKey(task, serial);
    const ok = this.repo.transaction(() => {
      // Joined in the middle of a print (restart, late connect): the cloud knows the real start.
      const cloudStart = parseTime(task.startTime);
      const moved = this.repo.updateJobIfUsage(job.id, ["pending", "unknown"], {
        ...(cloudStart !== null && cloudStart < job.startedAt ? { startedAt: cloudStart } : {}),
        state,
        dedupeKey: key,
        cloudStatus: task.status,
        totalGrams: task.weight,
        costTime: task.costTime !== null ? Math.round(task.costTime) : null,
        usageStatus: grams.size > 0 && factor !== null ? "booked" : "unknown",
      });
      if (!moved) return false;
      this.repo.deleteUnbookedUsage(job.id);
      if (grams.size === 0 || factor === null) {
        for (const s of job.slotsSeen) this.repo.insertUsage({ jobId: job.id, spoolId: this.spoolFor(job, s), amsId: s.amsId, slotId: s.slotId, grams: null, method: "manual", material: null, color: null, booked: false });
        return true;
      }
      const method: UsageMethod = factor === 1 ? "slicer" : "slicer-scaled";
      const at = job.endedAt ?? this.now();
      for (const g of grams.values()) {
        const spoolId = this.spoolFor(job, g);
        const amount = round1(g.weight * factor);
        const row = this.repo.insertUsage({ jobId: job.id, spoolId, amsId: g.amsId, slotId: g.slotId, grams: amount, method, material: g.material, color: g.color, booked: false });
        if (spoolId && amount > 0) this.book(row, job.title, at);
      }
      return true;
    });
    if (ok) {
      this.log.info({ jobId: job.id, state, cloudStatus: task.status }, "print usage booked");
      this.notifyEnd(job.id);
    }
  }

  /** Writes the `used` event for a row and marks it booked. Call inside a transaction. */
  private book(row: PrintUsageRow, title: string, at: number): void {
    const spoolId = row.spoolId!;
    const j = this.repo.getSpool(spoolId);
    if (!j) return;
    if (j.spool.status === "sealed") {
      this.repo.updateSpool(spoolId, { status: "open", openedAt: at, updatedAt: at });
      this.repo.insertEvent({ spoolId, at, kind: "opened", deltaGrams: 0, grossMeasured: null, note: title, source: "printer" });
    }
    this.repo.insertEvent({ spoolId, at, kind: "used", deltaGrams: -round1(row.grams!), grossMeasured: null, note: title, source: "printer" });
    this.repo.updateUsage(row.id, { booked: true });
    this.repo.updateSpool(spoolId, { updatedAt: this.now() });
  }

  // ---- changing usage by hand ----

  private jobOrThrow(id: string): PrintJobRow {
    const j = this.repo.getJob(id);
    if (!j) throw new InventoryNotFound("Print not found");
    return j;
  }

  private usageOrThrow(jobId: string, usageId: number): PrintUsageRow {
    const u = this.repo.getUsage(usageId);
    if (!u || u.jobId !== jobId) throw new InventoryNotFound("Usage row not found");
    return u;
  }

  private requireEditable(job: PrintJobRow): void {
    if (job.state === "running" || job.usageStatus === "pending") throw new InventoryConflict("This print has no usage yet. Wait for it to finish.", "not_ready");
  }

  /** Bookings follow the job: only a booked or unknown job writes spool events; an imported one just edits the row. */
  private writesEvents(job: PrintJobRow): boolean {
    return job.usageStatus === "booked" || job.usageStatus === "unknown";
  }

  private checkSpool(id: string): void {
    if (!this.repo.getSpool(id)) throw new InventoryInvalid("Spool not found");
  }

  /**
   * Move usage to another spool and/or change its grams. Events stay honest: nothing is deleted; the old spool gets
   * a compensating `adjusted` event and the new one a `used` event.
   */
  updateUsage(jobId: string, usageId: number, change: { spoolId?: string | null; grams?: number }): JobView {
    const job = this.jobOrThrow(jobId);
    this.requireEditable(job);
    const row = this.usageOrThrow(jobId, usageId);
    if (change.spoolId) this.checkSpool(change.spoolId);
    const spoolId = change.spoolId !== undefined ? change.spoolId : row.spoolId;
    const grams = change.grams !== undefined ? round1(change.grams) : row.grams;
    this.repo.transaction(() => {
      const at = this.now();
      const writes = this.writesEvents(job);
      let booked = row.booked;
      if (writes) {
        const sameSpool = row.booked && row.spoolId === spoolId && grams !== null && grams > 0;
        if (sameSpool) {
          if (grams !== row.grams) this.adjust(row.spoolId!, round1(row.grams! - grams), `Print corrected: ${job.title}`, at);
        } else {
          if (row.booked && row.spoolId && row.grams !== null) this.adjust(row.spoolId, round1(row.grams), `Print reassigned: ${job.title}`, at);
          booked = false;
          if (spoolId && grams !== null && grams > 0) {
            this.book({ ...row, spoolId, grams }, job.title, job.endedAt ?? at);
            booked = true;
          }
        }
      }
      this.repo.updateUsage(usageId, { spoolId, grams, booked, method: change.grams !== undefined && change.grams !== row.grams ? "manual" : row.method });
      this.settle(job.id);
    });
    return this.jobView(jobId);
  }

  private adjust(spoolId: string, delta: number, note: string, at: number): void {
    if (!this.repo.getSpool(spoolId) || delta === 0) return;
    this.repo.insertEvent({ spoolId, at, kind: "adjusted", deltaGrams: delta, grossMeasured: null, note, source: "printer" });
    this.repo.updateSpool(spoolId, { updatedAt: at });
  }

  /** A job whose rows all have grams is no longer "unknown". */
  private settle(jobId: string): void {
    const rows = this.repo.listUsage([jobId]);
    if (rows.length > 0 && rows.every((r) => r.grams !== null)) this.repo.updateJobIfUsage(jobId, ["unknown"], { usageStatus: "booked" });
  }

  /** A slot that was used but is missing from the list (no cloud data, no slot seen). */
  addUsage(jobId: string, input: { amsId: number | null; slotId: number; grams: number; spoolId?: string | null }): JobView {
    const job = this.jobOrThrow(jobId);
    this.requireEditable(job);
    if (input.spoolId) this.checkSpool(input.spoolId);
    if (this.repo.listUsage([jobId]).some((r) => r.amsId === input.amsId && r.slotId === input.slotId)) {
      throw new InventoryConflict("This slot is already listed for this print", "duplicate_slot");
    }
    const ref = { amsId: input.amsId, slotId: input.slotId };
    const spoolId = input.spoolId !== undefined ? input.spoolId : this.spoolFor(job, ref);
    this.repo.transaction(() => {
      const row = this.repo.insertUsage({ jobId, spoolId, amsId: input.amsId, slotId: input.slotId, grams: round1(input.grams), method: "manual", material: null, color: null, booked: false });
      if (this.writesEvents(job) && spoolId && row.grams! > 0) this.book(row, job.title, job.endedAt ?? this.now());
      this.settle(jobId);
    });
    return this.jobView(jobId);
  }

  /** Book an imported past job. `spools` maps usage row ids to the spool that really was used; rows without one stay unassigned. */
  bookJob(jobId: string, spools: Record<number, string | null> = {}): JobView {
    const job = this.jobOrThrow(jobId);
    if (job.usageStatus !== "not_booked" && job.usageStatus !== "skipped") throw new InventoryConflict("This print is already booked", "already_booked");
    for (const v of Object.values(spools)) if (v) this.checkSpool(v);
    this.repo.transaction(() => {
      const moved = this.repo.updateJobIfUsage(jobId, ["not_booked", "skipped"], { usageStatus: "booked" });
      if (!moved) return;
      const at = job.endedAt ?? this.now();
      for (const r of this.repo.listUsage([jobId])) {
        const spoolId = spools[r.id] !== undefined ? spools[r.id]! : r.spoolId;
        if (spoolId !== r.spoolId) this.repo.updateUsage(r.id, { spoolId });
        if (spoolId && r.grams !== null && r.grams > 0 && !r.booked) this.book({ ...r, spoolId }, job.title, at);
      }
    });
    return this.jobView(jobId);
  }

  /** Decide not to book a past job. */
  skipJob(jobId: string): JobView {
    const job = this.jobOrThrow(jobId);
    if (job.usageStatus !== "not_booked" && job.usageStatus !== "unknown") throw new InventoryConflict("This print cannot be skipped", "not_skippable");
    this.repo.updateJob(jobId, { usageStatus: "skipped" });
    return this.jobView(jobId);
  }

  /** Look for the cloud task again, for a job whose usage is unknown. Refused when something was already booked by hand. */
  async refreshUsage(jobId: string): Promise<JobView> {
    const job = this.jobOrThrow(jobId);
    if (job.usageStatus !== "unknown" && job.usageStatus !== "pending") throw new InventoryConflict("This print already has usage", "not_unknown");
    if (this.repo.listUsage([jobId]).some((r) => r.booked || r.grams !== null)) throw new InventoryConflict("Usage was already filled in by hand", "has_manual_usage");
    if (job.usageStatus === "unknown") this.repo.updateJobIfUsage(jobId, ["unknown"], { usageStatus: "pending" });
    await this.resolve(jobId, 0, true);
    return this.jobView(jobId);
  }

  // ---- backfill ----

  /**
   * Add recent cloud prints as past jobs. Nothing is booked: the inventory was registered with what was left today.
   * A live job without usage that matches a task gets that task's numbers instead of a duplicate.
   */
  async importFromCloud(opts: { days: number; printerId?: string }): Promise<ImportResult> {
    if (!this.cloud.hasSession()) throw new NeedsLoginError();
    const printers = this.repo.listPrinters().filter((p) => !opts.printerId || p.id === opts.printerId);
    if (opts.printerId && printers.length === 0) throw new InventoryNotFound("Printer not found");
    const cutoff = this.now() - opts.days * 86_400_000;
    const result: ImportResult = { imported: 0, skipped: 0, resolved: 0, seen: 0 };
    const statuses: Record<string, number> = {};
    for (const p of printers) {
      const { tasks } = await this.cloud.tasks(p.serial, 50);
      for (const t of tasks) {
        const key = taskKey(t, p.serial);
        const start = parseTime(t.startTime);
        if (!key || start === null || start < cutoff) continue;
        result.seen++;
        statuses[String(t.status)] = (statuses[String(t.status)] ?? 0) + 1;
        if (this.repo.findJobByDedupeKey(key)) {
          result.skipped++;
          continue;
        }
        const near = this.repo.listJobsStartedNear(p.id, start, START_MATCH_MS).find((j) => j.state !== "running" && j.dedupeKey === null);
        if (near) {
          if (near.usageStatus === "pending" || near.usageStatus === "unknown") {
            if (!this.repo.listUsage([near.id]).some((r) => r.booked || r.grams !== null)) {
              this.applyTask(near, t, p.serial);
              result.resolved++;
              continue;
            }
          }
          result.skipped++;
          continue;
        }
        if (this.repo.listJobsStartedNear(p.id, start, START_MATCH_MS).length > 0) {
          result.skipped++;
          continue;
        }
        this.insertPast(p.id, p.name, t, key, start);
        result.imported++;
      }
    }
    this.log.info({ ...result, cloudStatuses: statuses }, "cloud prints imported");
    return result;
  }

  private insertPast(printerId: string, printerName: string, t: CloudTask, key: string, start: number): void {
    const end = parseTime(t.endTime);
    const state = stateFromCloudStatus(t.status);
    const id = randomUUID();
    this.repo.transaction(() => {
      this.repo.insertJob({
        id,
        printerId,
        printerName,
        title: t.title || "Print",
        startedAt: start,
        endedAt: end,
        state,
        percent: state === "finished" ? 100 : null,
        layer: null,
        totalLayers: null,
        lastSeenAt: end ?? start,
        source: "backfill",
        usageStatus: "not_booked",
        totalGrams: t.weight,
        costTime: t.costTime !== null ? Math.round(t.costTime) : null,
        dedupeKey: key,
        cloudStatus: t.status,
        slotsSeen: [],
      });
      // Past prints that did not finish carry the full slicer weight: how far they got is not known. Edit by hand.
      for (const sl of t.slots) {
        if (sl.weight === null || sl.weight <= 0) continue;
        const amsId = normalizeAms(sl.amsId);
        this.repo.insertUsage({ jobId: id, spoolId: null, amsId, slotId: amsId === null ? 0 : (sl.slotId ?? 0), grams: round1(sl.weight), method: "slicer", material: sl.filamentType, color: sl.sourceColor, booked: false });
      }
    });
  }

  // ---- reading ----

  jobView(id: string): JobView {
    const job = this.jobOrThrow(id);
    return this.views([job])[0]!;
  }

  listJobs(opts: { limit: number; offset: number; printerId?: string; needsSpool?: boolean }): { jobs: JobView[]; total: number } {
    return { jobs: this.views(this.repo.listJobs(opts)), total: this.repo.countJobs(opts.printerId, opts.needsSpool) };
  }

  private views(jobs: PrintJobRow[]): JobView[] {
    const rows = this.repo.listUsage(jobs.map((j) => j.id));
    const spools = new Map(this.inventory.listSpools({ includeArchived: true }).map((s) => [s.id, toBrief(s)]));
    return jobs.map((j) => {
      const usage: UsageRowView[] = rows
        .filter((r) => r.jobId === j.id)
        .map((r) => ({
          id: r.id,
          amsId: r.amsId,
          slotId: r.slotId,
          label: slotLabel(r.amsId, r.slotId),
          material: r.material,
          color: r.color,
          grams: r.grams,
          method: r.method,
          estimated: r.method === "slicer-scaled",
          booked: r.booked,
          spool: r.spoolId ? (spools.get(r.spoolId) ?? null) : null,
        }));
      const duration = j.endedAt !== null ? Math.round((j.endedAt - j.startedAt) / 1000) : j.costTime;
      return {
        id: j.id,
        printerId: j.printerId,
        printerName: j.printerName,
        title: j.title,
        startedAt: j.startedAt,
        endedAt: j.endedAt,
        durationSeconds: duration,
        state: j.state,
        percent: j.percent,
        layer: j.layer,
        totalLayers: j.totalLayers,
        source: j.source,
        usageStatus: j.usageStatus,
        totalGrams: j.totalGrams ?? (usage.some((u) => u.grams !== null) ? round1(usage.reduce((a, u) => a + (u.grams ?? 0), 0)) : null),
        estimated: usage.some((u) => u.method === "slicer-scaled"),
        unassigned: usage.filter((u) => u.spool === null).length,
        usage,
      };
    });
  }
}
