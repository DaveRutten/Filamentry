import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { MqttClient } from "mqtt";
import { describe, expect, it } from "vitest";
import { parseSummary } from "../src/bambu/parser.js";
import { BambuService } from "../src/bambu/service.js";
import { NeedsLoginError, type CloudTask } from "../src/bambu/cloud.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { Repo } from "../src/db/repo.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { InventoryService } from "../src/inventory/service.js";
import { NotificationService } from "../src/notifications/service.js";
import { PrefsService } from "../src/prefs/service.js";
import { createLogger } from "../src/logger.js";
import { PrinterService } from "../src/printers/service.js";
import type { PrinterSnapshot } from "../src/printers/runtime.js";
import { deltaE, materialFamily } from "../src/usage/colors.js";
import { UsageService } from "../src/usage/index.js";
import { JobService, normalizeAms, type CloudSource } from "../src/usage/jobs.js";
import { suggestSpools } from "../src/usage/slots.js";
import { makeEnv, signIn, tmpDir } from "./helpers.js";

const H = { "x-filamentry": "1" };
const T0 = Date.parse("2026-12-23T10:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

interface TrayIn {
  ams?: number;
  slot: number;
  type: string;
  color: string;
  uuid?: string;
}
interface SnapIn {
  state?: string | null;
  percent?: number;
  title?: string;
  trayNow?: number;
  trays?: TrayIn[];
  /** Empty tray ids as "ams.slot". */
  empty?: string[];
  ext?: { type: string; color: string };
  status?: PrinterSnapshot["status"];
}

/** A printer snapshot as the runtime would emit it. */
function snapshot(id: string, o: SnapIn): PrinterSnapshot {
  const units = new Map<number, Record<string, unknown>[]>();
  for (const t of o.trays ?? []) {
    const list = units.get(t.ams ?? 0) ?? [];
    list.push({
      id: String(t.slot),
      tray_type: t.type,
      tray_color: t.color,
      tray_uuid: t.uuid ?? "00000000000000000000000000000000",
      tag_uid: t.uuid ? "1A2B3C4D5E6F7A8B" : "0000000000000000",
      remain: 80,
      tray_sub_brands: t.type === "PLA" ? "PLA Basic" : "",
    });
    units.set(t.ams ?? 0, list);
  }
  for (const e of o.empty ?? []) {
    const [a, s] = e.split(".").map(Number) as [number, number];
    const list = units.get(a) ?? [];
    list.push({ id: String(s) });
    units.set(a, list);
  }
  const print: Record<string, unknown> = {
    gcode_state: o.state === undefined ? "RUNNING" : o.state,
    mc_percent: o.percent ?? 0,
    subtask_name: o.title ?? "benchy",
    layer_num: 10,
    total_layer_num: 100,
    tray_now: String(o.trayNow ?? 0),
    ams: { ams: [...units.entries()].map(([id, tray]) => ({ id: String(id), tray })) },
  };
  if (o.ext) print.vt_tray = { id: "254", tray_type: o.ext.type, tray_color: o.ext.color, remain: 100 };
  return { id, status: o.status ?? "connected", lastError: null, lastMessageAt: 1, summary: parseSummary({ print }) };
}

class FakePrinters extends EventEmitter {
  snaps = new Map<string, PrinterSnapshot>();
  constructor(private readonly service: PrinterService) {
    super();
  }
  list() {
    return this.service.list().map((p) => ({ id: p.id, name: p.name }));
  }
  snapshot(id: string): PrinterSnapshot {
    return this.snaps.get(id) ?? { id, status: "disconnected", lastError: null, lastMessageAt: null, summary: parseSummary({}) };
  }
  push(snap: PrinterSnapshot): void {
    this.snaps.set(snap.id, snap);
    this.emit("change", snap);
  }
}

class FakeCloud implements CloudSource {
  session = true;
  tasksList: CloudTask[] = [];
  failWith: Error | null = null;
  calls = 0;
  hasSession() {
    return this.session;
  }
  async tasks() {
    this.calls++;
    if (this.failWith) throw this.failWith;
    return { tasks: this.tasksList };
  }
}

function task(o: Partial<Omit<CloudTask, "slots">> & { start: number; end?: number | null; slots?: { ams: number; slot: number; weight: number; type?: string }[] }): CloudTask {
  return {
    id: o.id ?? `t${o.start}`,
    title: o.title ?? "benchy",
    status: o.status === undefined ? 2 : o.status,
    startTime: iso(o.start),
    endTime: o.end === null ? null : iso(o.end ?? o.start + 3_600_000),
    weight: o.weight === undefined ? (o.slots ?? []).reduce((a, s) => a + s.weight, 0) : o.weight,
    length: null,
    costTime: 3600,
    plateIndex: 1,
    deviceId: "01S00A000000000",
    deviceName: "X1C",
    slots: (o.slots ?? []).map((s) => ({ amsId: s.ams, slotId: s.slot, sourceColor: "FF0000FF", targetColor: null, filamentType: s.type ?? "PLA", filamentId: null, weight: s.weight })),
  };
}

const PLA = (colorName: string, color: string, material = "PLA") => ({ manufacturerName: "Bambu Lab", line: "PLA Basic", material, colorName, colors: [color] });
const RED = { type: "PLA", color: "FF0000FF" };
const BLUE = { type: "PLA", color: "0000FFFF" };

function boot(opts: { retryDelaysMs?: number[] } = {}) {
  const env = makeEnv();
  env.keys.init();
  const service = new PrinterService(env.repo, env.keys);
  const printer = service.create({ name: "X1C workshop", host: "10.0.0.5", serial: "01S00A000000000", accessCode: "87654321", connection: "lan" });
  const printers = new FakePrinters(service);
  const cloud = new FakeCloud();
  const clock = { now: T0 };
  const inv = new InventoryService(env.repo, printers, () => clock.now);
  const notes = new NotificationService(env.repo, new PrefsService(env.repo), () => clock.now);
  const usage = new UsageService(env.repo, printers, inv, cloud, { now: () => clock.now, retryDelaysMs: opts.retryDelaysMs ?? [], notifier: notes });
  usage.start();
  const advance = (ms: number) => (clock.now += ms);
  const push = (o: SnapIn) => printers.push(snapshot(printer.id, o));
  return { env, service, printer, printers, cloud, clock, inv, usage, advance, push, notes };
}
type Ctx = ReturnType<typeof boot>;

/** A red PLA spool put in AMS A1 by hand. */
function withRedSpool(t: Ctx, remaining = 1000) {
  const [spool] = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), remaining });
  t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }] });
  t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, spool!.id);
  return spool!;
}

