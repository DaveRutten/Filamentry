import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { BambuService } from "../src/bambu/service.js";
import { PrinterService } from "../src/printers/service.js";
import { createLogger } from "../src/logger.js";
import { makeEnv } from "./helpers.js";

function boot() {
  const env = makeEnv();
  env.keys.init();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu });
  return { env, app };
}
const H = { "x-filamentry": "1" };

describe("api", () => {
  it("health reports new, then ready after the recovery words are confirmed", async () => {
    const { app } = boot();
    expect((await app.inject("/api/health")).json()).toEqual({ status: "ok", version: "0.1.0-dev", state: "new" });
    const rec = await app.inject("/api/setup/recovery");
    expect(rec.json().words).toHaveLength(12);
    expect((await app.inject({ method: "POST", url: "/api/setup/recovery/ack", headers: H })).statusCode).toBe(200);
    expect((await app.inject("/api/health")).json().state).toBe("ready");
    expect((await app.inject("/api/setup/recovery")).statusCode).toBe(404);
  });

  it("rejects non-GET requests without X-Filamentry", async () => {
    const { app } = boot();
    const r = await app.inject({ method: "POST", url: "/api/printers", payload: {} });
    expect(r.statusCode).toBe(403);
  });

  it("creates a printer and never returns the access code", async () => {
    const { app, env } = boot();
    const r = await app.inject({ method: "POST", url: "/api/printers", headers: H, payload: { name: "X1C", host: "10.0.0.5", serial: "01S00A000000000", accessCode: "87654321", connection: "lan" } });
    expect(r.statusCode).toBe(201);
    expect(r.body).not.toContain("87654321");
    expect(r.json().accessCodeHint).toBe("••••21");
    const list = await app.inject("/api/printers");
    expect(list.body).not.toContain("87654321");
    expect(env.repo.listPrinters()[0]!.accessCode).toMatch(/^enc:v1:/);
  });

  it("validates input", async () => {
    const { app } = boot();
    const r = await app.inject({ method: "POST", url: "/api/printers", headers: H, payload: { name: "", serial: "x", connection: "lan" } });
    expect(r.statusCode).toBe(400);
  });

  it("only serves setup endpoints while locked", async () => {
    const { app, env } = boot();
    const words = env.keys.recoveryWords()!.join(" ");
    env.keys.acknowledgeRecovery();
    fs.rmSync(path.join(env.keyDir, "master.key"));
    const k2 = env.restart();
    k2.init();
    const logger = createLogger("silent");
    const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
    const printers = new PrinterService(env.repo, k2);
    const app2 = buildApp({ config, logger, keys: k2, repo: env.repo, db: env.handle, printers, bambu: new BambuService(env.repo, k2, createBambuCloud(logger), printers) });
    void app;
    expect((await app2.inject("/api/health")).json().state).toBe("locked");
    expect((await app2.inject("/api/printers")).statusCode).toBe(423);
    const bad = await app2.inject({ method: "POST", url: "/api/setup/unlock", headers: H, payload: { words: "abandon ".repeat(11) + "about" } });
    expect(bad.statusCode).toBe(400);
    const ok = await app2.inject({ method: "POST", url: "/api/setup/unlock", headers: H, payload: { words } });
    expect(ok.json().state).toBe("ready");
    expect((await app2.inject("/api/printers")).statusCode).toBe(200);
  });
});
