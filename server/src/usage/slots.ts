import type { AmsTray } from "../bambu/parser.js";
import type { Repo, SlotAssignmentRow } from "../db/repo.js";
import type { AssignmentSource } from "../db/schema.js";
import { slotLabel, toHex } from "../inventory/ams.js";
import { InventoryConflict, InventoryNotFound } from "../inventory/errors.js";
import type { InventoryService, SpoolView } from "../inventory/service.js";
import type { Notifier } from "../notifications/service.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import { toBrief, type SpoolBrief } from "./brief.js";
import { materialFamily, minDeltaE } from "./colors.js";

/** Earlier prints from a slot that had no spool; offered for booking when a spool is put there. */
export const EARLIER_DAYS = 14;

export interface EarlierUsage {
  usageId: number;
  jobId: string;
  title: string;
  endedAt: number | null;
  grams: number | null;
}

/** Printers as far as the slot rules care: names and the last known state. */
export interface SlotPrinters {
  list(): { id: string; name: string }[];
  snapshot(id: string): PrinterSnapshot;
}

/** A colour difference (CIE76) up to this counts as "the same colour". To verify against real spools and tags. */
export const MATCH_DELTA_E = 12;
/** Suggestions further away than this are not offered. */
export const SUGGEST_MAX_DELTA_E = 40;
const MAX_SUGGESTIONS = 6;

export interface SlotRef {
  amsId: number | null;
  slotId: number;
}

export interface TrayFingerprint {
  trayType: string | null;
  color: string | null;
  trayUuid: string | null;
}

export interface FlatTray extends SlotRef {
  tray: AmsTray;
  filled: boolean;
}

export interface Suggestion {
  spool: SpoolBrief;
  /** CIE76 colour difference, one decimal. Lower is closer. */
  distance: number;
}

export interface SlotView extends SlotRef {
  printerId: string;
  printerName: string;
  label: string;
  external: boolean;
  /** The printer is using this slot right now (tray_now). */
  active: boolean;
  empty: boolean;
  tray: {
    trayType: string | null;
    subBrands: string | null;
    color: string | null;
    colors: string[];
    remainPercent: number | null;
    netWeight: number | null;
    rfid: boolean;
  } | null;
  assignment: { id: number; spoolId: string; source: AssignmentSource; assignedAt: number } | null;
  spool: SpoolBrief | null;
  /** Only for a filled slot without a spool. Closest first. */
  suggestions: Suggestion[];
  /** Set when exactly one spool matches material and colour of a tray without RFID: offer it for confirmation. */
  exactMatchSpoolId: string | null;
}

/** An AMS tray or the external spool holder carries a material. The empty external holder still reports a colour. */
export const isFilled = (t: AmsTray): boolean => !t.empty && t.trayType !== null;

export function fingerprint(t: AmsTray): TrayFingerprint {
  return { trayType: t.trayType, color: toHex(t.color) ?? toHex(t.cols[0]), trayUuid: t.trayUuid };
}

export function sameFingerprint(a: TrayFingerprint, b: TrayFingerprint): boolean {
  return (a.trayType ?? "").toLowerCase() === (b.trayType ?? "").toLowerCase() && (a.color ?? "").toLowerCase() === (b.color ?? "").toLowerCase() && (a.trayUuid ?? "") === (b.trayUuid ?? "");
}

/** Every tray of a printer in display order: AMS units and their slots, then the external holder. */
export function flattenTrays(snap: PrinterSnapshot): FlatTray[] {
  const out: FlatTray[] = [];
  for (const unit of snap.summary.ams) for (const tray of unit.trays) out.push({ amsId: unit.id, slotId: tray.id, tray, filled: isFilled(tray) });
  if (snap.summary.externalSpool) out.push({ amsId: null, slotId: 0, tray: snap.summary.externalSpool, filled: isFilled(snap.summary.externalSpool) });
  return out;
}