const remaining = (t: Ctx, id: string) => t.inv.getSpool(id).remaining;
const firstJob = (t: Ctx) => t.env.repo.listJobs({ limit: 1, offset: 0 })[0]!;

describe("colours and families", () => {
  it("measures colour distance and groups materials", () => {
    expect(deltaE("#ff0000", "#ff0000")).toBe(0);
    expect(deltaE("#ff0000", "#f20000")!).toBeLessThan(6);
    expect(deltaE("#ff0000", "#0000ff")!).toBeGreaterThan(50);
    expect(deltaE("#ff0000", "nope")).toBeNull();
    expect(["PLA Matte", "PLA-CF", "pla", "PETG HF", "", "3D"].map(materialFamily)).toEqual(["PLA", "PLA", "PLA", "PETG", "", ""]);
    expect(normalizeAms(0)).toBe(0);
    expect(normalizeAms(255)).toBeNull();
  });
});

describe("slots", () => {
  it("assigns a spool automatically when the tray's RFID matches", () => {
    const t = boot();
    const uuid = "ABCDEF0123456789ABCDEF0123456789";
    const [s] = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), rfidUuid: uuid });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED, uuid }] });
    const a = t.env.repo.listActiveAssignments();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ spoolId: s!.id, amsId: 0, slotId: 0, source: "rfid" });
    expect(t.inv.getSpool(s!.id).inPrinter).toMatchObject({ label: "AMS A1", source: "rfid" });
    // another message does not create a second row
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED, uuid }] });
    expect(t.env.repo.listActiveAssignments()).toHaveLength(1);
  });

  it("ends the assignment when the tray is emptied or swapped, and keeps the history", () => {
    const t = boot();
    const s = withRedSpool(t);
    expect(t.inv.getSpool(s.id).inPrinter).not.toBeNull();
    t.push({ state: "IDLE", empty: ["0.0"] });
    expect(t.inv.getSpool(s.id).inPrinter).toBeNull();
    expect(t.env.repo.listAssignmentsOfSpool(s.id)[0]!.endedAt).not.toBeNull();
    // back in the slot: unknown again, not silently the old spool
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }] });
    expect(t.inv.getSpool(s.id).inPrinter).toBeNull();
    // assign again, then the colour changes: a different spool
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, s.id);
    t.push({ state: "IDLE", trays: [{ slot: 0, ...BLUE }] });
    expect(t.inv.getSpool(s.id).inPrinter).toBeNull();
    expect(t.env.repo.listAssignmentsOfSpool(s.id)).toHaveLength(2);
  });

  it("keeps the identity while the spool stays in the slot, over prints and unrelated updates", () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 10, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trays: [{ slot: 0, ...RED }] });
    expect(t.inv.getSpool(s.id).inPrinter?.label).toBe("AMS A1");
  });

  it("a spool is in one slot at a time: assigning it elsewhere moves it", () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }, { slot: 1, ...RED }] });
    const moved = t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 1 }, s.id);
    expect(moved.spool?.id).toBe(s.id);
    expect(t.env.repo.listActiveAssignments()).toHaveLength(1);
    expect(t.usage.slots.slots(t.printer.id).find((x) => x.slotId === 0)!.assignment).toBeNull();
    // and a slot holds one spool: a second spool replaces the first
    const [other] = t.inv.createSpools({ filament: PLA("Red 2", "#fe0000") });
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 1 }, other!.id);
    expect(t.inv.getSpool(s.id).inPrinter).toBeNull();
    expect(t.inv.getSpool(other!.id).inPrinter?.label).toBe("AMS A2");
    t.usage.slots.takeOut(other!.id);
    expect(t.env.repo.listActiveAssignments()).toHaveLength(0);
  });

  it("refuses an empty slot, an archived spool and unknown slots", () => {
    const t = boot();
    const [s] = t.inv.createSpools({ filament: PLA("Red", "#ff0000") });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }], empty: ["0.1"] });
    expect(() => t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 1 }, s!.id)).toThrow(/empty/);
    expect(() => t.usage.slots.assign(t.printer.id, { amsId: 3, slotId: 3 }, s!.id)).toThrow(/not known/);
    t.inv.archive(s!.id);
    expect(() => t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, s!.id)).toThrow(/archived/);
  });

  it("suggests close spools of the same material, and flags exactly one match", () => {
    const t = boot();
    const [red] = t.inv.createSpools({ filament: PLA("Red", "#fa0505") });
    t.inv.createSpools({ filament: PLA("Blue", "#0000ff") });
    t.inv.createSpools({ filament: { ...PLA("Red PETG", "#ff0000", "PETG"), line: "PETG Basic" } });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }] });
    const slot = t.usage.slots.slots(t.printer.id).find((s) => s.slotId === 0)!;
    expect(slot.assignment).toBeNull();
    expect(slot.suggestions.map((x) => x.spool.colorName)).toEqual(["Red"]); // PETG and far colours stay out
    expect(slot.exactMatchSpoolId).toBe(red!.id);
    // a second near-identical spool: no single match any more, both are offered
    t.inv.createSpools({ filament: PLA("Red 2", "#ff0505") });
    const again = t.usage.slots.slots(t.printer.id).find((s) => s.slotId === 0)!;
    expect(again.suggestions).toHaveLength(2);
    expect(again.exactMatchSpoolId).toBeNull();
  });

  it("does not guess for a tray with RFID, and skips spools that sit elsewhere or are empty", () => {
    const t = boot();
    const spools = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), count: 2 });
    t.inv.empty(spools[1]!.id);
    const view = () => spools.map((s) => t.inv.getSpool(s.id));
    const r = suggestSpools({ trayType: "PLA", colors: ["#ff0000"] }, view(), new Set());
    expect(r.suggestions.map((x) => x.spool.id)).toEqual([spools[0]!.id]);
    expect(suggestSpools({ trayType: "PLA", colors: ["#ff0000"] }, view(), new Set([spools[0]!.id])).suggestions).toEqual([]);
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED, uuid: "FEEDFEEDFEEDFEEDFEEDFEEDFEEDFEED" }] });
    expect(t.usage.slots.slots(t.printer.id)[0]!.exactMatchSpoolId).toBeNull();
  });

  it("lists the external holder as a slot too", () => {
    const t = boot();
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }], ext: { type: "TPU", color: "112233FF" } });
    const slots = t.usage.slots.slots(t.printer.id);
    expect(slots.map((s) => s.label)).toEqual(["AMS A1", "Ext"]);
    expect(slots[1]).toMatchObject({ external: true, amsId: null, slotId: 0 });
  });
});

