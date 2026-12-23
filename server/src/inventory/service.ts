import { randomUUID } from "node:crypto";
import type { FilamentRow, LocationRow, ManufacturerRow, Repo, SpoolEventRow, SpoolJoined, SpoolRow } from "../db/repo.js";
import type { AssignmentSource, EventKind, EventSource, Finish, LocationKind, SpoolStatus } from "../db/schema.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import { amsCandidates, slotLabel, type AmsCandidate } from "./ams.js";
import { InventoryConflict, InventoryInvalid, InventoryNotFound } from "./errors.js";
import { DEFAULT_SPOOL_WEIGHT, defaultDensity } from "./materials.js";
import { computeRemaining, effectiveSpoolWeight, isLow, LOW_STOCK, percentOf, type StockLimits } from "./weights.js";

/** What the inventory needs from the printer side: names and last known state. */
export interface PrinterSource {
  list(): { id: string; name: string }[];
  snapshot(id: string): PrinterSnapshot;
}

export interface FilamentView {
  id: number;
  manufacturer: { id: number; name: string; emptySpoolWeight: number | null };
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  finish: Finish | null;
  diameter: number;
  density: number | null;
  netWeight: number;
  spoolWeight: number | null;
  /** Own value, else manufacturer, else the default. */
  effectiveSpoolWeight: number;
  bambuIdx: string | null;
  createdAt: number;
}

export interface InPrinter {
  printerId: string;
  printerName: string;
  label: string;
  /** AMS unit id; null = the external holder. */
  amsId: number | null;
  slotId: number;
  source: AssignmentSource;
}

export interface SpoolView {
  id: string;
  code: string;
  status: SpoolStatus;
  filament: FilamentView;
  location: { id: number; name: string; kind: LocationKind } | null;
  initialWeight: number;
  /** Clamped to 0. */
  remaining: number;
  /** The calculated weight ran below 0: weigh the spool. */
  needsWeighing: boolean;
  percent: number;
  /** Empty spool weight used when weighing. */
  tareGrams: number;
  rfidUuid: string | null;
  tagUid: string | null;
  purchaseDate: string | null;
  priceCents: number | null;
  currency: string;
  shop: string | null;
  orderNo: string | null;
  openedAt: number | null;
  driedAt: number | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
  emptiedAt: number | null;
  inPrinter: InPrinter | null;
}

export interface SpoolEventView {
  id: number;
  at: number;
  kind: EventKind;
  deltaGrams: number;
  grossMeasured: number | null;
  note: string | null;
  source: EventSource;
}

export interface FilamentInput {
  manufacturerName: string;
  line?: string;
  material: string;
  colorName: string;
  colors: string[];
  finish?: Finish | null;
  diameter?: number;
  density?: number | null;
  netWeight?: number;
  spoolWeight?: number | null;
  bambuIdx?: string | null;
}

export interface SpoolPurchase {
  purchaseDate?: string | null;
  priceCents?: number | null;
  currency?: string;
  shop?: string | null;
  orderNo?: string | null;
}

export interface CreateSpoolInput extends SpoolPurchase {
  filamentId?: number;
  filament?: FilamentInput;
  count?: number;
  /** Net grams already on the spool; default is the filament's net weight. */
  remaining?: number;
  status?: "sealed" | "open";
  locationId?: number | null;
  rfidUuid?: string | null;
  tagUid?: string | null;
  notes?: string | null;
  /** Where the spool came from; recorded on its `created` event. */
  source?: EventSource;
}

export interface UpdateSpoolInput extends SpoolPurchase {
  status?: "sealed" | "open";
  locationId?: number | null;
  rfidUuid?: string | null;
  tagUid?: string | null;
  notes?: string | null;
}

export interface Summary {
  /** Spools by status. */
  counts: Record<SpoolStatus, number>;
  /** Sealed and open spools. */
  activeSpools: number;
  totalRemainingGrams: number;
  totalRemainingKg: number;
  lowStock: number;
}

export interface SpoolFilter {
  q?: string;
  material?: string;
  status?: SpoolStatus;
  /** A location id, or "none" for spools without a location. */
  locationId?: number | "none";
  includeArchived?: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const cleanText = (s: string | null | undefined) => (s === undefined ? undefined : s === null || s.trim() === "" ? null : s.trim());

export class InventoryService {
  constructor(
    private readonly repo: Repo,
    private readonly printers: PrinterSource,
    private readonly now: () => number = Date.now,
  ) {}