/**
 * Spools that could be the one in a tray: same material family, not archived or empty, not already in another slot,
 * closest colour first. `exact` is set when exactly one spool is within MATCH_DELTA_E.
 */
export function suggestSpools(tray: { trayType: string | null; colors: string[] }, spools: SpoolView[], taken: ReadonlySet<string>): { suggestions: Suggestion[]; exact: string | null } {
  const family = materialFamily(tray.trayType);
  if (!family) return { suggestions: [], exact: null };
  const scored: { spool: SpoolView; distance: number }[] = [];
  for (const s of spools) {
    if ((s.status !== "sealed" && s.status !== "open") || taken.has(s.id)) continue;
    if (materialFamily(s.filament.material) !== family) continue;
    const d = minDeltaE(tray.colors, s.filament.colors);
    if (d === null || d > SUGGEST_MAX_DELTA_E) continue;
    scored.push({ spool: s, distance: d });
  }
  scored.sort((a, b) => a.distance - b.distance || a.spool.code.localeCompare(b.spool.code));
  const close = scored.filter((x) => x.distance <= MATCH_DELTA_E);
  return {
    suggestions: scored.slice(0, MAX_SUGGESTIONS).map((x) => ({ spool: toBrief(x.spool), distance: Math.round(x.distance * 10) / 10 })),
    exact: close.length === 1 ? close[0]!.spool.id : null,
  };
}

/** Who sits where. Assignments follow the slot until the spool is taken out (tray empty or changed). */
export class SlotService {
  constructor(
    private readonly repo: Repo,
    private readonly printers: SlotPrinters,
    private readonly inventory: InventoryService,
    private readonly now: () => number = Date.now,
    private readonly notifier?: Notifier,
  ) {}

  /** Last tray fingerprint seen per slot in this process: a change on a known slot is a new tray being loaded. */
  private seen = new Map<string, string>();

  /**
   * Reconcile assignments with a printer snapshot: end assignments whose tray went empty or changed,
   * assign RFID spools automatically. Idempotent; safe to call for every message.
   */
  sync(snap: PrinterSnapshot): void {
    if (snap.status !== "connected" || snap.lastMessageAt === null) return;
    if (!this.repo.getPrinter(snap.id)) return;
    for (const t of flattenTrays(snap)) {
      const active = this.repo.findActiveAssignmentBySlot(snap.id, t.amsId, t.slotId);
      const fp = fingerprint(t.tray);
      const print = `${fp.trayType ?? ""}|${fp.color ?? ""}|${fp.trayUuid ?? ""}`;
      const before = this.seen.get(this.slotKey(snap.id, t));
      this.seen.set(this.slotKey(snap.id, t), t.filled ? print : "");
      if (active) {
        const same = t.filled && sameFingerprint({ trayType: active.trayType, color: active.trayColor, trayUuid: active.trayUuid }, fp);
        if (same) continue;
        this.repo.endAssignment(active.id, this.now());
      }
      if (!t.filled) continue;
      const spool = fp.trayUuid ? this.repo.findSpoolByRfid(fp.trayUuid) : null;
      if (spool && spool.status !== "archived") this.place(snap.id, t, spool.id, "rfid", fp);
      else if (before !== undefined && before !== print && !this.repo.findActiveAssignmentBySlot(snap.id, t.amsId, t.slotId)) this.noteUnknown(snap.id, t, fp);
    }
  }

  private slotKey(printerId: string, s: SlotRef): string {
    return `${printerId}:${s.amsId}:${s.slotId}`;
  }

  /** A filled slot without a spool whose tray changed since this process last saw it. The first look after a restart says nothing. */
  private noteUnknown(printerId: string, t: FlatTray, fp: TrayFingerprint): void {
    const key = this.slotKey(printerId, t);
    if (!this.notifier) return;
    this.notifier.notify({
      kind: "stock",
      level: "info",
      titleKey: "notif.unknown_spool.title",
      bodyKey: "notif.unknown_spool.body",
      params: { printer: this.printers.list().find((p) => p.id === printerId)?.name ?? "", slot: slotLabel(t.amsId, t.slotId), material: fp.trayType ?? "", color: fp.color ?? "" },
      link: { type: "printer", id: printerId },
      dedupeKey: `unknown-spool:${key}`,
    });
  }