describe("print jobs", () => {
  it("tracks a print from start to finish and books the slicer grams on the spool", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "PREPARE", percent: 0, title: "benchy", trays: [{ slot: 0, ...RED }] });
    t.advance(60_000);
    t.push({ state: "RUNNING", percent: 40, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    const open = t.env.repo.findOpenJob(t.printer.id)!;
    expect(open).toMatchObject({ title: "benchy", percent: 40, usageStatus: "pending" });
    expect(open.slotsSeen).toEqual([{ amsId: 0, slotId: 0, spoolId: s.id }]);
    t.advance(3_000_000);
    t.cloud.tasksList = [task({ start: T0 - 20_000, end: t.clock.now, slots: [{ ams: 0, slot: 0, weight: 13.4 }] })];
    t.push({ state: "FINISH", percent: 100, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();

    const { jobs } = t.usage.jobs.listJobs({ limit: 10, offset: 0 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ state: "finished", usageStatus: "booked", totalGrams: 13.4, estimated: false, unassigned: 0 });
    expect(jobs[0]!.usage[0]).toMatchObject({ grams: 13.4, method: "slicer", booked: true, label: "AMS A1" });
    expect(jobs[0]!.usage[0]!.spool?.id).toBe(s.id);
    expect(remaining(t, s.id)).toBe(986.6);
    const used = t.inv.getSpool(s.id).events.filter((e) => e.kind === "used");
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ deltaGrams: -13.4, note: "benchy", source: "printer" });
  });

  it("books a failed print at 40 % as the scaled slicer weight, shown as estimated", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 40, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, status: 3, slots: [{ ams: 0, slot: 0, weight: 50 }] })];
    t.advance(600_000);
    t.push({ state: "FAILED", percent: 40, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const j = t.usage.jobs.listJobs({ limit: 5, offset: 0 }).jobs[0]!;
    expect(j).toMatchObject({ state: "failed", estimated: true, usageStatus: "booked" });
    expect(j.usage[0]).toMatchObject({ grams: 20, method: "slicer-scaled" });
    expect(remaining(t, s.id)).toBe(980);
  });

  it("treats IDLE straight after a running print as cancelled, scaled by the progress", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 25, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, status: 4, slots: [{ ams: 0, slot: 0, weight: 40 }] })];
    t.advance(300_000);
    t.push({ state: "IDLE", percent: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const j = t.usage.jobs.listJobs({ limit: 5, offset: 0 }).jobs[0]!;
    expect(j.state).toBe("cancelled");
    expect(j.usage[0]).toMatchObject({ grams: 10, method: "slicer-scaled" });
    expect(remaining(t, s.id)).toBe(990);
  });

  it("carries on with the same job after a restart in the middle of a print", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 30, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.usage.stop();
    // the server restarts: new services on the same database, the printer reports the print still running
    const inv2 = new InventoryService(t.env.repo, t.printers, () => t.clock.now);
    const usage2 = new UsageService(t.env.repo, t.printers, inv2, t.cloud, { now: () => t.clock.now, retryDelaysMs: [] });
    usage2.start();
    t.advance(120_000);
    t.printers.push(snapshot(t.printer.id, { state: "RUNNING", percent: 35, trayNow: 0, trays: [{ slot: 0, ...RED }] }));
    expect(t.env.repo.listJobs({ limit: 10, offset: 0 })).toHaveLength(1);
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    t.printers.push(snapshot(t.printer.id, { state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] }));
    await usage2.jobs.idle();
    expect(t.env.repo.listJobs({ limit: 10, offset: 0 })).toHaveLength(1);
    expect(inv2.getSpool(s.id).remaining).toBe(990);
  });

  it("closes a job left running when the printer reports IDLE after the restart, deciding the outcome from the cloud task", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 80, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.usage.stop();
    t.cloud.tasksList = [task({ start: T0, status: 2, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    const inv2 = new InventoryService(t.env.repo, t.printers, () => t.clock.now);
    const usage2 = new UsageService(t.env.repo, t.printers, inv2, t.cloud, { now: () => t.clock.now, retryDelaysMs: [] });
    usage2.start();
    t.advance(7_200_000);
    t.printers.push(snapshot(t.printer.id, { state: "IDLE", percent: 0, trays: [{ slot: 0, ...RED }] }));
    await usage2.jobs.idle();
    const j = usage2.jobs.listJobs({ limit: 5, offset: 0 }).jobs[0]!;
    expect(j).toMatchObject({ state: "finished", usageStatus: "booked" });
    expect(j.usage[0]!.grams).toBe(10);
    expect(inv2.getSpool(s.id).remaining).toBe(990);
  });

  it("closes a job left running as failed when the printer now says FAILED", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.usage.stop();
    t.cloud.tasksList = [task({ start: T0, status: 3, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    const inv2 = new InventoryService(t.env.repo, t.printers, () => t.clock.now);
    const usage2 = new UsageService(t.env.repo, t.printers, inv2, t.cloud, { now: () => t.clock.now, retryDelaysMs: [] });
    usage2.start();
    t.advance(600_000);
    t.printers.push(snapshot(t.printer.id, { state: "FAILED", percent: 50, trays: [{ slot: 0, ...RED }] }));
    await usage2.jobs.idle();
    expect(usage2.jobs.listJobs({ limit: 5, offset: 0 }).jobs[0]).toMatchObject({ state: "failed", estimated: true });
    expect(inv2.getSpool(s.id).remaining).toBe(995);
  });

  it("starts a new job when a different print shows up while one was still open", async () => {
    const t = boot();
    withRedSpool(t);
    t.push({ state: "RUNNING", percent: 60, title: "first", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.advance(60_000);
    t.push({ state: "RUNNING", percent: 2, title: "second", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const jobs = t.env.repo.listJobs({ limit: 10, offset: 0 });
    expect(jobs.map((j) => `${j.title}:${j.state}`).sort()).toEqual(["first:unknown", "second:running"]);
  });

  it("takes a rename right at the start of a print for the same job", () => {
    const t = boot();
    withRedSpool(t);
    t.push({ state: "PREPARE", percent: 0, title: "old print", trays: [{ slot: 0, ...RED }] });
    t.push({ state: "RUNNING", percent: 1, title: "new print", trays: [{ slot: 0, ...RED }] });
    const jobs = t.env.repo.listJobs({ limit: 10, offset: 0 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.title).toBe("new print");
  });

  it("never books the same print twice: duplicate FINISH messages, a reconnect, a second lookup", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    t.advance(600_000);
    for (let i = 0; i < 3; i++) t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }], status: "disconnected" });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    await t.usage.jobs.resolve(firstJob(t).id);
    t.usage.jobs.retryPending();
    await t.usage.jobs.idle();
    expect(t.env.repo.listJobs({ limit: 10, offset: 0 })).toHaveLength(1);
    expect(t.inv.getSpool(s.id).events.filter((e) => e.kind === "used")).toHaveLength(1);
    expect(remaining(t, s.id)).toBe(990);
  });

  it("opens a sealed spool when a print uses it", async () => {
    const t = boot();
    const s = withRedSpool(t);
    expect(t.inv.getSpool(s.id).status).toBe("sealed");
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const v = t.inv.getSpool(s.id);
    expect(v.status).toBe("open");
    expect(v.events.map((e) => e.kind)).toContain("opened");
  });

  it("records a slot without a known spool as unassigned usage, and books it once a spool is chosen", async () => {
    const t = boot();
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] }); // nothing assigned
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 12 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const j = t.usage.jobs.listJobs({ limit: 1, offset: 0 }).jobs[0]!;
    expect(j).toMatchObject({ unassigned: 1, usageStatus: "booked" });
    expect(j.usage[0]).toMatchObject({ spool: null, grams: 12, booked: false });
    const [s] = t.inv.createSpools({ filament: PLA("Red", "#ff0000") });
    const after = t.usage.jobs.updateUsage(j.id, j.usage[0]!.id, { spoolId: s!.id });
    expect(after.unassigned).toBe(0);
    expect(after.usage[0]).toMatchObject({ booked: true, grams: 12 });
    expect(remaining(t, s!.id)).toBe(988);
  });

  it("uses the spool that was in the slot when the slot was first used, not a later one", async () => {
    const t = boot();
    const first = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 10, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    const [second] = t.inv.createSpools({ filament: PLA("Red 2", "#ff0000") });
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, second!.id); // changed during the print
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 10 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    expect(remaining(t, first.id)).toBe(990);
    expect(remaining(t, second!.id)).toBe(1000);
  });

  it("several slots in one print: each spool gets its own grams", async () => {
    const t = boot();
    const a = withRedSpool(t);
    const [b] = t.inv.createSpools({ filament: PLA("Blue", "#0000ff") });
    const trays = [{ slot: 0, ...RED }, { slot: 1, ...BLUE }];
    t.push({ state: "IDLE", trays });
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 1 }, b!.id);
    t.push({ state: "RUNNING", percent: 10, trayNow: 0, trays });
    t.push({ state: "RUNNING", percent: 50, trayNow: 1, trays });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 30 }, { ams: 0, slot: 1, weight: 5.55 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 1, trays });
    await t.usage.jobs.idle();
    expect(remaining(t, a.id)).toBe(970);
    expect(remaining(t, b!.id)).toBe(994.4);
  });
});