  // ---- manufacturers ----

  listManufacturers(): ManufacturerRow[] {
    return this.repo.listManufacturers();
  }

  createManufacturer(input: { name: string; emptySpoolWeight?: number | null }): ManufacturerRow {
    const name = input.name.trim();
    if (this.repo.findManufacturerByName(name)) throw new InventoryConflict("A manufacturer with this name already exists");
    return this.repo.insertManufacturer({ name, emptySpoolWeight: input.emptySpoolWeight ?? null, createdAt: this.now() });
  }

  updateManufacturer(id: number, patch: { name?: string; emptySpoolWeight?: number | null }): ManufacturerRow {
    const row = this.repo.getManufacturer(id);
    if (!row) throw new InventoryNotFound("Manufacturer not found");
    const next: Partial<ManufacturerRow> = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      const same = this.repo.findManufacturerByName(name);
      if (same && same.id !== id) throw new InventoryConflict("A manufacturer with this name already exists");
      next.name = name;
    }
    if (patch.emptySpoolWeight !== undefined) next.emptySpoolWeight = patch.emptySpoolWeight;
    this.repo.updateManufacturer(id, next);
    return this.repo.getManufacturer(id)!;
  }

  private manufacturerByName(name: string): ManufacturerRow {
    const trimmed = name.trim();
    return this.repo.findManufacturerByName(trimmed) ?? this.repo.insertManufacturer({ name: trimmed, emptySpoolWeight: null, createdAt: this.now() });
  }

  // ---- filaments ----

  private filamentView(f: FilamentRow, m: ManufacturerRow): FilamentView {
    return {
      id: f.id,
      manufacturer: { id: m.id, name: m.name, emptySpoolWeight: m.emptySpoolWeight },
      line: f.line,
      material: f.material,
      colorName: f.colorName,
      colors: f.colors,
      finish: f.finish,
      diameter: f.diameter,
      density: f.density,
      netWeight: f.netWeight,
      spoolWeight: f.spoolWeight,
      effectiveSpoolWeight: effectiveSpoolWeight(f.spoolWeight, m.emptySpoolWeight, DEFAULT_SPOOL_WEIGHT),
      bambuIdx: f.bambuIdx,
      createdAt: f.createdAt,
    };
  }

  listFilaments(): FilamentView[] {
    return this.repo.listFilaments().map((r) => this.filamentView(r.filament, r.manufacturer));
  }

  getFilament(id: number): FilamentView {
    const r = this.repo.getFilament(id);
    if (!r) throw new InventoryNotFound("Filament not found");
    return this.filamentView(r.filament, r.manufacturer);
  }

  private filamentFields(input: Omit<FilamentInput, "manufacturerName">) {
    return {
      line: (input.line ?? "").trim(),
      material: input.material.trim(),
      colorName: input.colorName.trim(),
      colors: input.colors.map((c) => c.toLowerCase()),
    };
  }

  createFilament(input: FilamentInput & { manufacturerId?: number }): FilamentView {
    const m = input.manufacturerId !== undefined ? this.repo.getManufacturer(input.manufacturerId) : this.manufacturerByName(input.manufacturerName);
    if (!m) throw new InventoryInvalid("Manufacturer not found");
    const f = this.insertFilament(m, input);
    return this.filamentView(f, m);
  }

  private insertFilament(m: ManufacturerRow, input: FilamentInput): FilamentRow {
    const base = this.filamentFields(input);
    return this.repo.insertFilament({
      manufacturerId: m.id,
      ...base,
      finish: input.finish ?? null,
      diameter: input.diameter ?? 1.75,
      density: input.density === undefined ? defaultDensity(base.material) : input.density,
      netWeight: input.netWeight ?? 1000,
      spoolWeight: input.spoolWeight ?? null,
      bambuIdx: cleanText(input.bambuIdx) ?? null,
      createdAt: this.now(),
    });
  }

