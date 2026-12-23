import fs from "node:fs";
import path from "node:path";
import {
  decryptField,
  encryptField,
  generateMasterKey,
  generateRecoveryWords,
  keyCheckMatches,
  keyCheckValue,
  normalizeWords,
  recoveryWordsValid,
  unwrapMasterKey,
  wrapMasterKey,
} from "./secrets.js";
import type { Repo } from "../db/repo.js";

export type KeyState = "ready" | "locked" | "new";

const KEY_FILE = "master.key";

/**
 * Owns the master key. States:
 *  - ready: key loaded and matches the stored check value, recovery words acknowledged
 *  - new: key created on this start (or recovery words not yet acknowledged)
 *  - locked: DB has a key check, but the key file is missing or wrong; only unlock works
 */
export class KeyService {
  private key: Buffer | null = null;
  private pendingWords: string | null = null;
  private locked = false;

  constructor(private readonly repo: Repo, private readonly keyDir: string) {}

  private get keyPath(): string {
    return path.join(this.keyDir, KEY_FILE);
  }

  private readKeyFile(): Buffer | null {
    try {
      const raw = Buffer.from(fs.readFileSync(this.keyPath, "utf8").trim(), "base64");
      return raw.length === 32 ? raw : null;
    } catch {
      return null;
    }
  }

  private writeKeyFile(key: Buffer): void {
    fs.mkdirSync(this.keyDir, { recursive: true });
    fs.writeFileSync(this.keyPath, key.toString("base64") + "\n", { mode: 0o600 });
    try {
      fs.chmodSync(this.keyPath, 0o600);
    } catch {
      /* not supported on every filesystem */
    }
  }

  /** Call once at startup. */
  init(): void {
    const check = this.repo.getMeta("key_check");
    const fileKey = this.readKeyFile();
    if (check) {
      if (fileKey && keyCheckMatches(fileKey, check)) {
        this.key = fileKey;
        this.locked = false;
        if (this.repo.getMeta("recovery_acked") !== "1") this.ensurePendingWords();
      } else {
        this.key = null;
        this.locked = true;
      }
      return;
    }
    // No database data yet: create a key (reuse a key file that is already there).
    const key = fileKey ?? generateMasterKey();
    if (!fileKey) this.writeKeyFile(key);
    this.repo.setMeta("key_check", keyCheckValue(key));
    this.repo.setMeta("recovery_acked", "0");
    this.key = key;
    this.locked = false;
    this.ensurePendingWords();
  }

  /** The words are only held in memory. If the process restarted before acknowledgement, make fresh ones. */
  private ensurePendingWords(): void {
    if (this.pendingWords || !this.key) return;
    const words = generateRecoveryWords();
    this.repo.setKeyWrap(wrapMasterKey(this.key, words));
    this.pendingWords = words;
  }

  get state(): KeyState {
    if (this.locked || !this.key) return "locked";
    return this.recoveryPending ? "new" : "ready";
  }

  get recoveryPending(): boolean {
    return this.repo.getMeta("recovery_acked") !== "1";
  }

  /** Words exactly while not acknowledged. */
  recoveryWords(): string[] | null {
    if (!this.recoveryPending || !this.pendingWords) return null;
    return this.pendingWords.split(" ");
  }

  acknowledgeRecovery(): void {
    this.repo.setMeta("recovery_acked", "1");
    this.pendingWords = null;
  }

  /** Whether these are the recovery words of this installation. Changes nothing. */
  wordsMatch(words: string): boolean {
    if (!recoveryWordsValid(words)) return false;
    const wrap = this.repo.getKeyWrap();
    const check = this.repo.getMeta("key_check");
    if (!wrap || !check) return false;
    const key = unwrapMasterKey(wrap, normalizeWords(words));
    return !!key && keyCheckMatches(key, check);
  }

  unlock(words: string): boolean {
    if (!recoveryWordsValid(words)) return false;
    const wrap = this.repo.getKeyWrap();
    const check = this.repo.getMeta("key_check");
    if (!wrap || !check) return false;
    const key = unwrapMasterKey(wrap, normalizeWords(words));
    if (!key || !keyCheckMatches(key, check)) return false;
    this.writeKeyFile(key);
    this.key = key;
    this.locked = false;
    return true;
  }

  /**
   * Last resort when the key file and the recovery words are both lost: forget every stored
   * secret (access codes, Bambu account), make a new key and new words. Other data stays.
   */
  resetSecrets(): void {
    if (!this.locked) throw new Error("Only a locked installation can be reset");
    this.repo.wipeSecrets();
    try {
      fs.rmSync(this.keyPath, { force: true });
    } catch {
      /* a read-only or missing file is replaced below */
    }
    this.key = null;
    this.pendingWords = null;
    this.locked = false;
    this.init();
  }

  get isUnlocked(): boolean {
    return this.key !== null;
  }

  encrypt(table: string, column: string, rowId: string | number, plain: string): string {
    if (!this.key) throw new Error("Secrets are locked");
    return encryptField(this.key, table, column, rowId, plain);
  }

  decrypt(table: string, column: string, rowId: string | number, stored: string): string {
    if (!this.key) throw new Error("Secrets are locked");
    return decryptField(this.key, table, column, rowId, stored);
  }
}
