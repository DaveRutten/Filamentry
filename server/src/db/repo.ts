import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./index.js";
import { bambuAccount, filaments, importLines, imports, keyWrap, locations, manufacturers, meta, printers, spoolEvents, spools } from "./schema.js";
import type { KeyWrap } from "../crypto/secrets.js";

export type PrinterRow = typeof printers.$inferSelect;
export type BambuAccountRow = typeof bambuAccount.$inferSelect;
export type ManufacturerRow = typeof manufacturers.$inferSelect;
export type FilamentRow = typeof filaments.$inferSelect;
export type LocationRow = typeof locations.$inferSelect;
export type SpoolRow = typeof spools.$inferSelect;
export type SpoolEventRow = typeof spoolEvents.$inferSelect;
export type ImportRow = typeof imports.$inferSelect;
export type ImportLineRow = typeof importLines.$inferSelect;

/** A spool with everything the inventory service needs to compute its view. */
export interface SpoolJoined {
  spool: SpoolRow;
  filament: FilamentRow;
  manufacturer: ManufacturerRow;
  location: LocationRow | null;
  /** Sum of all event deltas. */
  deltaSum: number;
}

/**
 * All database access goes through this module, so other dialects (Postgres, MySQL)
 * can be added later behind the same methods.
 */
export class Repo {
  constructor(private readonly db: Db) {}

  getMeta(key: string): string | null {
    return this.db.select().from(meta).where(eq(meta.key, key)).get()?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.insert(meta).values({ key, value }).onConflictDoUpdate({ target: meta.key, set: { value } }).run();
  }

  /** Drops every encrypted value and the key bookkeeping. Printers and other data stay. */
  wipeSecrets(): void {
    this.db.transaction((tx) => {
      tx.update(printers).set({ accessCode: "" }).run();
      tx.delete(bambuAccount).run();
      tx.delete(keyWrap).run();
      tx.delete(meta).where(eq(meta.key, "key_check")).run();
      tx.delete(meta).where(eq(meta.key, "recovery_acked")).run();
    });
  }

  getKeyWrap(): KeyWrap | null {
    const r = this.db.select().from(keyWrap).where(eq(keyWrap.id, 1)).get();
    return r ? { version: r.version, salt: r.salt, nonce: r.nonce, ciphertext: r.ciphertext, tag: r.tag } : null;
  }

  setKeyWrap(w: KeyWrap): void {
    const row = { id: 1, ...w, createdAt: Date.now() };
    this.db.insert(keyWrap).values(row).onConflictDoUpdate({ target: keyWrap.id, set: row }).run();
  }

  listPrinters(): PrinterRow[] {
    return this.db.select().from(printers).all();
  }

  getPrinter(id: string): PrinterRow | null {
    return this.db.select().from(printers).where(eq(printers.id, id)).get() ?? null;
  }

  insertPrinter(row: PrinterRow): void {
    this.db.insert(printers).values(row).run();
  }

  updatePrinter(id: string, patch: Partial<Omit<PrinterRow, "id">>): void {
    this.db.update(printers).set(patch).where(eq(printers.id, id)).run();
  }

  deletePrinter(id: string): void {
    this.db.delete(printers).where(eq(printers.id, id)).run();
  }

  getBambuAccount(): BambuAccountRow | null {
    return this.db.select().from(bambuAccount).where(eq(bambuAccount.id, 1)).get() ?? null;
  }

  saveBambuAccount(row: Omit<BambuAccountRow, "id">): void {
    const full = { id: 1, ...row };
    this.db.insert(bambuAccount).values(full).onConflictDoUpdate({ target: bambuAccount.id, set: full }).run();
  }

  patchBambuAccount(patch: Partial<Omit<BambuAccountRow, "id">>): void {
    this.db.update(bambuAccount).set(patch).where(eq(bambuAccount.id, 1)).run();
  }

  deleteBambuAccount(): void {
    this.db.delete(bambuAccount).where(eq(bambuAccount.id, 1)).run();
  }

  // ---- inventory ----