  updateFilament(id: number, patch: Partial<Omit<FilamentInput, "manufacturerName">> & { manufacturerId?: number }): FilamentView {
    const cur = this.repo.getFilament(id);
    if (!cur) throw new InventoryNotFound("Filament not found");
    if (patch.manufacturerId !== undefined && !this.repo.getManufacturer(patch.manufacturerId)) throw new InventoryInvalid("Manufacturer not found");
    const next: Partial<FilamentRow> = {};
    if (patch.manufacturerId !== undefined) next.manufacturerId = patch.manufacturerId;
    if (patch.line !== undefined) next.line = patch.line.trim();
    if (patch.material !== undefined) next.material = patch.material.trim();
    if (patch.colorName !== undefined) next.colorName = patch.colorName.trim();
    if (patch.colors !== undefined) next.colors = patch.colors.map((c) => c.toLowerCase());
    if (patch.finish !== undefined) next.finish = patch.finish;
    if (patch.diameter !== undefined) next.diameter = patch.diameter;
    if (patch.density !== undefined) next.density = patch.density;
    if (patch.netWeight !== undefined) next.netWeight = patch.netWeight;
    if (patch.spoolWeight !== undefined) next.spoolWeight = patch.spoolWeight;
    if (patch.bambuIdx !== undefined) next.bambuIdx = cleanText(patch.bambuIdx) ?? null;
    this.repo.updateFilament(id, next);
    return this.getFilament(id);
  }

  deleteFilament(id: number): void {
    if (!this.repo.getFilament(id)) throw new InventoryNotFound("Filament not found");
    if (this.repo.countSpoolsOfFilament(id) > 0) throw new InventoryConflict("Spools still use this filament", "in_use");
    this.repo.deleteFilament(id);
  }

  // ---- locations ----

  listLocations(): (LocationRow & { spoolCount: number })[] {
    const counts = new Map<number, number>();
    for (const s of this.repo.listSpools()) {
      if (s.spool.locationId !== null && s.spool.status !== "archived") counts.set(s.spool.locationId, (counts.get(s.spool.locationId) ?? 0) + 1);
    }
    return this.repo.listLocations().map((l) => ({ ...l, spoolCount: counts.get(l.id) ?? 0 }));
  }

  createLocation(input: { name: string; kind?: LocationKind; sort?: number }): LocationRow {
    const name = input.name.trim();
    if (this.repo.findLocationByName(name)) throw new InventoryConflict("A location with this name already exists");
    return this.repo.insertLocation({ name, kind: input.kind ?? "shelf", sort: input.sort ?? this.repo.maxLocationSort() + 1, createdAt: this.now() });
  }