  /** Writes the assignment; ends whatever occupied the slot and wherever the spool was before. */
  private place(printerId: string, slot: SlotRef, spoolId: string, source: AssignmentSource, fp: TrayFingerprint): SlotAssignmentRow {
    return this.repo.transaction(() => {
      const at = this.now();
      const here = this.repo.findActiveAssignmentBySlot(printerId, slot.amsId, slot.slotId);
      if (here) this.repo.endAssignment(here.id, at);
      const there = this.repo.findActiveAssignmentOfSpool(spoolId);
      if (there) this.repo.endAssignment(there.id, at);
      return this.repo.insertAssignment({
        printerId,
        amsId: slot.amsId,
        slotId: slot.slotId,
        spoolId,
        assignedAt: at,
        endedAt: null,
        source,
        trayType: fp.trayType,
        trayColor: fp.color,
        trayUuid: fp.trayUuid,
      });
    });
  }

  private findTray(printerId: string, slot: SlotRef): FlatTray {
    if (!this.printers.list().some((p) => p.id === printerId)) throw new InventoryNotFound("Printer not found");
    const t = flattenTrays(this.printers.snapshot(printerId)).find((x) => x.amsId === slot.amsId && x.slotId === slot.slotId);
    if (!t) throw new InventoryNotFound("This slot is not known for this printer");
    return t;
  }

  /** The user says which spool is in a slot. Moves the spool if it was assigned elsewhere. */
  assign(printerId: string, slot: SlotRef, spoolId: string, source: Extract<AssignmentSource, "manual" | "suggestion-confirmed"> = "manual"): SlotView & { earlier: EarlierUsage[] } {
    const j = this.repo.getSpool(spoolId);
    if (!j) throw new InventoryNotFound("Spool not found");
    if (j.spool.status === "archived") throw new InventoryConflict("This spool is archived. Unarchive it first.", "archived");
    const t = this.findTray(printerId, slot);
    if (!t.filled) throw new InventoryConflict("This slot is empty", "slot_empty");
    const cur = this.repo.findActiveAssignmentBySlot(printerId, slot.amsId, slot.slotId);
    // Looked up before the move, so the assignment this call replaces does not count as "the last one that ended".
    const earlier = cur && cur.spoolId === spoolId ? [] : this.earlierUsage(printerId, slot, fingerprint(t.tray));
    if (!(cur && cur.spoolId === spoolId)) this.place(printerId, slot, spoolId, source, fingerprint(t.tray));
    return { ...this.slotView(printerId, slot), earlier };
  }

  /**
   * Unlinked usage of this slot since its last assignment ended (at most 14 days back) whose slicer material and
   * colour fit the tray. The caller asks the owner per print; booking goes through the usage PATCH.
   */
  earlierUsage(printerId: string, slot: SlotRef, fp: TrayFingerprint): EarlierUsage[] {
    const now = this.now();
    const since = Math.max(now - EARLIER_DAYS * 86_400_000, this.repo.lastAssignmentEnd(printerId, slot.amsId, slot.slotId) ?? 0);
    const family = materialFamily(fp.trayType);
    return this.repo
      .listUnassignedUsageForSlot(printerId, slot.amsId, slot.slotId, since)
      .filter(({ usage }) => {
        if (usage.grams === null || usage.grams <= 0) return usage.grams === null; // unknown grams: still worth linking
        const fam = materialFamily(usage.material);
        if (fam && family && fam !== family) return false;
        const d = usage.color && fp.color ? minDeltaE([`#${usage.color.slice(0, 6)}`], [fp.color]) : null;
        return d === null || d <= MATCH_DELTA_E;
      })
      .map(({ usage, job }) => ({ usageId: usage.id, jobId: job.id, title: job.title, endedAt: job.endedAt, grams: usage.grams }));
  }

