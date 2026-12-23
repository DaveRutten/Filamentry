import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

const PREFIX = "enc:v1:";
const NONCE_LEN = 12;
const TAG_LEN = 16;

export interface KeyWrap {
  version: number;
  salt: string; // base64
  nonce: string; // base64
  ciphertext: string; // base64
  tag: string; // base64
}

export function generateMasterKey(): Buffer {
  return randomBytes(32);
}

/** HMAC-SHA256(masterKey, "filamentry-key-check"), base64. Detects a wrong or missing key. */
export function keyCheckValue(masterKey: Buffer): string {
  return createHmac("sha256", masterKey).update("filamentry-key-check").digest("base64");
}

export function keyCheckMatches(masterKey: Buffer, stored: string): boolean {
  const a = Buffer.from(keyCheckValue(masterKey));
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function aad(table: string, column: string, rowId: string | number): Buffer {
  return Buffer.from(`${table}.${column}.${rowId}`, "utf8");
}

export function encryptField(key: Buffer, table: string, column: string, rowId: string | number, plain: string): string {
  const nonce = randomBytes(NONCE_LEN);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(aad(table, column, rowId));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const tag = c.getAuthTag();
  return PREFIX + Buffer.concat([nonce, ct, tag]).toString("base64url");
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function decryptField(key: Buffer, table: string, column: string, rowId: string | number, stored: string): string {
  if (!isEncrypted(stored)) throw new Error("Value is not an encrypted field");
  const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
  if (raw.length < NONCE_LEN + TAG_LEN) throw new Error("Encrypted field is truncated");
  const nonce = raw.subarray(0, NONCE_LEN);
  const tag = raw.subarray(raw.length - TAG_LEN);
  const ct = raw.subarray(NONCE_LEN, raw.length - TAG_LEN);
  const d = createDecipheriv("aes-256-gcm", key, nonce);
  d.setAAD(aad(table, column, rowId));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

/** 128 bits of entropy as 12 BIP39 English words. */
export function generateRecoveryWords(): string {
  return generateMnemonic(wordlist, 128);
}

export function normalizeWords(input: string): string {
  return input.toLowerCase().split(/[\s,]+/).filter(Boolean).join(" ");
}

export function recoveryWordsValid(input: string): boolean {
  const n = normalizeWords(input);
  return n.split(" ").length === 12 && validateMnemonic(n, wordlist);
}

function kek(words: string, salt: Buffer): Buffer {
  return scryptSync(normalizeWords(words), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

export function wrapMasterKey(masterKey: Buffer, words: string): KeyWrap {
  const salt = randomBytes(16);
  const nonce = randomBytes(NONCE_LEN);
  const c = createCipheriv("aes-256-gcm", kek(words, salt), nonce);
  c.setAAD(Buffer.from("filamentry.key_wrap.1"));
  const ct = Buffer.concat([c.update(masterKey), c.final()]);
  return {
    version: 1,
    salt: salt.toString("base64"),
    nonce: nonce.toString("base64"),
    ciphertext: ct.toString("base64"),
    tag: c.getAuthTag().toString("base64"),
  };
}

/** Returns the master key, or null when the words are wrong. */
export function unwrapMasterKey(wrap: KeyWrap, words: string): Buffer | null {
  try {
    const d = createDecipheriv("aes-256-gcm", kek(words, Buffer.from(wrap.salt, "base64")), Buffer.from(wrap.nonce, "base64"));
    d.setAAD(Buffer.from("filamentry.key_wrap.1"));
    d.setAuthTag(Buffer.from(wrap.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(wrap.ciphertext, "base64")), d.final()]);
  } catch {
    return null;
  }
}
