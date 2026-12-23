import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { BambuService } from "../src/bambu/service.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { createLogger } from "../src/logger.js";
import { PrinterService } from "../src/printers/service.js";
import { LABEL_DEFAULTS, normalizeBaseUrl } from "../src/settings/labels.js";
import { makeEnv, signIn } from "./helpers.js";

function boot() {
  const env = makeEnv();
  env.keys.init();
  env.keys.acknowledgeRecovery();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu });
  signIn(app, env.repo);
  return { env, app };
}
const H = { "x-filamentry": "1" };
const put = (app: ReturnType<typeof boot>["app"], payload: unknown) => app.inject({ method: "PUT", url: "/api/settings/labels", headers: H, payload: payload as object });

describe("normalizeBaseUrl", () => {
  it("accepts empty, http and https and drops trailing slashes", () => {
    expect(normalizeBaseUrl("")).toBe("");
    expect(normalizeBaseUrl("  ")).toBe("");
    expect(normalizeBaseUrl("https://filamentry.s1.daverutten.nl")).toBe("https://filamentry.s1.daverutten.nl");
    expect(normalizeBaseUrl("https://filamentry.s1.daverutten.nl/")).toBe("https://filamentry.s1.daverutten.nl");
    expect(normalizeBaseUrl("http://192.168.1.20:8484//")).toBe("http://192.168.1.20:8484");
    expect(normalizeBaseUrl("https://example.org/tools/filamentry/")).toBe("https://example.org/tools/filamentry");
    expect(normalizeBaseUrl("HTTPS://Example.ORG")).toBe("https://example.org");
  });
  it("refuses other schemes, credentials, query, fragment and junk", () => {
    for (const bad of ["ftp://x.example", "javascript:alert(1)", "data:text/html,hi", "filamentry.local", "https://user:pw@x.example", "https://x.example/?a=1", "https://x.example/#/inventory", "https://x.example/a b", "http://", "https://" + "a".repeat(250)]) {
      expect(normalizeBaseUrl(bad), bad).toBeNull();
    }
  });
});

describe("label settings api", () => {
  it("returns defaults, then stores a change", async () => {
    const { app } = boot();
    expect((await app.inject("/api/settings/labels")).json()).toEqual(LABEL_DEFAULTS);
    const r = await put(app, { baseUrl: "https://filamentry.s1.daverutten.nl/", format: "tape18", color: true });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ baseUrl: "https://filamentry.s1.daverutten.nl", format: "tape18", color: true });
    expect((await app.inject("/api/settings/labels")).json().format).toBe("tape18");
  });
  it("keeps what is not sent", async () => {
    const { app } = boot();
    await put(app, { baseUrl: "http://nas.local:8484" });
    expect((await put(app, { format: "a4" })).json()).toEqual({ baseUrl: "http://nas.local:8484", format: "a4", color: false });
  });
  it("rejects bad URLs, unknown formats and extra fields", async () => {
    const { app } = boot();
    expect((await put(app, { baseUrl: "javascript:alert(1)" })).statusCode).toBe(400);
    expect((await put(app, { baseUrl: "ftp://nas" })).statusCode).toBe(400);
    expect((await put(app, { format: "tape99" })).statusCode).toBe(400);
    expect((await put(app, { other: 1 })).statusCode).toBe(400);
    expect((await app.inject("/api/settings/labels")).json()).toEqual(LABEL_DEFAULTS);
  });
  it("is guarded like the other routes", async () => {
    const { app } = boot();
    expect((await app.inject({ method: "PUT", url: "/api/settings/labels", payload: { format: "a4" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/settings/labels", headers: { ...H, host: "evil.example" }, payload: { format: "a4" } })).statusCode).toBe(421);
  });
});
