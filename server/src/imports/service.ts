import { randomUUID } from "node:crypto";
import type { CatalogEntry, CatalogService } from "../catalog/service.js";
import { normHex } from "../catalog/derive.js";
import type { ImportLineRow, ImportRow, Repo } from "../db/repo.js";
import { FINISHES, type ImportKind, type ImportStatus, type LineStatus } from "../db/schema.js";
import { InventoryConflict, InventoryInvalid, InventoryNotFound } from "../inventory/errors.js";
import type { FilamentView, InventoryService, SpoolView } from "../inventory/service.js";
import type { Notifier } from "../notifications/service.js";
import { parseCsv } from "./csv.js";
import { parseInvoiceText } from "./invoice.js";
import { EXACT_MATCH, MIN_MATCH, scoreMatch, STRONG_MATCH } from "./match.js";
import { fetchSpoolman, mapSpoolman } from "./spoolman.js";
import { emptyData, type Confidence, type ImportLineData, type ParsedLine } from "./types.js";

export const MAX_LINES = 500;

export interface ImportSummary {
  id: string;
  kind: ImportKind;
  label: string;
  status: ImportStatus;
  ignored: number;
  note: string | null;
  createdAt: number;
  counts: Record<LineStatus, number>;
}

export interface ImportLineView {
  id: string;
  position: number;
  status: LineStatus;
  confidence: Confidence;
  raw: string;
  data: ImportLineData;
  /** From parsing, plus what is still missing. */
  issues: string[];
  matchFilamentId: number | null;
  /** The chosen existing filament. */
  filament: FilamentView | null;
  locationId: number | null;
  spoolIds: string[];
  /** Enough to add the spools. */
  complete: boolean;
}

export interface MatchCandidates {
  filaments: { filament: FilamentView; score: number }[];
  catalog: { catalogId: number; entry: CatalogEntry; score: number }[];
}

export interface ConfirmResult {
  created: SpoolView[];
  failed: { lineId: string; error: string }[];
  /** Lines that were not drafts (already added or discarded). */
  skipped: number;
}

export interface LinePatch {
  data?: Partial<ImportLineData>;
  /** An existing filament, or null to make a new one from the line's fields. */
  matchFilamentId?: number | null;
  locationId?: number | null;
  /** Fill the line from this catalogue entry (and make a new filament). */
  catalogId?: number;
  /** true discards the line, false brings it back. */
  discarded?: boolean;
}

const FIELD_ISSUE = /^(No (material|brand|colour)|The Spoolman filament has no|.* is missing$)/;
const round1 = (n: number) => Math.round(n * 10) / 10;

function missing(d: ImportLineData, matchId: number | null): string[] {
  if (matchId !== null) return [];
  const out: string[] = [];
  if (!d.manufacturer.trim()) out.push("Brand is missing");
  if (!d.material.trim()) out.push("Material is missing");
  if (!d.colorName.trim()) out.push("Colour name is missing");
  if (d.colors.length === 0) out.push("Colour is missing");
  return out;
}

function applyCatalog(d: ImportLineData, e: CatalogEntry, overwrite: boolean): void {
  if (overwrite || !d.line) d.line = e.line;
  d.manufacturer = e.manufacturer;
  if (overwrite || !d.material) d.material = e.material;
  if (overwrite || !d.colorName) d.colorName = e.colorName;
  if (overwrite || d.colors.length === 0) d.colors = e.colors;
  if (overwrite || d.finish === null) d.finish = e.finish;
  if (overwrite || d.diameter === null) d.diameter = e.diameter;
  if (overwrite || d.density === null) d.density = e.density;
  if (overwrite || d.netWeight === null) d.netWeight = e.netWeight;
  if (overwrite || d.spoolWeight === null) d.spoolWeight = e.spoolWeight;
  d.catalogLabel = [e.manufacturer, e.line || e.material, e.colorName].join(" · ");
}

/** The import inbox: parses sources into draft lines, lets the user edit them and adds spools only when confirmed. */
export class ImportService {
  constructor(
    private readonly repo: Repo,
    private readonly inv: InventoryService,
    private readonly catalog: CatalogService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly notifier?: Notifier,
  ) {}

  // ---- creating ----

  createFromText(text: string): ImportSummary {
    const names = [...this.catalog.brands().map((b) => b.name), ...this.repo.listManufacturers().map((m) => m.name)];
    const { lines, ignored } = parseInvoiceText(text, [...new Set(names)]);
    if (lines.length === 0) throw new InventoryInvalid(ignored > 0 ? "Only totals, shipping or contact lines were found. Paste the lines with the filament you ordered." : "There is nothing to read in that text.");
    return this.store("text", "", lines, { ignored });
  }