describe("cloud matching", () => {
  it("picks the task that started closest, and leaves tasks that belong to another job", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.cloud.tasksList = [
      task({ id: "far", start: T0 - 3_600_000, slots: [{ ams: 0, slot: 0, weight: 99 }] }),
      task({ id: "near", start: T0 + 30_000, slots: [{ ams: 0, slot: 0, weight: 7 }] }),
      task({ id: "other", start: T0 + 90_000, slots: [{ ams: 0, slot: 0, weight: 88 }] }),
    ];
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    expect(remaining(t, s.id)).toBe(993);
    expect(firstJob(t).dedupeKey).toBe("cloud:near");
    // the next print must not pick up the claimed task
    t.advance(500_000);
    t.cloud.tasksList = [task({ id: "near", start: T0 + 30_000, slots: [{ ams: 0, slot: 0, weight: 7 }] })];
    t.push({ state: "RUNNING", percent: 10, title: "second", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, title: "second", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const second = firstJob(t);
    expect(second.title).toBe("second");
    expect(second.usageStatus).toBe("unknown");
    expect(remaining(t, s.id)).toBe(993);
  });

  it("falls back to the same title when the start time is off", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.cloud.tasksList = [task({ id: "x", title: "Benchy.3mf", start: T0 - 1_800_000, end: T0 + 120_000, slots: [{ ams: 0, slot: 0, weight: 7 }] })];
    t.push({ state: "RUNNING", percent: 50, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.advance(120_000);
    t.push({ state: "FINISH", percent: 100, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    expect(remaining(t, s.id)).toBe(993);
  });

  it("without a Bambu account the job keeps unknown usage with a row per used slot, to fill in by hand", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.cloud.session = false;
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const j = t.usage.jobs.listJobs({ limit: 1, offset: 0 }).jobs[0]!;
    expect(j).toMatchObject({ usageStatus: "unknown", state: "finished" });
    expect(j.usage).toHaveLength(1);
    expect(j.usage[0]).toMatchObject({ grams: null, booked: false });
    expect(remaining(t, s.id)).toBe(1000);
    const done = t.usage.jobs.updateUsage(j.id, j.usage[0]!.id, { grams: 25 });
    expect(done.usageStatus).toBe("booked");
    expect(done.usage[0]).toMatchObject({ grams: 25, method: "manual", booked: true });
    expect(remaining(t, s.id)).toBe(975);
  });

  it("looks again on request when the task was not there yet", async () => {
    const t = boot({ retryDelaysMs: [] });
    const s = withRedSpool(t);
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const id = firstJob(t).id;
    expect(t.usage.jobs.jobView(id).usageStatus).toBe("unknown");
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 9 }] })];
    const v = await t.usage.jobs.refreshUsage(id);
    expect(v.usageStatus).toBe("booked");
    expect(remaining(t, s.id)).toBe(991);
    await expect(t.usage.jobs.refreshUsage(id)).rejects.toThrow(/already has usage/);
  });

  it("retries after a cloud error and then gives up as unknown", async () => {
    const t = boot({ retryDelaysMs: [1, 1] });
    withRedSpool(t);
    t.cloud.failWith = new Error("cloud down");
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    await new Promise((r) => setTimeout(r, 80));
    await t.usage.jobs.idle();
    expect(t.cloud.calls).toBe(3);
    expect(firstJob(t).usageStatus).toBe("unknown");
    t.usage.stop();
  });

  it("a login problem is not retried", async () => {
    const t = boot({ retryDelaysMs: [1] });
    withRedSpool(t);
    t.cloud.failWith = new NeedsLoginError();
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    expect(t.cloud.calls).toBe(1);
    expect(firstJob(t).usageStatus).toBe("unknown");
  });
});