  /** Runs `fn` in one transaction (repo calls inside it share the connection). */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(() => fn());
  }

  /** Reserves `n` consecutive spool codes ("F-0001"). The counter only ever grows, so codes are never reused. */
  reserveSpoolCodes(n: number): string[] {
    return this.transaction(() => {
      const start = Number(this.getMeta("spool_seq") ?? "0");
      this.setMeta("spool_seq", String(start + n));
      return Array.from({ length: n }, (_, i) => `F-${String(start + i + 1).padStart(4, "0")}`);
    });
  }

  listManufacturers(): ManufacturerRow[] {
    return this.db.select().from(manufacturers).orderBy(sql`lower(${manufacturers.name})`).all();
  }

  getManufacturer(id: number): ManufacturerRow | null {
    return this.db.select().from(manufacturers).where(eq(manufacturers.id, id)).get() ?? null;
  }

  findManufacturerByName(name: string): ManufacturerRow | null {
    return this.db.select().from(manufacturers).where(sql`lower(${manufacturers.name}) = lower(${name})`).get() ?? null;
  }

  insertManufacturer(row: Omit<ManufacturerRow, "id">): ManufacturerRow {
    return this.db.insert(manufacturers).values(row).returning().get();
  }

  updateManufacturer(id: number, patch: Partial<Omit<ManufacturerRow, "id">>): void {
    this.db.update(manufacturers).set(patch).where(eq(manufacturers.id, id)).run();
  }

  listFilaments(): { filament: FilamentRow; manufacturer: ManufacturerRow }[] {
    return this.db
      .select({ filament: filaments, manufacturer: manufacturers })
      .from(filaments)
      .innerJoin(manufacturers, eq(filaments.manufacturerId, manufacturers.id))
      .orderBy(sql`lower(${manufacturers.name})`, asc(filaments.line), asc(filaments.colorName))
      .all();
  }

  getFilament(id: number): { filament: FilamentRow; manufacturer: ManufacturerRow } | null {
    return (
      this.db
        .select({ filament: filaments, manufacturer: manufacturers })
        .from(filaments)
        .innerJoin(manufacturers, eq(filaments.manufacturerId, manufacturers.id))
        .where(eq(filaments.id, id))
        .get() ?? null
    );
  }

  /** Filaments of one manufacturer, for de-duplicating inline creation. */
  listFilamentsOf(manufacturerId: number): FilamentRow[] {
    return this.db.select().from(filaments).where(eq(filaments.manufacturerId, manufacturerId)).all();
  }

  insertFilament(row: Omit<FilamentRow, "id">): FilamentRow {
    return this.db.insert(filaments).values(row).returning().get();
  }

  updateFilament(id: number, patch: Partial<Omit<FilamentRow, "id">>): void {
    this.db.update(filaments).set(patch).where(eq(filaments.id, id)).run();
  }

  deleteFilament(id: number): void {
    this.db.delete(filaments).where(eq(filaments.id, id)).run();
  }

  countSpoolsOfFilament(filamentId: number): number {
    return this.db.select({ n: count() }).from(spools).where(eq(spools.filamentId, filamentId)).get()?.n ?? 0;
  }

  listLocations(): LocationRow[] {
    return this.db.select().from(locations).orderBy(asc(locations.sort), sql`lower(${locations.name})`).all();
  }

  getLocation(id: number): LocationRow | null {
    return this.db.select().from(locations).where(eq(locations.id, id)).get() ?? null;
  }

  findLocationByName(name: string): LocationRow | null {
    return this.db.select().from(locations).where(sql`lower(${locations.name}) = lower(${name})`).get() ?? null;
  }

  maxLocationSort(): number {
    return this.db.select({ m: sql<number | null>`max(${locations.sort})` }).from(locations).get()?.m ?? 0;
  }

  insertLocation(row: Omit<LocationRow, "id">): LocationRow {
    return this.db.insert(locations).values(row).returning().get();
  }

  updateLocation(id: number, patch: Partial<Omit<LocationRow, "id">>): void {
    this.db.update(locations).set(patch).where(eq(locations.id, id)).run();
  }

  deleteLocation(id: number): void {
    this.db.delete(locations).where(eq(locations.id, id)).run();
  }

  listSpoolIdsAt(locationId: number): string[] {
    return this.db.select({ id: spools.id }).from(spools).where(eq(spools.locationId, locationId)).all().map((r) => r.id);
  }

  private spoolSelect() {
    return this.db
      .select({
        spool: spools,
        filament: filaments,
        manufacturer: manufacturers,
        location: locations,
        deltaSum: sql<number>`coalesce((select sum(${spoolEvents.deltaGrams}) from ${spoolEvents} where ${spoolEvents.spoolId} = ${spools.id}), 0)`,
      })
      .from(spools)
      .innerJoin(filaments, eq(spools.filamentId, filaments.id))
      .innerJoin(manufacturers, eq(filaments.manufacturerId, manufacturers.id))
      .leftJoin(locations, eq(spools.locationId, locations.id));
  }

  listSpools(): SpoolJoined[] {
    return this.spoolSelect().orderBy(asc(spools.code)).all();
  }

  getSpool(id: string): SpoolJoined | null {
    return this.spoolSelect().where(eq(spools.id, id)).get() ?? null;
  }

  findSpoolByRfid(rfidUuid: string): SpoolRow | null {
    return this.db.select().from(spools).where(eq(spools.rfidUuid, rfidUuid)).get() ?? null;
  }

  insertSpool(row: SpoolRow): void {
    this.db.insert(spools).values(row).run();
  }

  updateSpool(id: string, patch: Partial<Omit<SpoolRow, "id">>): void {
    this.db.update(spools).set(patch).where(eq(spools.id, id)).run();
  }

  /** Events go with the spool (foreign key cascade). */
  deleteSpool(id: string): void {
    this.db.delete(spools).where(eq(spools.id, id)).run();
  }

  insertEvent(row: Omit<SpoolEventRow, "id">): void {
    this.db.insert(spoolEvents).values(row).run();
  }

  /** Newest first. */
  listEvents(spoolId: string): SpoolEventRow[] {
    return this.db.select().from(spoolEvents).where(eq(spoolEvents.spoolId, spoolId)).orderBy(desc(spoolEvents.at), desc(spoolEvents.id)).all();
  }

  countEventsBesidesCreated(spoolId: string): number {
    return (
      this.db
        .select({ n: count() })
        .from(spoolEvents)
        .where(and(eq(spoolEvents.spoolId, spoolId), sql`${spoolEvents.kind} <> 'created'`))
        .get()?.n ?? 0
    );
  }

  // ---- import inbox ----

  insertImport(row: ImportRow): void {
    this.db.insert(imports).values(row).run();
  }

  getImport(id: string): ImportRow | null {
    return this.db.select().from(imports).where(eq(imports.id, id)).get() ?? null;
  }

  updateImport(id: string, patch: Partial<Omit<ImportRow, "id">>): void {
    this.db.update(imports).set(patch).where(eq(imports.id, id)).run();
  }

  /** Newest first, with the number of lines per status. */
  listImports(): (ImportRow & { counts: Record<"draft" | "confirmed" | "discarded", number> })[] {
    const rows = this.db.select().from(imports).orderBy(desc(imports.createdAt)).all();
    const grouped = this.db
      .select({ importId: importLines.importId, status: importLines.status, n: count() })
      .from(importLines)
      .groupBy(importLines.importId, importLines.status)
      .all();
    return rows.map((r) => {
      const counts = { draft: 0, confirmed: 0, discarded: 0 };
      for (const g of grouped) if (g.importId === r.id) counts[g.status] = g.n;
      return { ...r, counts };
    });
  }

  insertImportLines(rows: ImportLineRow[]): void {
    for (const row of rows) this.db.insert(importLines).values(row).run();
  }

  listImportLines(importId: string): ImportLineRow[] {
    return this.db.select().from(importLines).where(eq(importLines.importId, importId)).orderBy(asc(importLines.position)).all();
  }

  getImportLine(id: string): ImportLineRow | null {
    return this.db.select().from(importLines).where(eq(importLines.id, id)).get() ?? null;
  }

  updateImportLine(id: string, patch: Partial<Omit<ImportLineRow, "id" | "importId">>): void {
    this.db.update(importLines).set(patch).where(eq(importLines.id, id)).run();
  }

  countDraftLines(importId: string): number {
    return this.db.select({ n: count() }).from(importLines).where(and(eq(importLines.importId, importId), eq(importLines.status, "draft"))).get()?.n ?? 0;
  }
}