  updateLocation(id: number, patch: { name?: string; kind?: LocationKind; sort?: number }): LocationRow {
    if (!this.repo.getLocation(id)) throw new InventoryNotFound("Location not found");
    const next: Partial<LocationRow> = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      const same = this.repo.findLocationByName(name);
      if (same && same.id !== id) throw new InventoryConflict("A location with this name already exists");
      next.name = name;
    }
    if (patch.kind !== undefined) next.kind = patch.kind;
    if (patch.sort !== undefined) next.sort = patch.sort;
    this.repo.updateLocation(id, next);
    return this.repo.getLocation(id)!;
  }

  /** Spools there lose their location and get a `moved` event. */
  deleteLocation(id: number): { movedSpools: number } {
    const loc = this.repo.getLocation(id);
    if (!loc) throw new InventoryNotFound("Location not found");
    return this.repo.transaction(() => {
      const ids = this.repo.listSpoolIdsAt(id);
      const at = this.now();
      for (const spoolId of ids) {
        this.repo.updateSpool(spoolId, { locationId: null, updatedAt: at });
        this.repo.insertEvent({ spoolId, at, kind: "moved", deltaGrams: 0, grossMeasured: null, note: `${loc.name} → –`, source: "manual" });
      }
      this.repo.deleteLocation(id);
      return { movedSpools: ids.length };
    });
  }

  // ---- spools ----


  private view(j: SpoolJoined, live: Map<string, InPrinter>): SpoolView {
    const { spool: s, filament: f, manufacturer: m, location: l } = j;
    const r = computeRemaining(s.initialWeight, j.deltaSum);
    const fv = this.filamentView(f, m);
    return {
      id: s.id,
      code: s.code,
      status: s.status,
      filament: fv,
      location: l ? { id: l.id, name: l.name, kind: l.kind } : null,
      initialWeight: s.initialWeight,
      remaining: r.remaining,
      needsWeighing: r.needsWeighing,
      percent: percentOf(r.remaining, f.netWeight),
      tareGrams: fv.effectiveSpoolWeight,
      rfidUuid: s.rfidUuid,
      tagUid: s.tagUid,
      purchaseDate: s.purchaseDate,
      priceCents: s.priceCents,
      currency: s.currency,
      shop: s.shop,
      orderNo: s.orderNo,
      openedAt: s.openedAt,
      driedAt: s.driedAt,
      notes: s.notes,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      emptiedAt: s.emptiedAt,
      inPrinter: live.get(s.id) ?? null,
    };
  }

  /** Where spools are, from the slot assignments (RFID matches and manual choices alike). */
  private liveMap(): Map<string, InPrinter> {
    const names = new Map(this.printers.list().map((p) => [p.id, p.name]));
    const m = new Map<string, InPrinter>();
    for (const a of this.repo.listActiveAssignments()) {
      const printerName = names.get(a.printerId);
      if (printerName === undefined) continue;
      m.set(a.spoolId, { printerId: a.printerId, printerName, label: slotLabel(a.amsId, a.slotId), amsId: a.amsId, slotId: a.slotId, source: a.source });
    }
    return m;
  }

  listSpools(filter: SpoolFilter = {}): SpoolView[] {
    const live = this.liveMap();
    const q = filter.q?.trim().toLowerCase();
    const out: SpoolView[] = [];
    for (const j of this.repo.listSpools()) {
      const s = j.spool;
      if (filter.status ? s.status !== filter.status : s.status === "archived" && !filter.includeArchived) continue;
      if (filter.material && j.filament.material.toLowerCase() !== filter.material.toLowerCase()) continue;
      if (filter.locationId === "none" ? s.locationId !== null : filter.locationId !== undefined && s.locationId !== filter.locationId) continue;
      if (q) {
        const hay = [s.code, j.filament.colorName, j.manufacturer.name, j.filament.line, j.filament.material].join(" ").toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) continue;
      }
      out.push(this.view(j, live));
    }
    return out;
  }

  private joined(id: string): SpoolJoined {
    const j = this.repo.getSpool(id);
    if (!j) throw new InventoryNotFound("Spool not found");
    return j;
  }

  getSpool(id: string): SpoolView & { events: SpoolEventView[] } {
    const j = this.joined(id);
    return { ...this.view(j, this.liveMap()), events: this.repo.listEvents(id).map(eventView) };
  }

  private spoolView(id: string): SpoolView {
    return this.view(this.joined(id), this.liveMap());
  }

  private event(spoolId: string, kind: EventKind, extra: { deltaGrams?: number; grossMeasured?: number | null; note?: string | null; source?: EventSource } = {}): void {
    this.repo.insertEvent({
      spoolId,
      at: this.now(),
      kind,
      deltaGrams: round1(extra.deltaGrams ?? 0),
      grossMeasured: extra.grossMeasured ?? null,
      note: extra.note ?? null,
      source: extra.source ?? "manual",
    });
  }

  private touch(id: string, patch: Partial<Omit<SpoolRow, "id">> = {}): void {
    this.repo.updateSpool(id, { ...patch, updatedAt: this.now() });
  }

  private checkLocation(id: number | null | undefined): void {
    if (id !== null && id !== undefined && !this.repo.getLocation(id)) throw new InventoryInvalid("Location not found");
  }

  private checkRfid(rfid: string | null | undefined, selfId?: string): void {
    if (!rfid) return;
    const other = this.repo.findSpoolByRfid(rfid);
    if (other && other.id !== selfId) throw new InventoryConflict(`This RFID tag already belongs to spool ${other.code}`, "rfid_taken");
  }

  createSpools(input: CreateSpoolInput): SpoolView[] {
    const count = input.count ?? 1;
    if ((input.filamentId === undefined) === (input.filament === undefined)) throw new InventoryInvalid("Give either filamentId or a new filament");
    if (count > 1 && (input.rfidUuid || input.tagUid)) throw new InventoryInvalid("An RFID tag belongs to one spool: add them one at a time");
    this.checkLocation(input.locationId);
    this.checkRfid(input.rfidUuid);
    const ids = this.repo.transaction(() => {
      let filament: FilamentRow;
      if (input.filamentId !== undefined) {
        const f = this.repo.getFilament(input.filamentId);
        if (!f) throw new InventoryInvalid("Filament not found");
        filament = f.filament;
      } else {
        const inline = input.filament!;
        const m = this.manufacturerByName(inline.manufacturerName);
        const base = this.filamentFields(inline);
        // Reuse an identical filament instead of piling up duplicates.
        filament =
          this.repo
            .listFilamentsOf(m.id)
            .find((f) => f.line === base.line && f.material === base.material && f.colorName === base.colorName && f.colors.join() === base.colors.join()) ?? this.insertFilament(m, inline);
      }
      const remaining = input.remaining ?? filament.netWeight;
      const status = input.status ?? (remaining < filament.netWeight ? "open" : "sealed");
      const codes = this.repo.reserveSpoolCodes(count);
      const at = this.now();
      return codes.map((code) => {
        const id = randomUUID();
        this.repo.insertSpool({
          id,
          code,
          filamentId: filament.id,
          initialWeight: remaining,
          status,
          locationId: input.locationId ?? null,
          rfidUuid: input.rfidUuid || null,
          tagUid: input.tagUid || null,
          purchaseDate: input.purchaseDate ?? null,
          priceCents: input.priceCents ?? null,
          currency: input.currency ?? "EUR",
          shop: cleanText(input.shop) ?? null,
          orderNo: cleanText(input.orderNo) ?? null,
          openedAt: status === "open" ? at : null,
          driedAt: null,
          notes: cleanText(input.notes) ?? null,
          createdAt: at,
          updatedAt: at,
          emptiedAt: null,
        });
        this.event(id, "created", { source: input.source });
        return id;
      });
    });
    const live = this.liveMap();
    return ids.map((id) => this.view(this.joined(id), live));
  }

  updateSpool(id: string, patch: UpdateSpoolInput): SpoolView {
    const j = this.joined(id);
    if (patch.status !== undefined && (j.spool.status === "empty" || j.spool.status === "archived")) {
      throw new InventoryConflict("Use restore or unarchive to change this spool's status", "status_locked");
    }
    this.checkLocation(patch.locationId);
    this.checkRfid(patch.rfidUuid, id);
    this.repo.transaction(() => {
      const next: Partial<Omit<SpoolRow, "id">> = {};
      if (patch.status !== undefined && patch.status !== j.spool.status) {
        next.status = patch.status;
        if (patch.status === "open" && j.spool.openedAt === null) next.openedAt = this.now();
      }
      if (patch.locationId !== undefined && patch.locationId !== j.spool.locationId) {
        next.locationId = patch.locationId;
        const to = patch.locationId === null ? null : this.repo.getLocation(patch.locationId)!;
        this.event(id, "moved", { note: `${j.location?.name ?? "–"} → ${to?.name ?? "–"}` });
      }
      if (patch.rfidUuid !== undefined) next.rfidUuid = patch.rfidUuid || null;
      if (patch.tagUid !== undefined) next.tagUid = patch.tagUid || null;
      if (patch.purchaseDate !== undefined) next.purchaseDate = patch.purchaseDate;
      if (patch.priceCents !== undefined) next.priceCents = patch.priceCents;
      if (patch.currency !== undefined) next.currency = patch.currency;
      if (patch.shop !== undefined) next.shop = cleanText(patch.shop) ?? null;
      if (patch.orderNo !== undefined) next.orderNo = cleanText(patch.orderNo) ?? null;
      if (patch.notes !== undefined) next.notes = cleanText(patch.notes) ?? null;
      this.touch(id, next);
    });
    return this.spoolView(id);
  }

  /** Gross scale reading → net weight (gross − empty spool, never below 0) → a `weighed` event that corrects the remaining. */
  weigh(id: string, grossGrams: number): SpoolView {
    const j = this.joined(id);
    this.requireNotArchived(j);
    const tare = this.filamentView(j.filament, j.manufacturer).effectiveSpoolWeight;
    const net = Math.max(0, grossGrams - tare);
    const raw = computeRemaining(j.spool.initialWeight, j.deltaSum).raw;
    this.repo.transaction(() => {
      this.event(id, "weighed", { deltaGrams: net - raw, grossMeasured: grossGrams });
      this.touch(id);
    });
    return this.spoolView(id);
  }

  adjust(id: string, input: { deltaGrams?: number; setRemaining?: number; note?: string | null }): SpoolView {
    if ((input.deltaGrams === undefined) === (input.setRemaining === undefined)) throw new InventoryInvalid("Give either deltaGrams or setRemaining");
    const j = this.joined(id);
    this.requireNotArchived(j);
    const raw = computeRemaining(j.spool.initialWeight, j.deltaSum).raw;
    const delta = input.deltaGrams ?? input.setRemaining! - raw;
    this.repo.transaction(() => {
      this.event(id, "adjusted", { deltaGrams: delta, note: cleanText(input.note) });
      this.touch(id);
    });
    return this.spoolView(id);
  }

  markOpened(id: string): SpoolView {
    const j = this.joined(id);
    this.requireNotArchived(j);
    this.repo.transaction(() => {
      this.event(id, "opened");
      this.touch(id, { openedAt: this.now(), ...(j.spool.status === "sealed" ? { status: "open" as const } : {}) });
    });
    return this.spoolView(id);
  }

  markDried(id: string): SpoolView {
    const j = this.joined(id);
    this.requireNotArchived(j);
    this.repo.transaction(() => {
      this.event(id, "dried");
      this.touch(id, { driedAt: this.now() });
    });
    return this.spoolView(id);
  }

  empty(id: string): SpoolView {
    const j = this.joined(id);
    if (j.spool.status === "empty") throw new InventoryConflict("This spool is already empty", "already_empty");
    this.requireNotArchived(j);
    const raw = computeRemaining(j.spool.initialWeight, j.deltaSum).raw;
    this.repo.transaction(() => {
      this.event(id, "emptied", { deltaGrams: -raw });
      this.touch(id, { status: "empty", emptiedAt: this.now() });
    });
    return this.spoolView(id);
  }

  restore(id: string): SpoolView {
    const j = this.joined(id);
    if (j.spool.status !== "empty") throw new InventoryConflict("Only an empty spool can be restored", "not_empty");
    this.repo.transaction(() => {
      this.event(id, "restored");
      this.touch(id, { status: "open", emptiedAt: null });
    });
    return this.spoolView(id);
  }

  archive(id: string): SpoolView {
    const j = this.joined(id);
    if (j.spool.status === "archived") throw new InventoryConflict("This spool is already archived", "already_archived");
    this.touch(id, { status: "archived" });
    return this.spoolView(id);
  }

  unarchive(id: string): SpoolView {
    const j = this.joined(id);
    if (j.spool.status !== "archived") throw new InventoryConflict("This spool is not archived", "not_archived");
    this.touch(id, { status: j.spool.emptiedAt !== null ? "empty" : j.spool.openedAt !== null ? "open" : "sealed" });
    return this.spoolView(id);
  }

  /** Only a spool without history (besides its creation) can go: otherwise archive it. The code is not reused. */
  deleteSpool(id: string): void {
    this.joined(id);
    if (this.repo.countEventsBesidesCreated(id) > 0) throw new InventoryConflict("This spool has history. Archive it instead.", "has_history");
    this.repo.deleteSpool(id);
  }

  private requireNotArchived(j: SpoolJoined): void {
    if (j.spool.status === "archived") throw new InventoryConflict("This spool is archived. Unarchive it first.", "archived");
  }

  // ---- summary and AMS ----

  summary(limits: StockLimits = LOW_STOCK): Summary {
    const counts: Record<SpoolStatus, number> = { sealed: 0, open: 0, empty: 0, archived: 0 };
    let grams = 0;
    let low = 0;
    for (const j of this.repo.listSpools()) {
      counts[j.spool.status]++;
      if (j.spool.status !== "sealed" && j.spool.status !== "open") continue;
      const { remaining } = computeRemaining(j.spool.initialWeight, j.deltaSum);
      grams += remaining;
      if (isLow(remaining, j.filament.netWeight, limits)) low++;
    }
    return { counts, activeSpools: counts.sealed + counts.open, totalRemainingGrams: round1(grams), totalRemainingKg: Math.round(grams / 10) / 100, lowStock: low };
  }

  /** Filled AMS slots and external spools of all printers, to prefill "add a spool". */
  amsCandidates(): AmsCandidate[] {
    const entries = this.printers.list().map((p) => ({ name: p.name, snapshot: this.printers.snapshot(p.id) }));
    const list = amsCandidates(entries, (uuid) => (uuid ? (this.repo.findSpoolByRfid(uuid)?.id ?? null) : null));
    // A spool the owner put in this slot by hand counts as matched too.
    for (const c of list) {
      if (c.matchedSpoolId === null) c.matchedSpoolId = this.repo.findActiveAssignmentBySlot(c.printerId, c.amsId, c.slotId)?.spoolId ?? null;
    }
    return list;
  }
}

function eventView(e: SpoolEventRow): SpoolEventView {
  return { id: e.id, at: e.at, kind: e.kind, deltaGrams: e.deltaGrams, grossMeasured: e.grossMeasured, note: e.note, source: e.source };
}
