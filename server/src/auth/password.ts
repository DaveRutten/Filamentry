import { randomBytes, scrypt, scryptSync, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** Hash format: scrypt$N$r$p$salt(base64)$hash(base64). The parameters travel with the hash, so they can be raised later. */
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
const KEY_LEN = 64;
const MAX_MEM = 128 * 1024 * 1024;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

function derive(password: string, salt: Buffer, o: { N: number; r: number; p: number }, len: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: o.N, r: o.r, p: o.p, maxmem: MAX_MEM };
  return new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, PARAMS, KEY_LEN);
  return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), key.toString("base64")].join("$");
}

/** Constant-time comparison of the derived keys. A malformed stored hash never matches. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || N > 2 ** 20 || r > 32 || p > 16 || (N & (N - 1)) !== 0) return false;
  const salt = Buffer.from(parts[4] ?? "", "base64");
  const expected = Buffer.from(parts[5] ?? "", "base64");
  if (salt.length < 8 || expected.length < 16) return false;
  try {
    const key = await derive(password, salt, { N, r, p }, expected.length);
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

/** A real hash of a random value, computed once, so unknown user names cost the same time as known ones. */
let dummy: string | null = null;
export function dummyHash(): string {
  if (!dummy) {
    const salt = randomBytes(16);
    dummy = ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), scryptSync(randomBytes(16), salt, KEY_LEN, { N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, maxmem: MAX_MEM }).toString("base64")].join("$");
  }
  return dummy;
}

/** Returns a message when the password is not acceptable, otherwise null. Server-side minimum; the web shows a strength hint. */
export function passwordProblem(password: string, username = ""): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters`;
  if (username && password.toLowerCase() === username.toLowerCase()) return "The password must not be the same as the user name";
  if (/^(.)\1+$/.test(password)) return "Use more than one repeated character";
  return null;
}
