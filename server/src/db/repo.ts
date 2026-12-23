import type { NotificationFilter } from "../notifications/service.js";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Db } from "./index.js";
import { authSettings, bambuAccount, filaments, importLines, imports, keyWrap, locations, manufacturers, meta, notifications, printJobs, printUsage, printers, sessions, slotAssignments, spoolEvents, spools, userPrefs, users, type UsageStatus } from "./schema.js";
import type { KeyWrap } from "../crypto/secrets.js";

export type PrinterRow = typeof printers.$inferSelect;
export type BambuAccountRow = typeof bambuAccount.$inferSelect;
export type ManufacturerRow = typeof manufacturers.$inferSelect;
export type FilamentRow = typeof filaments.$inferSelect;
export type LocationRow = typeof locations.$inferSelect;
export type SpoolRow = typeof spools.$inferSelect;
export type SpoolEventRow = typeof spoolEvents.$inferSelect;
export type SlotAssignmentRow = typeof slotAssignments.$inferSelect;
export type PrintJobRow = typeof printJobs.$inferSelect;
export type PrintUsageRow = typeof printUsage.$inferSelect;
export type ImportRow = typeof imports.$inferSelect;
export type ImportLineRow = typeof importLines.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type AuthSettingsRow = typeof authSettings.$inferSelect;
export type UserPrefsRow = typeof userPrefs.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;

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
  private eventListeners = new Set<(e: Omit<SpoolEventRow, "id">) => void>();

  constructor(private readonly db: Db) {}

  /** Called after every spool event is written (inside the caller's transaction, if any). Returns an unsubscribe function. */
  onSpoolEvent(fn: (e: Omit<SpoolEventRow, "id">) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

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
    for (const fn of this.eventListeners) fn(row);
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

  // ---- slot assignments ----

  listActiveAssignments(printerId?: string): SlotAssignmentRow[] {
    const active = isNull(slotAssignments.endedAt);
    return this.db.select().from(slotAssignments).where(printerId ? and(active, eq(slotAssignments.printerId, printerId)) : active).orderBy(asc(slotAssignments.id)).all();
  }

  findActiveAssignmentBySlot(printerId: string, amsId: number | null, slotId: number): SlotAssignmentRow | null {
    const ams = amsId === null ? isNull(slotAssignments.amsId) : eq(slotAssignments.amsId, amsId);
    return this.db.select().from(slotAssignments).where(and(isNull(slotAssignments.endedAt), eq(slotAssignments.printerId, printerId), ams, eq(slotAssignments.slotId, slotId))).get() ?? null;
  }

  findActiveAssignmentOfSpool(spoolId: string): SlotAssignmentRow | null {
    return this.db.select().from(slotAssignments).where(and(isNull(slotAssignments.endedAt), eq(slotAssignments.spoolId, spoolId))).get() ?? null;
  }

  insertAssignment(row: Omit<SlotAssignmentRow, "id">): SlotAssignmentRow {
    return this.db.insert(slotAssignments).values(row).returning().get();
  }

  endAssignment(id: number, at: number): void {
    this.db.update(slotAssignments).set({ endedAt: at }).where(eq(slotAssignments.id, id)).run();
  }

  /** Newest first: where a spool has been. */
  listAssignmentsOfSpool(spoolId: string): SlotAssignmentRow[] {
    return this.db.select().from(slotAssignments).where(eq(slotAssignments.spoolId, spoolId)).orderBy(desc(slotAssignments.assignedAt), desc(slotAssignments.id)).all();
  }

  // ---- print jobs and usage ----

  insertJob(row: PrintJobRow): void {
    this.db.insert(printJobs).values(row).run();
  }

  getJob(id: string): PrintJobRow | null {
    return this.db.select().from(printJobs).where(eq(printJobs.id, id)).get() ?? null;
  }

  updateJob(id: string, patch: Partial<Omit<PrintJobRow, "id">>): void {
    this.db.update(printJobs).set(patch).where(eq(printJobs.id, id)).run();
  }

  /** Updates only while the job still has the expected usage status. Returns whether it did. */
  updateJobIfUsage(id: string, expected: UsageStatus[], patch: Partial<Omit<PrintJobRow, "id">>): boolean {
    return this.db.update(printJobs).set(patch).where(and(eq(printJobs.id, id), inArray(printJobs.usageStatus, expected))).run().changes > 0;
  }

  /** Ends a running job; false when it was not running any more (so only the first caller wins). */
  closeJob(id: string, patch: Partial<Omit<PrintJobRow, "id">>): boolean {
    return this.db.update(printJobs).set(patch).where(and(eq(printJobs.id, id), eq(printJobs.state, "running"))).run().changes > 0;
  }

  findOpenJob(printerId: string): PrintJobRow | null {
    return this.db.select().from(printJobs).where(and(eq(printJobs.printerId, printerId), eq(printJobs.state, "running"))).orderBy(desc(printJobs.startedAt)).get() ?? null;
  }

  /** Jobs with a usage row that has no spool (and not skipped): they need a spool linked. */
  private jobsWhere(printerId?: string, needsSpool?: boolean) {
    const needs = needsSpool
      ? sql`${printJobs.usageStatus} <> 'skipped' and exists (select 1 from ${printUsage} where ${printUsage.jobId} = ${printJobs.id} and ${printUsage.spoolId} is null)`
      : undefined;
    const p = printerId ? eq(printJobs.printerId, printerId) : undefined;
    return p && needs ? and(p, needs) : (p ?? needs);
  }

  /** Unlinked usage rows of one printer slot from jobs that ended after `since`, newest job first. */
  listUnassignedUsageForSlot(printerId: string, amsId: number | null, slotId: number, since: number): { usage: PrintUsageRow; job: PrintJobRow }[] {
    const ams = amsId === null ? isNull(printUsage.amsId) : eq(printUsage.amsId, amsId);
    return this.db
      .select({ usage: printUsage, job: printJobs })
      .from(printUsage)
      .innerJoin(printJobs, eq(printUsage.jobId, printJobs.id))
      .where(and(eq(printJobs.printerId, printerId), isNull(printUsage.spoolId), ams, eq(printUsage.slotId, slotId), gte(printJobs.endedAt, since), inArray(printJobs.usageStatus, ["booked", "unknown"])))
      .orderBy(desc(printJobs.startedAt))
      .all();
  }

  /** When the last assignment of a slot ended, or null. */
  lastAssignmentEnd(printerId: string, amsId: number | null, slotId: number): number | null {
    const ams = amsId === null ? isNull(slotAssignments.amsId) : eq(slotAssignments.amsId, amsId);
    return this.db.select({ m: sql<number | null>`max(${slotAssignments.endedAt})` }).from(slotAssignments).where(and(eq(slotAssignments.printerId, printerId), ams, eq(slotAssignments.slotId, slotId))).get()?.m ?? null;
  }

  listJobs(opts: { limit: number; offset: number; printerId?: string; needsSpool?: boolean }): PrintJobRow[] {
    const where = this.jobsWhere(opts.printerId, opts.needsSpool);
    return this.db.select().from(printJobs).where(where).orderBy(desc(printJobs.startedAt), desc(printJobs.id)).limit(opts.limit).offset(opts.offset).all();
  }

  countJobs(printerId?: string, needsSpool?: boolean): number {
    return this.db.select({ n: count() }).from(printJobs).where(this.jobsWhere(printerId, needsSpool)).get()?.n ?? 0;
  }

  /** Jobs that started in [from, to), oldest first. */
  listJobsBetween(from: number, to: number): PrintJobRow[] {
    return this.db.select().from(printJobs).where(and(gte(printJobs.startedAt, from), lt(printJobs.startedAt, to))).orderBy(asc(printJobs.startedAt)).all();
  }

  listJobsByUsageStatus(status: UsageStatus): PrintJobRow[] {
    return this.db.select().from(printJobs).where(and(eq(printJobs.usageStatus, status), sql`${printJobs.state} <> 'running'`)).orderBy(asc(printJobs.startedAt)).all();
  }

  findJobByDedupeKey(key: string): PrintJobRow | null {
    return this.db.select().from(printJobs).where(eq(printJobs.dedupeKey, key)).get() ?? null;
  }

  /** Jobs of a printer that started within `windowMs` of `startedAt`. */
  listJobsStartedNear(printerId: string, startedAt: number, windowMs: number): PrintJobRow[] {
    return this.db
      .select()
      .from(printJobs)
      .where(and(eq(printJobs.printerId, printerId), gte(printJobs.startedAt, startedAt - windowMs), lte(printJobs.startedAt, startedAt + windowMs)))
      .all();
  }

  insertUsage(row: Omit<PrintUsageRow, "id">): PrintUsageRow {
    return this.db.insert(printUsage).values(row).returning().get();
  }

  /** Drops rows that have no `used` event behind them (booked rows stay). */
  deleteUnbookedUsage(jobId: string): void {
    this.db.delete(printUsage).where(and(eq(printUsage.jobId, jobId), eq(printUsage.booked, false))).run();
  }

  getUsage(id: number): PrintUsageRow | null {
    return this.db.select().from(printUsage).where(eq(printUsage.id, id)).get() ?? null;
  }

  updateUsage(id: number, patch: Partial<Omit<PrintUsageRow, "id" | "jobId">>): void {
    this.db.update(printUsage).set(patch).where(eq(printUsage.id, id)).run();
  }

  listUsage(jobIds: string[]): PrintUsageRow[] {
    if (jobIds.length === 0) return [];
    return this.db.select().from(printUsage).where(inArray(printUsage.jobId, jobIds)).orderBy(asc(printUsage.id)).all();
  }

  /** Usage rows (newest job first) that book against one spool. */
  listUsageOfSpool(spoolId: string): PrintUsageRow[] {
    return this.db.select().from(printUsage).where(eq(printUsage.spoolId, spoolId)).orderBy(desc(printUsage.id)).all();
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

  // ---- sign-in ----

  countUsers(): number {
    return this.db.select({ n: count() }).from(users).get()?.n ?? 0;
  }

  getUser(id: string): UserRow | null {
    return this.db.select().from(users).where(eq(users.id, id)).get() ?? null;
  }

  getUserByName(username: string): UserRow | null {
    return this.db.select().from(users).where(eq(users.username, username)).get() ?? null;
  }

  /** The first user, or null. Single-user installs only have this one. */
  firstUser(): UserRow | null {
    return this.db.select().from(users).orderBy(asc(users.createdAt)).limit(1).get() ?? null;
  }

  /** Inserts the user only while the table is empty. Returns false when someone else got there first. */
  insertFirstUser(row: UserRow): boolean {
    return this.db.transaction((tx) => {
      const n = tx.select({ n: count() }).from(users).get()?.n ?? 0;
      if (n > 0) return false;
      tx.insert(users).values(row).run();
      return true;
    });
  }

  updateUser(id: string, patch: Partial<Omit<UserRow, "id">>): void {
    this.db.update(users).set(patch).where(eq(users.id, id)).run();
  }

  insertSession(row: SessionRow): void {
    this.db.insert(sessions).values(row).run();
  }

  getSessionByHash(tokenHash: string): SessionRow | null {
    return this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get() ?? null;
  }

  getSession(id: string): SessionRow | null {
    return this.db.select().from(sessions).where(eq(sessions.id, id)).get() ?? null;
  }

  listSessions(userId: string): SessionRow[] {
    return this.db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.lastSeenAt)).all();
  }

  touchSession(id: string, lastSeenAt: number, expiresAt: number): void {
    this.db.update(sessions).set({ lastSeenAt, expiresAt }).where(eq(sessions.id, id)).run();
  }

  deleteSession(userId: string, id: string): boolean {
    return this.db.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.id, id))).run().changes > 0;
  }

  deleteSessionsOfUser(userId: string): number {
    return this.db.delete(sessions).where(eq(sessions.userId, userId)).run().changes;
  }

  deleteOtherSessions(userId: string, keepId: string): number {
    return this.db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepId))).run().changes;
  }

  deleteExpiredSessions(now: number): void {
    this.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  }

  getAuthSettings(): AuthSettingsRow {
    const r = this.db.select().from(authSettings).where(eq(authSettings.id, 1)).get();
    if (r) return r;
    this.db.insert(authSettings).values({ id: 1 }).onConflictDoNothing().run();
    return this.db.select().from(authSettings).where(eq(authSettings.id, 1)).get()!;
  }

  updateAuthSettings(patch: Partial<Omit<AuthSettingsRow, "id">>): void {
    this.getAuthSettings();
    this.db.update(authSettings).set(patch).where(eq(authSettings.id, 1)).run();
  }

  // ---- preferences ----

  getPrefs(userId: string): UserPrefsRow | null {
    return this.db.select().from(userPrefs).where(eq(userPrefs.userId, userId)).get() ?? null;
  }

  upsertPrefs(userId: string, patch: Partial<Omit<UserPrefsRow, "userId">>): UserPrefsRow {
    const now = Date.now();
    this.db
      .insert(userPrefs)
      .values({ userId, ...patch, updatedAt: now })
      .onConflictDoUpdate({ target: userPrefs.userId, set: { ...patch, updatedAt: now } })
      .run();
    return this.getPrefs(userId)!;
  }

  // ---- notifications ----

  insertNotification(row: NotificationRow): void {
    this.db.insert(notifications).values(row).run();
  }

  getNotification(id: string): NotificationRow | null {
    return this.db.select().from(notifications).where(eq(notifications.id, id)).get() ?? null;
  }

  updateNotification(id: string, patch: Partial<Omit<NotificationRow, "id">>): void {
    this.db.update(notifications).set(patch).where(eq(notifications.id, id)).run();
  }

  /** The newest unread, not archived notification of a subject. */
  findOpenNotification(dedupeKey: string): NotificationRow | null {
    return (
      this.db
        .select()
        .from(notifications)
        .where(and(eq(notifications.dedupeKey, dedupeKey), isNull(notifications.readAt), isNull(notifications.archivedAt)))
        .orderBy(desc(notifications.createdAt))
        .get() ?? null
    );
  }

  private notificationFilter(filter: NotificationFilter) {
    if (filter === "archived") return isNotNull(notifications.archivedAt);
    if (filter === "unread") return and(isNull(notifications.readAt), isNull(notifications.archivedAt));
    return isNull(notifications.archivedAt);
  }

  listNotifications(filter: NotificationFilter, limit: number, offset: number): NotificationRow[] {
    return this.db
      .select()
      .from(notifications)
      .where(this.notificationFilter(filter))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit)
      .offset(offset)
      .all();
  }

  countNotifications(filter: NotificationFilter): number {
    return this.db.select({ n: count() }).from(notifications).where(this.notificationFilter(filter)).get()?.n ?? 0;
  }

  markAllNotificationsRead(at: number): number {
    return this.db.update(notifications).set({ readAt: at }).where(and(isNull(notifications.readAt), isNull(notifications.archivedAt))).run().changes;
  }

  /** Keeps the newest `keep` notifications; older ones that were read or archived go. */
  pruneNotifications(keep: number): void {
    this.db.run(sql`delete from notifications where id in (select id from notifications order by created_at desc limit -1 offset ${keep}) and (read_at is not null or archived_at is not null)`);
  }
}
