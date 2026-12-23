import { describe, expect, it } from "vitest";
import { loadConfig, parseDatabaseUrl } from "../src/config.js";
import { describeConnectionError } from "../src/printers/errors.js";

describe("config", () => {
  it("defaults", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ port: 8484, host: "0.0.0.0", dataDir: "/data", keyDir: "/keys", logLevel: "info", version: "0.1.0-dev" });
    expect(c.databaseUrl).toBe("sqlite:/data/filamentry.db");
  });

  it("accepts sqlite and rejects other schemes with a clear message", () => {
    expect(parseDatabaseUrl("sqlite:/data/x.db").file).toBe("/data/x.db");
    expect(() => parseDatabaseUrl("postgres://u:p@h/db")).toThrow("DATABASE_URL scheme postgres is not supported yet in this build; use sqlite");
    expect(() => parseDatabaseUrl("mysql://h/db")).toThrow(/scheme mysql is not supported yet/);
  });
});

describe("describeConnectionError", () => {
  it("classifies", () => {
    expect(describeConnectionError(new Error("Connection refused: Not authorized"))).toMatch(/^Authentication failed/);
    expect(describeConnectionError(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toMatch(/^Unreachable/);
    expect(describeConnectionError(Object.assign(new Error("x"), { code: "ETIMEDOUT" }))).toMatch(/^Timed out/);
    expect(describeConnectionError(Object.assign(new Error("bad"), { code: "ERR_SSL_WRONG_VERSION_NUMBER" }))).toMatch(/^TLS error/);
    expect(describeConnectionError(new Error("connack timeout"))).toMatch(/^Timed out/);
  });
});