  unassign(printerId: string, slot: SlotRef): SlotView {
    this.findTray(printerId, slot);
    const cur = this.repo.findActiveAssignmentBySlot(printerId, slot.amsId, slot.slotId);
    if (cur) this.repo.endAssignment(cur.id, this.now());
    return this.slotView(printerId, slot);
  }

  /** "Take out" from the spool's side. */
  takeOut(spoolId: string): void {
    if (!this.repo.getSpool(spoolId)) throw new InventoryNotFound("Spool not found");
    const cur = this.repo.findActiveAssignmentOfSpool(spoolId);
    if (cur) this.repo.endAssignment(cur.id, this.now());
  }

  /** "Put in slot" from the spool's side. */
  putIn(spoolId: string, printerId: string, slot: SlotRef) {
    return this.assign(printerId, slot, spoolId, "manual");
  }

  private slotView(printerId: string, slot: SlotRef): SlotView {
    const v = this.slots(printerId).find((s) => s.amsId === slot.amsId && s.slotId === slot.slotId);
    if (!v) throw new InventoryNotFound("This slot is not known for this printer");
    return v;
  }

  /** All slots of one printer, or of every printer that has reported anything. */
  slots(printerId?: string): SlotView[] {
    const printers = this.printers.list().filter((p) => !printerId || p.id === printerId);
    if (printerId && printers.length === 0) throw new InventoryNotFound("Printer not found");
    const spools = this.inventory.listSpools({ includeArchived: true });
    const byId = new Map(spools.map((s) => [s.id, s]));
    const assignments = this.repo.listActiveAssignments();
    const taken = new Set(assignments.map((a) => a.spoolId));
    const out: SlotView[] = [];
    for (const p of printers) {
      const snap = this.printers.snapshot(p.id);
      if (snap.lastMessageAt === null) continue;
      const s = snap.summary;
      for (const t of flattenTrays(snap)) {
        const a = assignments.find((x) => x.printerId === p.id && x.amsId === t.amsId && x.slotId === t.slotId) ?? null;
        const main = toHex(t.tray.color);
        const cols = t.tray.cols.map(toHex).filter((c): c is string => c !== null);
        const colors = cols.length > 0 ? cols : main ? [main] : [];
        const spool = a ? byId.get(a.spoolId) : undefined;
        const sg = !a && t.filled ? suggestSpools({ trayType: t.tray.trayType, colors }, spools, taken) : { suggestions: [], exact: null };
        out.push({
          printerId: p.id,
          printerName: p.name,
          amsId: t.amsId,
          slotId: t.slotId,
          label: slotLabel(t.amsId, t.slotId),
          external: t.amsId === null,
          active: t.amsId === null ? s.trayNowKind === "external" : s.trayNowKind === "ams" && s.trayNowAms === t.amsId && s.trayNowSlot === t.slotId,
          empty: !t.filled,
          tray: t.filled
            ? {
                trayType: t.tray.trayType,
                subBrands: t.tray.subBrands,
                color: main ?? cols[0] ?? null,
                colors,
                remainPercent: t.tray.remain !== null && t.tray.remain >= 0 ? Math.min(100, t.tray.remain) : null,
                netWeight: t.tray.weight && t.tray.weight > 0 ? t.tray.weight : null,
                rfid: t.tray.rfid,
              }
            : null,
          assignment: a && t.filled ? { id: a.id, spoolId: a.spoolId, source: a.source, assignedAt: a.assignedAt } : null,
          spool: a && t.filled && spool ? toBrief(spool) : null,
          suggestions: sg.suggestions,
          // Only a tray without RFID is guessed at; a tagged tray that nobody owns is added as a new spool.
          exactMatchSpoolId: t.tray.rfid ? null : sg.exact,
        });
      }
    }
    return out;
  }
}