  createFromCsv(csv: string, filename = ""): ImportSummary {
    const lines = parseCsv(csv);
    if (lines.length === 0) throw new InventoryInvalid("The CSV has a header but no rows");
    return this.store("csv", filename.slice(0, 120), lines);
  }

  async createFromSpoolman(url: string): Promise<ImportSummary> {
    const { base, data } = await fetchSpoolman(url, this.fetchImpl);
    const { lines, filamentsWithoutSpool } = mapSpoolman(data);
    if (lines.length === 0) throw new InventoryInvalid("This Spoolman has no spools to import");
    const note = filamentsWithoutSpool > 0 ? `${filamentsWithoutSpool} filament${filamentsWithoutSpool === 1 ? "" : "s"} without a spool were not imported` : null;
    return this.store("spoolman", base.host, lines, { note });
  }

  private store(kind: ImportKind, label: string, parsed: ParsedLine[], extra: { ignored?: number; note?: string | null } = {}): ImportSummary {
    if (parsed.length > MAX_LINES) throw new InventoryInvalid(`That is ${parsed.length} lines; up to ${MAX_LINES} fit in one import. Split it in parts.`);
    const filaments = this.inv.listFilaments();
    const at = this.now();
    const id = randomUUID();
    this.repo.transaction(() => {
      this.repo.insertImport({ id, kind, label, status: "open", ignored: extra.ignored ?? 0, note: extra.note ?? null, createdAt: at, updatedAt: at });
      this.repo.insertImportLines(
        parsed.map((p, i) => {
          const e = this.enrich(p, kind, filaments);
          return { id: randomUUID(), importId: id, position: i, status: "draft", confidence: e.confidence, raw: p.raw, data: e.data, issues: e.issues, matchFilamentId: e.matchFilamentId, locationId: null, spoolIds: [], createdAt: at, updatedAt: at };
        }),
      );
    });
    this.notifier?.notify({
      kind: "import",
      level: "info",
      titleKey: "notif.import_waiting.title",
      bodyKey: "notif.import_waiting.body",
      params: { name: label || kind, count: parsed.length },
      link: { type: "import", id },
      dedupeKey: `import:${id}`,
    });
    return this.summary(id);
  }

  /** Matches an existing filament or the catalogue and fills what the source did not say. */
  private enrich(p: ParsedLine, kind: ImportKind, filaments: FilamentView[]): { data: ImportLineData; matchFilamentId: number | null; issues: string[]; confidence: Confidence } {
    const d: ImportLineData = { ...emptyData(), ...p.data };
    let matchFilamentId: number | null = null;
    if (d.manufacturer || d.material || d.colorName) {
      const best = this.existingMatches(d, filaments, 1)[0];
      if (best && best.score >= EXACT_MATCH) matchFilamentId = best.filament.id;
      else {
        const cat = this.catalogMatches(d, 1)[0];
        if (cat && cat.score >= STRONG_MATCH) applyCatalog(d, cat.entry, false);
      }
    }
    const issues = p.issues.filter((i) => !FIELD_ISSUE.test(i));
    const complete = missing(d, matchFilamentId).length === 0;
    const matched = matchFilamentId !== null || d.catalogLabel !== null;
    const confidence: Confidence = p.confident && complete && (kind !== "text" || matched) ? "sure" : "check";
    return { data: d, matchFilamentId, issues, confidence };
  }