describe("changing usage", () => {
  async function booked() {
    const t = boot();
    const a = withRedSpool(t);
    const [b] = t.inv.createSpools({ filament: PLA("Red 2", "#ff0000"), remaining: 500 });
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 20 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const job = t.usage.jobs.listJobs({ limit: 1, offset: 0 }).jobs[0]!;
    return { t, a, b: b!, job, row: job.usage[0]!.id };
  }

  it("moves a print to another spool with compensating events, and the totals stay right", async () => {
    const { t, a, b, job, row } = await booked();
    expect(remaining(t, a.id)).toBe(980);
    const v = t.usage.jobs.updateUsage(job.id, row, { spoolId: b.id });
    expect(v.usage[0]!.spool?.id).toBe(b.id);
    expect(remaining(t, a.id)).toBe(1000);
    expect(remaining(t, b.id)).toBe(480);
    const evA = t.inv.getSpool(a.id).events;
    expect(evA.map((e) => e.kind)).toEqual(expect.arrayContaining(["used", "adjusted"]));
    expect(evA.filter((e) => e.kind === "used")).toHaveLength(1); // history is kept, not deleted
    // moving it back and changing the grams: the sum over both spools is always minus the grams of the row
    const v2 = t.usage.jobs.updateUsage(job.id, row, { spoolId: a.id, grams: 15 });
    expect(v2.usage[0]).toMatchObject({ grams: 15, method: "manual", booked: true });
    expect(remaining(t, a.id)).toBe(985);
    expect(remaining(t, b.id)).toBe(500);
  });

  it("changes the grams on the same spool with one correcting event", async () => {
    const { t, a, job, row } = await booked();
    t.usage.jobs.updateUsage(job.id, row, { grams: 12.5 });
    expect(remaining(t, a.id)).toBe(987.5);
    t.usage.jobs.updateUsage(job.id, row, { grams: 0 });
    expect(remaining(t, a.id)).toBe(1000);
    expect(t.usage.jobs.jobView(job.id).usage[0]).toMatchObject({ booked: false, grams: 0 });
    t.usage.jobs.updateUsage(job.id, row, { grams: 8 });
    expect(remaining(t, a.id)).toBe(992);
  });

  it("refuses unknown rows and a print that is still running", async () => {
    const { t, job } = await booked();
    expect(() => t.usage.jobs.updateUsage(job.id, 9999, { grams: 1 })).toThrow(/not found/);
    expect(() => t.usage.jobs.updateUsage("nope", 1, { grams: 1 })).toThrow(/not found/);
    t.push({ state: "RUNNING", percent: 5, title: "again", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    const running = t.env.repo.findOpenJob(t.printer.id)!;
    expect(() => t.usage.jobs.addUsage(running.id, { amsId: 0, slotId: 0, grams: 3 })).toThrow(/no usage yet/);
  });

  it("adds a slot that was not listed", async () => {
    const { t, job } = await booked();
    const [c] = t.inv.createSpools({ filament: PLA("Green", "#00ff00") });
    const v = t.usage.jobs.addUsage(job.id, { amsId: 0, slotId: 2, grams: 4, spoolId: c!.id });
    expect(v.usage).toHaveLength(2);
    expect(remaining(t, c!.id)).toBe(996);
    expect(() => t.usage.jobs.addUsage(job.id, { amsId: 0, slotId: 2, grams: 4 })).toThrow(/already listed/);
  });
});

describe("importing past prints", () => {
  it("adds recent cloud prints without booking anything, and does not add them twice", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.cloud.tasksList = [
      task({ id: "a", start: T0 - 86_400_000, title: "one", slots: [{ ams: 0, slot: 0, weight: 11 }] }),
      task({ id: "b", start: T0 - 2 * 86_400_000, title: "two", status: 3, slots: [{ ams: 0, slot: 0, weight: 5 }] }),
      task({ id: "old", start: T0 - 100 * 86_400_000, title: "ancient", slots: [{ ams: 0, slot: 0, weight: 5 }] }),
    ];
    const r = await t.usage.jobs.importFromCloud({ days: 30 });
    expect(r).toMatchObject({ imported: 2, skipped: 0, resolved: 0, seen: 2 });
    expect(remaining(t, s.id)).toBe(1000);
    const jobs = t.usage.jobs.listJobs({ limit: 10, offset: 0 }).jobs;
    expect(jobs.map((j) => `${j.title}|${j.state}|${j.usageStatus}|${j.source}`)).toEqual(["one|finished|not_booked|backfill", "two|failed|not_booked|backfill"]);
    expect(await t.usage.jobs.importFromCloud({ days: 30 })).toMatchObject({ imported: 0, skipped: 2 });
    expect(t.env.repo.listJobs({ limit: 10, offset: 0 })).toHaveLength(2);
    // booking is a choice per print
    const one = jobs[0]!;
    const done = t.usage.jobs.bookJob(one.id, { [one.usage[0]!.id]: s.id });
    expect(done.usageStatus).toBe("booked");
    expect(remaining(t, s.id)).toBe(989);
    expect(() => t.usage.jobs.bookJob(one.id)).toThrow(/already booked/);
    // skipping another keeps it out
    expect(t.usage.jobs.skipJob(jobs[1]!.id).usageStatus).toBe("skipped");
    expect(remaining(t, s.id)).toBe(989);
  });

  it("gives a live print without usage the numbers of its cloud task instead of a duplicate", async () => {
    const t = boot();
    const s = withRedSpool(t);
    t.cloud.session = false;
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    t.cloud.session = true;
    t.cloud.tasksList = [task({ id: "late", start: T0 + 10_000, slots: [{ ams: 0, slot: 0, weight: 6 }] })];
    expect(await t.usage.jobs.importFromCloud({ days: 7 })).toMatchObject({ imported: 0, resolved: 1 });
    expect(t.env.repo.listJobs({ limit: 10, offset: 0 })).toHaveLength(1);
    expect(remaining(t, s.id)).toBe(994);
  });

  it("needs a linked account", async () => {
    const t = boot();
    t.cloud.session = false;
    await expect(t.usage.jobs.importFromCloud({ days: 7 })).rejects.toBeInstanceOf(NeedsLoginError);
  });
});

describe("auto-connect", () => {
  class FakeClient extends EventEmitter {
    subscribe(_t: string, cb: (e: Error | null) => void) {
      cb(null);
    }
    publish() {}
    end() {}
  }

  function setup() {
    const env = makeEnv();
    env.keys.init();
    const made: string[] = [];
    const connect = ((url: string) => {
      made.push(url);
      return new FakeClient() as unknown as MqttClient;
    }) as never;
    const service = new PrinterService(env.repo, env.keys, connect);
    return { env, made, connect, service };
  }

  it("Connect sets the flag, Disconnect clears it", () => {
    const { service, env } = setup();
    const p = service.create({ name: "A", host: "10.0.0.5", serial: "SER123456", accessCode: "12345678", connection: "lan" });
    expect(p.autoConnect).toBe(false);
    service.connect(p.id);
    expect(env.repo.getPrinter(p.id)!.autoConnect).toBe(true);
    service.disconnect(p.id);
    expect(env.repo.getPrinter(p.id)!.autoConnect).toBe(false);
  });

  it("connects flagged printers on startup, and only those", () => {
    const { service, env, connect, made } = setup();
    const a = service.create({ name: "A", host: "10.0.0.5", serial: "SER123456", accessCode: "12345678", connection: "lan" });
    const b = service.create({ name: "B", host: "10.0.0.6", serial: "SER654321", accessCode: "12345678", connection: "lan" });
    service.connect(a.id);
    service.connect(b.id);
    service.disconnect(b.id);
    made.length = 0;
    // restart: a new service on the same database, nothing connected yet
    const after = new PrinterService(env.repo, env.keys, connect);
    expect(after.snapshot(a.id).status).toBe("disconnected");
    expect(after.autoConnectAll()).toEqual([a.id]);
    expect(made).toEqual(["mqtts://10.0.0.5:8883"]);
    expect(after.snapshot(a.id).status).toBe("connecting");
    expect(after.snapshot(b.id).status).toBe("disconnected");
    // calling it again does not reconnect what is already connecting
    expect(after.autoConnectAll()).toEqual([]);
    after.shutdown();
    service.shutdown();
  });

  it("does nothing while the installation is locked", () => {
    const { service, env, connect } = setup();
    const p = service.create({ name: "A", host: "10.0.0.5", serial: "SER123456", accessCode: "12345678", connection: "lan" });
    service.connect(p.id);
    service.shutdown();
    fs.rmSync(path.join(env.keyDir, "master.key"));
    const locked = env.restart();
    locked.init();
    expect(locked.state).toBe("locked");
    const after = new PrinterService(env.repo, locked, connect);
    expect(after.autoConnectAll()).toEqual([]);
  });

  it("a cloud printer without a linked account shows its error but keeps following later", () => {
    const { service, env } = setup();
    const p = service.create({ name: "C", serial: "SER123456", connection: "cloud" });
    expect(service.connect(p.id).status).toBe("error");
    expect(env.repo.getPrinter(p.id)!.autoConnect).toBe(true);
  });
});

describe("migration 0002", () => {
  it("keeps printers, spools and history, and marks existing printers to auto-connect", () => {
    const dir = tmpDir();
    const file = path.join(dir, "old.db");
    const db = new Database(file);
    const migrations = path.resolve(import.meta.dirname, "..", "drizzle");
    const journal = JSON.parse(fs.readFileSync(path.join(migrations, "meta", "_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
    db.exec("CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)");
    for (const e of journal.entries.slice(0, 2)) {
      const sql = fs.readFileSync(path.join(migrations, `${e.tag}.sql`), "utf8");
      for (const stmt of sql.split("--> statement-breakpoint")) db.exec(stmt);
      db.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(createHash("sha256").update(sql).digest("hex"), e.when);
    }
    db.prepare("INSERT INTO printers (id, name, host, serial, access_code, connection, created_at, updated_at) VALUES ('p1','Old','10.0.0.9','SER123456','enc:v1:x','lan',1,1)").run();
    db.prepare("INSERT INTO manufacturers (id, name, created_at) VALUES (1,'Bambu Lab',1)").run();
    db.prepare("INSERT INTO filaments (id, manufacturer_id, line, material, color_name, colors, created_at) VALUES (1,1,'PLA Basic','PLA','Red','[\"#ff0000\"]',1)").run();
    db.prepare("INSERT INTO spools (id, code, filament_id, initial_weight, status, created_at, updated_at) VALUES ('s1','F-0001',1,800,'open',1,1)").run();
    db.prepare("INSERT INTO spool_events (spool_id, at, kind, delta_grams) VALUES ('s1',1,'created',0)").run();
    db.close();

    const handle = openDatabase(`sqlite:${file}`);
    const repo = new Repo(handle.db);
    expect(repo.listPrinters().map((p) => [p.name, p.autoConnect])).toEqual([["Old", true]]);
    expect(repo.getSpool("s1")!.spool.initialWeight).toBe(800);
    expect(repo.listEvents("s1")).toHaveLength(1);
    expect(repo.listActiveAssignments()).toEqual([]);
    expect(repo.countJobs()).toBe(0);
    // a printer added afterwards starts without the flag
    const service = new PrinterService(repo, { isUnlocked: true, encrypt: () => "enc", decrypt: () => "" } as never);
    expect(service.create({ name: "New", host: "10.0.0.8", serial: "SER000001", connection: "lan" }).autoConnect).toBe(false);
    handle.close();
  });
});

describe("api", () => {
  function app() {
    const t = boot();
    const logger = createLogger("silent");
    const config = { ...loadConfig({ DATA_DIR: t.env.dir, KEY_DIR: t.env.keyDir }), webDir: path.join(t.env.dir, "none") };
    const bambu = new BambuService(t.env.repo, t.env.keys, createBambuCloud(logger), t.service);
    const server = buildApp({ config, logger, keys: t.env.keys, repo: t.env.repo, db: t.env.handle, printers: t.service, bambu, inventory: t.inv, usage: t.usage });
    signIn(server, t.env.repo);
    return { ...t, server, logger, config };
  }

  it("serves slots, assigns a spool and lists the print with its usage", async () => {
    const t = app();
    const spool = withRedSpool(t);
    const slots = (await t.server.inject(`/api/printers/${t.printer.id}/slots`)).json().slots;
    expect(slots[0]).toMatchObject({ label: "AMS A1", spool: { id: spool.id, code: "F-0001" }, empty: false });
    expect(JSON.stringify(slots)).not.toContain("01S00A000000000"); // no serial number

    const [other] = t.inv.createSpools({ filament: PLA("Red 2", "#ff0000") });
    const moved = await t.server.inject({ method: "POST", url: `/api/printers/${t.printer.id}/slots/assign`, headers: H, payload: { amsId: 0, slotId: 0, spoolId: other!.id, source: "suggestion-confirmed" } });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().assignment.source).toBe("suggestion-confirmed");
    expect((await t.server.inject(`/api/spools/${other!.id}`)).json().inPrinter.label).toBe("AMS A1");
    const out = await t.server.inject({ method: "POST", url: `/api/spools/${other!.id}/take-out`, headers: H, payload: {} });
    expect(out.statusCode).toBe(204);
    expect((await t.server.inject({ method: "POST", url: `/api/printers/${t.printer.id}/slots/assign`, headers: H, payload: { amsId: 0, slotId: 0, spoolId: "missing" } })).statusCode).toBe(404);
    expect((await t.server.inject({ method: "POST", url: `/api/printers/${t.printer.id}/slots/assign`, headers: H, payload: { amsId: 0, slotId: 99, spoolId: other!.id } })).statusCode).toBe(400);
    expect((await t.server.inject("/api/printers/nope/slots")).statusCode).toBe(404);

    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, spool.id);
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 14 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const list = (await t.server.inject("/api/jobs?limit=5")).json();
    expect(list.total).toBe(1);
    const job = list.jobs[0];
    expect(job).toMatchObject({ title: "benchy", state: "finished", totalGrams: 14 });
    const url = `/api/jobs/${job.id}/usage/${job.usage[0].id}`;
    const patched = await t.server.inject({ method: "PATCH", url, headers: H, payload: { grams: 10 } });
    expect(patched.json().usage[0].grams).toBe(10);
    expect((await t.server.inject({ method: "PATCH", url, headers: H, payload: {} })).statusCode).toBe(400);
    expect((await t.server.inject(`/api/jobs/${job.id}`)).json().usage[0].grams).toBe(10);
    expect((await t.server.inject("/api/jobs/unknown")).statusCode).toBe(404);
  });

  it("keeps the guards on the new routes: CSRF header, host, origin, linked account, lock state", async () => {
    const t = app();
    expect((await t.server.inject({ method: "POST", url: "/api/jobs/import", payload: {} })).statusCode).toBe(403);
    expect((await t.server.inject({ method: "POST", url: `/api/printers/${t.printer.id}/slots/unassign`, payload: { amsId: 0, slotId: 0 } })).statusCode).toBe(403);
    t.cloud.session = false;
    expect((await t.server.inject({ method: "POST", url: "/api/jobs/import", headers: H, payload: {} })).statusCode).toBe(401);
    expect((await t.server.inject({ method: "POST", url: "/api/jobs/import", headers: { ...H, host: "evil.example" }, payload: {} })).statusCode).toBe(421);
    expect((await t.server.inject({ method: "POST", url: "/api/jobs/import", headers: { ...H, origin: "http://evil.example" }, payload: {} })).statusCode).toBe(403);
    // locked: no key file any more after a restart of the key service
    fs.rmSync(path.join(t.env.keyDir, "master.key"));
    const locked = t.env.restart();
    locked.init();
    const bambu = new BambuService(t.env.repo, locked, createBambuCloud(t.logger), t.service);
    const server = buildApp({ config: t.config, logger: t.logger, keys: locked, repo: t.env.repo, db: t.env.handle, printers: t.service, bambu, inventory: t.inv, usage: t.usage });
    signIn(server, t.env.repo);
    for (const url of ["/api/jobs", "/api/slots", `/api/printers/${t.printer.id}/slots`]) {
      expect((await server.inject(url)).statusCode, url).toBe(423);
    }
    expect((await server.inject({ method: "POST", url: "/api/jobs/import", headers: H, payload: {} })).statusCode).toBe(423);
  });
});

describe("job service on its own", () => {
  it("ignores snapshots of a disconnected printer, of unknown printers and without a gcode state", () => {
    const t = boot();
    const jobs = new JobService(t.env.repo, t.inv, new FakeCloud());
    jobs.onSnapshot(snapshot(t.printer.id, { state: "RUNNING", status: "disconnected" }));
    jobs.onSnapshot(snapshot("ghost", { state: "RUNNING" }));
    jobs.onSnapshot(snapshot(t.printer.id, { state: null }));
    expect(t.env.repo.countJobs()).toBe(0);
  });
});

describe("linking spools to a print afterwards", () => {
  /** A finished print whose slot had no spool: one unassigned usage row of 12 g. */
  async function unassignedPrint() {
    const t = boot();
    t.push({ state: "RUNNING", percent: 50, title: "vase", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.advance(1_800_000);
    t.cloud.tasksList = [task({ start: T0, end: t.clock.now, title: "vase", slots: [{ ams: 0, slot: 0, weight: 12 }] })];
    t.push({ state: "FINISH", percent: 100, title: "vase", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const job = t.usage.jobs.listJobs({ limit: 1, offset: 0 }).jobs[0]!;
    return { t, job, row: job.usage[0]!.id, endedAt: t.clock.now };
  }

  it("linking later books a used event at the print time with the print title", async () => {
    const { t, job, row, endedAt } = await unassignedPrint();
    t.advance(86_400_000); // a day later
    const [s] = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), remaining: 500 });
    t.usage.jobs.updateUsage(job.id, row, { spoolId: s!.id });
    expect(remaining(t, s!.id)).toBe(488);
    const used = t.inv.getSpool(s!.id).events.find((e) => e.kind === "used")!;
    expect(used).toMatchObject({ deltaGrams: -12, note: "vase", at: endedAt, source: "printer" });
    expect(t.usage.jobs.listJobs({ limit: 5, offset: 0, needsSpool: true }).total).toBe(0);
  });

  it("a job with an unlinked row shows up under 'needs a spool'", async () => {
    const { t, job } = await unassignedPrint();
    const r = t.usage.jobs.listJobs({ limit: 5, offset: 0, needsSpool: true });
    expect(r.total).toBe(1);
    expect(r.jobs[0]!.id).toBe(job.id);
  });

  it("assigning a spool to the slot offers earlier unlinked prints of that slot", async () => {
    const { t, job, row } = await unassignedPrint();
    const [s] = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), remaining: 500 });
    const res = t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, s!.id);
    expect(res.earlier).toEqual([{ usageId: row, jobId: job.id, title: "vase", endedAt: job.endedAt, grams: 12 }]);
    expect(remaining(t, s!.id)).toBe(500); // nothing is booked until the owner confirms
    t.usage.jobs.updateUsage(job.id, row, { spoolId: s!.id });
    expect(remaining(t, s!.id)).toBe(488);
    // once linked it is not offered again
    expect(t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, s!.id).earlier).toEqual([]);
  });

  it("does not offer prints of another colour, material, slot or older than the last assignment", async () => {
    const { t } = await unassignedPrint();
    const [blue] = t.inv.createSpools({ filament: PLA("Blue", "#0000ff") });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...BLUE }] });
    expect(t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, blue!.id).earlier).toEqual([]); // red print, blue tray
    const [red] = t.inv.createSpools({ filament: PLA("Red", "#ff0000") });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }, { slot: 1, ...RED }] });
    expect(t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 1 }, red!.id).earlier).toEqual([]); // other slot
    // a spool sat in the slot after the print: the print is older than that assignment
    t.advance(60_000);
    t.usage.slots.unassign(t.printer.id, { amsId: 0, slotId: 1 });
    t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, red!.id);
    t.advance(60_000);
    t.usage.slots.unassign(t.printer.id, { amsId: 0, slotId: 0 });
    expect(t.usage.slots.assign(t.printer.id, { amsId: 0, slotId: 0 }, red!.id).earlier).toEqual([]);
    // and not after 14 days
    const old = await unassignedPrint();
    old.t.advance(15 * 86_400_000);
    const [s] = old.t.inv.createSpools({ filament: PLA("Red", "#ff0000") });
    expect(old.t.usage.slots.assign(old.t.printer.id, { amsId: 0, slotId: 0 }, s!.id).earlier).toEqual([]);
  });

  it("moving a print from spool A to B afterwards keeps both totals right, also when linked late", async () => {
    const { t, job, row } = await unassignedPrint();
    const [a, b] = t.inv.createSpools({ filament: PLA("Red", "#ff0000"), remaining: 300, count: 2 });
    t.usage.jobs.updateUsage(job.id, row, { spoolId: a!.id });
    expect([remaining(t, a!.id), remaining(t, b!.id)]).toEqual([288, 300]);
    t.usage.jobs.updateUsage(job.id, row, { spoolId: b!.id });
    expect([remaining(t, a!.id), remaining(t, b!.id)]).toEqual([300, 288]);
    t.usage.jobs.updateUsage(job.id, row, { grams: 20 });
    expect([remaining(t, a!.id), remaining(t, b!.id)]).toEqual([300, 280]);
    t.usage.jobs.updateUsage(job.id, row, { spoolId: a!.id });
    expect([remaining(t, a!.id), remaining(t, b!.id)]).toEqual([280, 300]);
  });
});

