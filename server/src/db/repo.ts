import { eq } from "drizzle-orm";
import type { Db } from "./index.js";
import { bambuAccount, keyWrap, meta, printers } from "./schema.js";
import type { KeyWrap } from "../crypto/secrets.js";

export type PrinterRow = typeof printers.$inferSelect;
export type BambuAccountRow = typeof bambuAccount.$inferSelect;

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
}
