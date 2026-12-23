import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
import { z, ZodError } from "zod";
import type { Logger } from "pino";
import type { Config } from "../config.js";
import { BambuCloud, CloudError, NeedsLoginError } from "../bambu/cloud.js";
import { BambuService } from "../bambu/service.js";
import type { KeyService } from "../crypto/keystate.js";
import type { DbHandle } from "../db/index.js";
import type { Repo } from "../db/repo.js";
import { ftpsTest } from "../printers/ftps.js";
import { PrinterConfigError, PrinterNotFound, PrinterService } from "../printers/service.js";
import type { PrinterSnapshot } from "../printers/runtime.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  keys: KeyService;
  repo: Repo;
  db: Pick<DbHandle, "scheme" | "file">;
  printers: PrinterService;
  bambu: BambuService;
}

const serial = z.string().trim().regex(/^[A-Za-z0-9]{6,32}$/, "Serial number: letters and digits only");
const host = z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.\-:]+$/, "Use an IP address or host name");
const printerBody = z.object({
  name: z.string().trim().min(1).max(80),
  host: host.optional().or(z.literal("")),
  serial,
  accessCode: z.string().min(1).max(64).optional(),
  connection: z.enum(["lan", "cloud"]),
});
const region = z.enum(["global", "china"]);

export function buildApp(deps: AppDeps) {
  const { config, keys, printers, bambu } = deps;
  const app = Fastify({ loggerInstance: deps.logger });

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ") });
    }
    if (err instanceof NeedsLoginError) return reply.code(401).send({ error: err.message, code: "needs_login" });
    if (err instanceof CloudError) return reply.code(502).send({ error: err.message, code: (err as { code?: string }).code, status: err.status, excerpt: err.excerpt });
    if (err instanceof PrinterNotFound) return reply.code(404).send({ error: err.message });
    if (err instanceof PrinterConfigError) return reply.code(400).send({ error: err.message });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    app.log.error({ err: { message: e.message } }, "unhandled error");
    return reply.code(500).send({ error: "Something went wrong on the server" });
  });

  // Guards: lock state and CSRF header.
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0] ?? "";
    if (!url.startsWith("/api/")) return;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-filamentry"] !== "1") {
      return reply.code(403).send({ error: "Missing X-Filamentry header" });
    }
    const open = url === "/api/health" || url.startsWith("/api/setup/");
    if (!open && keys.state === "locked") {
      return reply.code(423).send({ error: "Secrets are locked. Enter the recovery words to unlock.", code: "locked" });
    }
  });

  app.get("/api/health", async () => ({ status: "ok", version: config.version, state: keys.state }));

  // ---- setup ----
  app.get("/api/setup/state", async () => ({ state: keys.state, recoveryPending: keys.state === "locked" ? false : keys.recoveryPending }));
  app.get("/api/setup/recovery", async (_req, reply) => {
    const words = keys.recoveryWords();
    if (!words) return reply.code(404).send({ error: "The recovery words were already confirmed and are not shown again." });
    reply.header("Cache-Control", "no-store");
    return { words };
  });
  app.post("/api/setup/recovery/ack", async () => {
    if (keys.state === "locked") throw new PrinterConfigError("Unlock first");
    keys.acknowledgeRecovery();
    return { state: keys.state };
  });
  app.post("/api/setup/unlock", async (req, reply) => {
    const { words } = z.object({ words: z.string().min(10).max(400) }).parse(req.body);
    if (!keys.unlock(words)) return reply.code(400).send({ error: "These words do not unlock this installation." });
    return { state: keys.state };
  });

  // ---- about ----
  app.get("/api/about", async () => ({
    version: config.version,
    dataDir: config.dataDir,
    keyDir: config.keyDir,
    database: { scheme: deps.db.scheme, file: deps.db.file },
    repository: "https://github.com/DaveRutten/Filamentry-",
    license: "AGPL-3.0",
  }));

  // ---- printers ----
  app.get("/api/printers", async () => ({ printers: printers.list().map((p) => ({ ...p, snapshot: printers.snapshot(p.id) })) }));
  app.post("/api/printers", async (req, reply) => {
    const b = printerBody.parse(req.body);
    return reply.code(201).send(printers.create(b));
  });
  app.patch<{ Params: { id: string } }>("/api/printers/:id", async (req) => {
    const b = printerBody.partial().parse(req.body);
    return printers.update(req.params.id, b);
  });
  app.delete<{ Params: { id: string } }>("/api/printers/:id", async (req, reply) => {
    printers.remove(req.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>("/api/printers/:id/connect", async (req) => printers.connect(req.params.id));
  app.post<{ Params: { id: string } }>("/api/printers/:id/disconnect", async (req) => printers.disconnect(req.params.id));
  app.get<{ Params: { id: string } }>("/api/printers/:id/state", async (req) => printers.snapshot(req.params.id));
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>("/api/printers/:id/messages", async (req) => {
    const limit = z.coerce.number().int().min(1).max(200).catch(50).parse(req.query.limit);
    return { messages: printers.messages(req.params.id, limit) };
  });
  app.post<{ Params: { id: string } }>("/api/printers/:id/ftps-test", async (req) => {
    const c = printers.ftpsCredentials(req.params.id);
    return ftpsTest(c.host, c.code);
  });

  // ---- events (SSE) ----
  app.get("/api/events", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const send = (snap: PrinterSnapshot) => res.write(`event: printer\ndata: ${JSON.stringify(snap)}\n\n`);
    res.write("retry: 3000\n\n");
    if (keys.state !== "locked") for (const p of printers.list()) send(printers.snapshot(p.id));
    const onChange = (snap: PrinterSnapshot) => send(snap);
    printers.on("change", onChange);
    const beat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
    req.raw.on("close", () => {
      clearInterval(beat);
      printers.off("change", onChange);
    });
  });

  // ---- bambu cloud ----
  app.get("/api/bambu/account", async () => bambu.account());
  app.post("/api/bambu/login", async (req) => {
    const b = z.object({ region, email: z.string().trim().min(3).max(254), password: z.string().min(1).max(256) }).parse(req.body);
    return { result: await bambu.login(b.region, b.email, b.password), account: bambu.account() };
  });
  app.post("/api/bambu/code/send", async (req) => {
    const b = z.object({ region: region.optional(), email: z.string().trim().min(3).max(254).optional() }).parse(req.body ?? {});
    await bambu.sendCode(b.email, b.region);
    return { sent: true, account: bambu.account() };
  });
  app.post("/api/bambu/login/code", async (req) => {
    const b = z.object({ code: z.string().trim().min(4).max(12) }).parse(req.body);
    return { result: await bambu.loginWithCode(b.code), account: bambu.account() };
  });
  app.post("/api/bambu/login/tfa", async (req) => {
    const b = z.object({ code: z.string().trim().min(4).max(12) }).parse(req.body);
    return { result: await bambu.loginTfa(b.code), account: bambu.account() };
  });
  app.post("/api/bambu/login/token", async (req) => {
    const b = z.object({ region, token: z.string().trim().min(20).max(8192) }).parse(req.body);
    return { result: await bambu.loginWithToken(b.region, b.token), account: bambu.account() };
  });
  app.post("/api/bambu/logout", async () => {
    bambu.logout();
    return bambu.account();
  });
  app.get("/api/bambu/devices", async () => bambu.devices());
  app.get<{ Querystring: { deviceId?: string } }>("/api/bambu/tasks", async (req) => bambu.tasks(req.query.deviceId || undefined));
  app.post<{ Params: { devId: string } }>("/api/bambu/devices/:devId/use", async (req, reply) => {
    const b = z.object({ host: host.optional() }).parse(req.body ?? {});
    return reply.code(201).send(await bambu.useDevice(req.params.devId, b.host));
  });

  app.all("/api/*", async (_req, reply: FastifyReply) => reply.code(404).send({ error: "Not found" }));

  // ---- web app ----
  const webDir = config.webDir ?? path.resolve(import.meta.dirname, "..", "..", "..", "web", "dist");
  if (fs.existsSync(path.join(webDir, "index.html"))) {
    app.register(fastifyStatic, { root: webDir, wildcard: false });
    app.get("/*", (_req, reply) => reply.sendFile("index.html"));
  } else {
    app.log.warn({ webDir }, "Web build not found; only the API is served");
  }

  return app;
}

export function createBambuCloud(logger: Logger): BambuCloud {
  return new BambuCloud(undefined, logger);
}