describe("notifications from usage", () => {
  const list = (t: Ctx) => t.notes.list("all", 50, 0).notifications;

  it("a finished print that was booked says so once, with the grams, and links to the print", async () => {
    const t = boot();
    withRedSpool(t);
    t.push({ state: "RUNNING", percent: 40, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 13.4 }] })];
    t.push({ state: "FINISH", percent: 100, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    t.push({ state: "FINISH", percent: 100, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const n = list(t).filter((x) => x.kind === "print");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ level: "good", titleKey: "notif.print_finished.title", params: { title: "benchy", grams: 13 }, link: { type: "job", id: firstJob(t).id } });
  });

  it("a cancelled print says what was booked", async () => {
    const t = boot();
    withRedSpool(t);
    t.push({ state: "RUNNING", percent: 50, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, status: 3, slots: [{ ams: 0, slot: 0, weight: 20 }] })];
    t.push({ state: "FAILED", percent: 50, title: "benchy", trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const n = list(t).filter((x) => x.kind === "print");
    expect(n).toHaveLength(1);
    expect(n[0]!.level).toBe("error");
    expect(n[0]!.titleKey).toBe("notif.print_failed.title");
    expect(n[0]!.params.grams).toBe(10);
  });

  it("a print with a tray that has no spool asks for one and links to Prints", async () => {
    const t = boot();
    t.push({ state: "RUNNING", percent: 50, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 12 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    const n = list(t).filter((x) => x.kind === "print");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ level: "warning", titleKey: "notif.print_needs_spool.title", link: { type: "prints", id: null } });
  });

  it("a switched-off kind creates nothing", async () => {
    const t = boot();
    t.env.repo.insertFirstUser({ id: "u1", username: "a", displayName: "A", passwordHash: "x", oidcIssuer: null, oidcSub: null, oidcLinkedAt: null, createdAt: 1, updatedAt: 1 });
    new PrefsService(t.env.repo).update("u1", { notifications: { print: false } });
    withRedSpool(t);
    t.push({ state: "RUNNING", percent: 40, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    t.cloud.tasksList = [task({ start: T0, slots: [{ ams: 0, slot: 0, weight: 13.4 }] })];
    t.push({ state: "FINISH", percent: 100, trayNow: 0, trays: [{ slot: 0, ...RED }] });
    await t.usage.jobs.idle();
    expect(list(t)).toHaveLength(0);
  });

  it("a spool that drops below the threshold notifies once, when it crosses the threshold", async () => {
    const t = boot();
    const s = withRedSpool(t, 300);
    t.inv.adjust(s.id, { deltaGrams: -100 });
    expect(list(t)).toHaveLength(0);
    t.inv.adjust(s.id, { deltaGrams: -80 });
    t.inv.adjust(s.id, { deltaGrams: -20 });
    const n = list(t).filter((x) => x.kind === "stock");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ level: "warning", params: { code: s.code, grams: 120 }, link: { type: "spool", id: s.id } });
  });

  it("an unknown tray loaded into a known slot notifies; the first look after a start does not", () => {
    const t = boot();
    t.push({ state: "IDLE", trays: [{ slot: 0, ...RED }] });
    expect(list(t)).toHaveLength(0);
    t.push({ state: "IDLE", trays: [{ slot: 0, ...BLUE }] });
    t.push({ state: "IDLE", trays: [{ slot: 0, ...BLUE }] });
    const n = list(t);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "stock", titleKey: "notif.unknown_spool.title", link: { type: "printer", id: t.printer.id } });
    expect(JSON.stringify(n[0])).not.toContain("87654321");
    expect(JSON.stringify(n[0])).not.toContain("10.0.0.5");
  });
});
