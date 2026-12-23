import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  decryptField,
  encryptField,
  generateMasterKey,
  generateRecoveryWords,
  keyCheckMatches,
  keyCheckValue,
  unwrapMasterKey,
  wrapMasterKey,
} from "../src/crypto/secrets.js";
import { makeEnv } from "./helpers.js";

describe("field encryption", () => {
  const key = generateMasterKey();

  it("round trips and uses the enc:v1 format with a fresh nonce", () => {
    const a = encryptField(key, "printers", "access_code", "p1", "12345678");
    const b = encryptField(key, "printers", "access_code", "p1", "12345678");
    expect(a).toMatch(/^enc:v1:[A-Za-z0-9_-]+$/);
    expect(a).not.toBe(b);
    expect(decryptField(key, "printers", "access_code", "p1", a)).toBe("12345678");
    expect(a).not.toContain("12345678");
  });

  it("fails when a byte is flipped", () => {
    const enc = encryptField(key, "t", "c", "1", "secret");
    const raw = Buffer.from(enc.slice(7), "base64url");
    raw[14] = (raw[14] ?? 0) ^ 1;
    expect(() => decryptField(key, "t", "c", "1", "enc:v1:" + raw.toString("base64url"))).toThrow();
  });

  it("fails with a different row id, column or key", () => {
    const enc = encryptField(key, "t", "c", "1", "secret");
    expect(() => decryptField(key, "t", "c", "2", enc)).toThrow();
    expect(() => decryptField(key, "t", "x", "1", enc)).toThrow();
    expect(() => decryptField(generateMasterKey(), "t", "c", "1", enc)).toThrow();
  });
});

describe("recovery wrap", () => {
  it("generates 12 words and unwraps with the right ones only", () => {
    const words = generateRecoveryWords();
    expect(words.split(" ")).toHaveLength(12);
    const key = generateMasterKey();
    const wrap = wrapMasterKey(key, words);
    expect(wrap.version).toBe(1);
    expect(unwrapMasterKey(wrap, words)?.equals(key)).toBe(true);
    expect(unwrapMasterKey(wrap, "  " + words.toUpperCase().replace(/ /g, "  ") + " ")?.equals(key)).toBe(true);
    expect(unwrapMasterKey(wrap, generateRecoveryWords())).toBeNull();
  });

  it("key check value detects the wrong key", () => {
    const key = generateMasterKey();
    expect(keyCheckMatches(key, keyCheckValue(key))).toBe(true);
    expect(keyCheckMatches(generateMasterKey(), keyCheckValue(key))).toBe(false);
  });
});

describe("key states", () => {
  it("new install: creates the key file (0600), shows words once, then ready", () => {
    const env = makeEnv();
    env.keys.init();
    expect(env.keys.state).toBe("new");
    const keyFile = path.join(env.keyDir, "master.key");
    expect(fs.existsSync(keyFile)).toBe(true);
    if (process.platform !== "win32") expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600);
    const words = env.keys.recoveryWords();
    expect(words).toHaveLength(12);
    env.keys.acknowledgeRecovery();
    expect(env.keys.state).toBe("ready");
    expect(env.keys.recoveryWords()).toBeNull();

    const restarted = env.restart();
    restarted.init();
    expect(restarted.state).toBe("ready");
    const enc = restarted.encrypt("printers", "access_code", "x", "abcd1234");
    expect(restarted.decrypt("printers", "access_code", "x", enc)).toBe("abcd1234");
  });

  it("is locked when the key file is missing, and unlocks with the words", () => {
    const env = makeEnv();
    env.keys.init();
    const words = env.keys.recoveryWords()!.join(" ");
    env.keys.acknowledgeRecovery();
    const enc = env.keys.encrypt("t", "c", "1", "hello");
    fs.rmSync(path.join(env.keyDir, "master.key"));

    const locked = env.restart();
    locked.init();
    expect(locked.state).toBe("locked");
    expect(() => locked.decrypt("t", "c", "1", enc)).toThrow();
    expect(locked.unlock("abandon ".repeat(11) + "about")).toBe(false);
    expect(locked.state).toBe("locked");
    expect(locked.unlock(words)).toBe(true);
    expect(locked.state).toBe("ready");
    expect(fs.existsSync(path.join(env.keyDir, "master.key"))).toBe(true);
    expect(locked.decrypt("t", "c", "1", enc)).toBe("hello");
  });

  it("is locked when the key file holds a different key", () => {
    const env = makeEnv();
    env.keys.init();
    env.keys.acknowledgeRecovery();
    fs.writeFileSync(path.join(env.keyDir, "master.key"), generateMasterKey().toString("base64"));
    const k = env.restart();
    k.init();
    expect(k.state).toBe("locked");
  });
});