  private existingMatches(d: ImportLineData, filaments: FilamentView[], limit: number): { filament: FilamentView; score: number }[] {
    return filaments
      .map((f) => ({ filament: f, score: scoreMatch(d, { manufacturer: f.manufacturer.name, line: f.line, material: f.material, colorName: f.colorName }) }))
      .filter((m) => m.score >= MIN_MATCH)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  private catalogMatches(d: ImportLineData, limit: number): { catalogId: number; entry: CatalogEntry; score: number }[] {
    const found = new Map<number, CatalogEntry>();
    const add = (list: CatalogEntry[]) => list.forEach((e) => found.set(e.id, e));
    if (d.colorName.trim()) add(this.catalog.search({ brand: d.manufacturer, material: d.material, color: d.colorName, limit: 20 }));
    if (found.size < limit && d.colorName.trim()) add(this.catalog.search({ brand: d.manufacturer, color: d.colorName, limit: 20 }));
    if (found.size < limit) add(this.catalog.search({ q: [d.manufacturer, d.line, d.colorName].join(" "), limit: 20 }));
    return [...found.values()]
      .map((entry) => ({ catalogId: entry.id, entry, score: scoreMatch(d, entry) }))
      .filter((m) => m.score >= MIN_MATCH)
      .sort((a, b) => b.score - a.score || Number(b.entry.diameter === 1.75) - Number(a.entry.diameter === 1.75))
      .slice(0, limit);
  }

  // ---- reading ----

  private toSummary(r: ImportRow & { counts: Record<LineStatus, number> }): ImportSummary {
    return { id: r.id, kind: r.kind, label: r.label, status: r.status, ignored: r.ignored, note: r.note, createdAt: r.createdAt, counts: r.counts };
  }

  list(): ImportSummary[] {
    return this.repo.listImports().map((r) => this.toSummary(r));
  }

  private summary(id: string): ImportSummary {
    const r = this.repo.listImports().find((x) => x.id === id);
    if (!r) throw new InventoryNotFound("Import not found");
    return this.toSummary(r);
  }

  private requireImport(id: string): ImportRow {
    const r = this.repo.getImport(id);
    if (!r) throw new InventoryNotFound("Import not found");
    return r;
  }

  private requireLine(importId: string, lineId: string): ImportLineRow {
    const l = this.repo.getImportLine(lineId);
    if (!l || l.importId !== importId) throw new InventoryNotFound("Line not found");
    return l;
  }

  private lineView(l: ImportLineRow, filaments: Map<number, FilamentView>): ImportLineView {
    const filament = l.matchFilamentId !== null ? (filaments.get(l.matchFilamentId) ?? null) : null;
    const gaps = missing(l.data, filament ? l.matchFilamentId : null);
    return {
      id: l.id,
      position: l.position,
      status: l.status,
      confidence: l.confidence,
      raw: l.raw,
      data: l.data,
      issues: [...l.issues, ...gaps],
      matchFilamentId: filament ? l.matchFilamentId : null,
      filament,
      locationId: l.locationId,
      spoolIds: l.spoolIds,
      complete: gaps.length === 0,
    };
  }

  get(id: string): { import: ImportSummary; lines: ImportLineView[] } {
    this.requireImport(id);
    const filaments = new Map(this.inv.listFilaments().map((f) => [f.id, f]));
    return { import: this.summary(id), lines: this.repo.listImportLines(id).map((l) => this.lineView(l, filaments)) };
  }

  /** Existing filaments and catalogue entries that fit a line, best first. */
  matches(importId: string, lineId: string): MatchCandidates {
    const l = this.requireLine(importId, lineId);
    const d = l.data;
    return { filaments: this.existingMatches(d, this.inv.listFilaments(), 4), catalog: this.catalogMatches(d, 5) };
  }

  // ---- editing ----

  updateLine(importId: string, lineId: string, patch: LinePatch): ImportLineView {
    const imp = this.requireImport(importId);
    const l = this.requireLine(importId, lineId);
    if (l.status === "confirmed") throw new InventoryConflict("This line was already added to the inventory", "line_confirmed");
    if (imp.status === "discarded") throw new InventoryConflict("This import was discarded", "import_discarded");
    const d: ImportLineData = { ...l.data };
    let matchFilamentId = l.matchFilamentId;
    let status = l.status;
    let issues = l.issues;
    let edited = false;

    if (patch.data) {
      const p = patch.data;
      const filamentKeys = ["manufacturer", "line", "material", "colorName", "colors"] as const;
      if (filamentKeys.some((k) => p[k] !== undefined)) d.catalogLabel = null;
      Object.assign(d, p);
      d.colors = d.colors.map((c) => normHex(c)).filter((c): c is string => c !== null).slice(0, 4);
      d.quantity = Math.min(50, Math.max(1, Math.round(d.quantity || 1)));
      if (d.finish !== null && !(FINISHES as readonly string[]).includes(d.finish)) d.finish = null;
      for (const k of ["manufacturer", "line", "material", "colorName"] as const) d[k] = d[k].trim();
      edited = true;
    }
    if (patch.catalogId !== undefined) {
      const e = this.catalog.get(patch.catalogId);
      if (!e) throw new InventoryInvalid("Catalogue entry not found");
      applyCatalog(d, e, true);
      matchFilamentId = null;
      edited = true;
    }
    if (patch.matchFilamentId !== undefined) {
      if (patch.matchFilamentId === null) {
        // "New filament": start from the filament it was matched to so it can be adjusted.
        const cur = l.matchFilamentId !== null ? this.inv.listFilaments().find((f) => f.id === l.matchFilamentId) : undefined;
        if (cur) {
          Object.assign(d, { manufacturer: cur.manufacturer.name, line: cur.line, material: cur.material, colorName: cur.colorName, colors: cur.colors, finish: cur.finish, diameter: cur.diameter, density: cur.density, netWeight: cur.netWeight, spoolWeight: cur.spoolWeight });
        }
        matchFilamentId = null;
      } else {
        if (!this.repo.getFilament(patch.matchFilamentId)) throw new InventoryInvalid("Filament not found");
        matchFilamentId = patch.matchFilamentId;
      }
      edited = true;
    }
    let locationId = l.locationId;
    if (patch.locationId !== undefined) {
      if (patch.locationId !== null && !this.repo.getLocation(patch.locationId)) throw new InventoryInvalid("Location not found");
      locationId = patch.locationId;
    }
    if (patch.discarded !== undefined) status = patch.discarded ? "discarded" : "draft";
    if (edited) issues = issues.filter((i) => i.startsWith("Archived in Spoolman"));
    const complete = missing(d, matchFilamentId).length === 0;
    const confidence: Confidence = edited ? (complete ? "sure" : "check") : l.confidence;
    this.repo.transaction(() => {
      this.repo.updateImportLine(lineId, { data: d, matchFilamentId, locationId, status, issues, confidence, updatedAt: this.now() });
      this.settle(importId);
    });
    const filaments = new Map(this.inv.listFilaments().map((f) => [f.id, f]));
    return this.lineView(this.repo.getImportLine(lineId)!, filaments);
  }

  /** An import with no drafts left is done. */
  private settle(importId: string): void {
    const imp = this.repo.getImport(importId)!;
    if (imp.status === "discarded") return;
    const status: ImportStatus = this.repo.countDraftLines(importId) === 0 ? "done" : "open";
    this.repo.updateImport(importId, { status, updatedAt: this.now() });
  }

  discardImport(id: string): ImportSummary {
    this.requireImport(id);
    this.repo.transaction(() => {
      for (const l of this.repo.listImportLines(id)) if (l.status === "draft") this.repo.updateImportLine(l.id, { status: "discarded", updatedAt: this.now() });
      this.repo.updateImport(id, { status: "discarded", updatedAt: this.now() });
    });
    return this.summary(id);
  }

  // ---- confirming ----

  /** Adds spools for the chosen draft lines (all drafts when none are given). Lines that are not drafts are skipped, so repeating a request changes nothing. */
  confirm(importId: string, input: { lineIds?: string[]; locationId?: number | null } = {}): ConfirmResult {
    const imp = this.requireImport(importId);
    if (imp.status === "discarded") throw new InventoryConflict("This import was discarded", "import_discarded");
    if (input.locationId !== undefined && input.locationId !== null && !this.repo.getLocation(input.locationId)) throw new InventoryInvalid("Location not found");
    const all = this.repo.listImportLines(importId);
    const wanted = input.lineIds ? new Set(input.lineIds) : null;
    if (wanted) for (const id of wanted) if (!all.some((l) => l.id === id)) throw new InventoryNotFound("Line not found");
    const result: ConfirmResult = { created: [], failed: [], skipped: 0 };
    for (const l of all) {
      if (wanted && !wanted.has(l.id)) continue;
      if (l.status !== "draft") {
        result.skipped++;
        continue;
      }
      try {
        const spools = this.repo.transaction(() => this.confirmLine(l, input.locationId ?? null));
        result.created.push(...spools);
      } catch (e) {
        if (e instanceof InventoryInvalid || e instanceof InventoryConflict || e instanceof InventoryNotFound) result.failed.push({ lineId: l.id, error: e.message });
        else throw e;
      }
    }
    this.settle(importId);
    return result;
  }

  private confirmLine(l: ImportLineRow, defaultLocation: number | null): SpoolView[] {
    const d = l.data;
    const gaps = missing(d, l.matchFilamentId);
    if (gaps.length > 0) throw new InventoryInvalid(gaps.join(", "));
    let locationId = l.locationId ?? defaultLocation;
    if (l.locationId === null && d.locationName) {
      locationId = (this.repo.findLocationByName(d.locationName) ?? this.inv.createLocation({ name: d.locationName.slice(0, 60) })).id;
    }
    const purchase = { purchaseDate: d.purchaseDate, priceCents: d.priceCents, currency: d.currency, shop: d.shop, orderNo: d.orderNo, notes: d.notes };
    const common = { count: d.quantity, remaining: d.remaining === null ? undefined : round1(d.remaining), locationId, source: "import" as const, ...purchase };
    const spools =
      l.matchFilamentId !== null
        ? this.inv.createSpools({ ...common, filamentId: l.matchFilamentId })
        : this.inv.createSpools({
            ...common,
            filament: {
              manufacturerName: d.manufacturer,
              line: d.line,
              material: d.material,
              colorName: d.colorName,
              colors: d.colors,
              finish: d.finish,
              diameter: d.diameter ?? undefined,
              density: d.density ?? undefined,
              netWeight: d.netWeight ?? undefined,
              spoolWeight: d.spoolWeight,
            },
          });
    const done = d.archived ? spools.map((s) => this.inv.archive(s.id)) : spools;
    this.repo.updateImportLine(l.id, { status: "confirmed", spoolIds: done.map((s) => s.id), updatedAt: this.now() });
    return done;
  }
}
