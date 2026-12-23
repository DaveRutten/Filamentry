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
import { hostAllowed, hostName, printerHostProblem } from "./hosts.js";
import { PrinterConfigError, PrinterNotFound, PrinterService } from "../printers/service.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import { InventoryConflict, InventoryInvalid, InventoryNotFound } from "../inventory/errors.js";
import { InventoryService } from "../inventory/service.js";
import { registerInventoryRoutes } from "./inventory-routes.js";
import { registerUsageRoutes } from "./usage-routes.js";
import { registerOverviewRoutes } from "./overview-routes.js";
import { OverviewService } from "../overview/service.js";
import { UsageService } from "../usage/index.js";
import { registerSettingsRoutes } from "./settings-routes.js";
import { registerUserRoutes } from "./user-routes.js";
import { NotificationService } from "../notifications/service.js";
import { PrefsService } from "../prefs/service.js";
import { SearchService } from "../search/service.js";
import { registerImportRoutes } from "./import-routes.js";
import { CatalogError, CatalogService } from "../catalog/service.js";
import { ImportService } from "../imports/service.js";
import { ImportSourceError } from "../imports/spoolman.js";
import { registerAuthRoutes, sessionCookie } from "./auth-routes.js";
import { AuthError, AuthService } from "../auth/service.js";
import { SESSION_COOKIE, readCookie } from "../auth/cookies.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  keys: KeyService;
  repo: Repo;
  db: Pick<DbHandle, "scheme" | "file">;
  printers: PrinterService;
  bambu: BambuService;
  /** Optional so existing callers keep working; built from repo and printers when absent. */
  inventory?: InventoryService;
  /** Optional: built from the same parts when absent. Not subscribed to printer messages unless `start()` was called. */
  usage?: UsageService;
  /** Optional: built from the data folder when absent. */
  catalog?: CatalogService;
  imports?: ImportService;
  /** Optional so existing callers keep working; built from the repo and keys when absent. */
  auth?: AuthService;
  /** Optional: built from the repo when absent. Pass the one the services use so they share it. */
  notifications?: NotificationService;
  prefs?: PrefsService;
  /** Optional: built from the repo when absent. Tests pass one with a fixed clock. */
  overview?: OverviewService;
}

const serial = z.string().trim().regex(/^[A-Za-z0-9]{6,32}$/, "Serial number: letters and digits only");
const host = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .superRefine((v, ctx) => {
    const problem = printerHostProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
const MAX_EVENT_STREAMS = 16;
const UNLOCK_GAP_MS = 2_000;
const printerBody = z.object({
  name: z.string().trim().min(1).max(80),
  host: host.optional().or(z.literal("")),
  serial,
  accessCode: z.string().min(1).max(64).optional(),
  connection: z.enum(["lan", "cloud"]),
});
const region = z.enum(["global", "china"]);

/**
 * Endpoints that work without a session. While no user exists the whole setup flow is open,
 * because nobody can sign in yet; afterwards only the sign-in endpoints and the two state reads are.
 */
function isPublic(method: string, url: string, hasUser: boolean): boolean {
  if (method === "GET" && (url === "/api/health" || url === "/api/setup/state" || url === "/api/auth/state" || url === "/api/auth/oidc/callback")) return true;
  if (method === "POST" && (url === "/api/auth/login" || url === "/api/auth/reset-password" || url === "/api/auth/oidc/login" || url === "/api/setup/admin")) return true;
  return !hasUser && url.startsWith("/api/setup/");
}

export function buildApp(deps: AppDeps) {
  const { config, keys, printers, bambu } = deps;
  const app = Fastify({ loggerInstance: deps.logger });
  const auth = deps.auth ?? new AuthService(deps.repo, keys, config, deps.logger);
  const prefs = deps.prefs ?? new PrefsService(deps.repo);
  const notifications = deps.notifications ?? new NotificationService(deps.repo, prefs);
  app.addHook("onClose", async () => {
    if (!deps.notifications) notifications.close();
  });
  app.decorateRequest("authCtx", null);
  app.decorateRequest("clientInfo", null as never);
  auth.sweep();
  const sweeper = setInterval(() => auth.sweep(), 60 * 60_000);
  sweeper.unref();
  app.addHook("onClose", async () => clearInterval(sweeper));
  if (!auth.hasUser()) deps.logger.warn("No admin user yet: the first visitor on the local network can create it");

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof AuthError) {
      if (err.retryAfter) reply.header("Retry-After", String(err.retryAfter));
      return reply.code(err.status).send({ error: err.message, code: err.code, retryAfter: err.retryAfter });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ") });
    }
    if (err instanceof NeedsLoginError) return reply.code(401).send({ error: err.message, code: "needs_login" });
    if (err instanceof CloudError) return reply.code(502).send({ error: err.message, code: (err as { code?: string }).code, status: err.status, excerpt: err.excerpt });
    if (err instanceof PrinterNotFound) return reply.code(404).send({ error: err.message });
    if (err instanceof PrinterConfigError) return reply.code(400).send({ error: err.message });
    if (err instanceof InventoryNotFound) return reply.code(404).send({ error: err.message });
    if (err instanceof InventoryConflict) return reply.code(409).send({ error: err.message, code: err.code });
    if (err instanceof InventoryInvalid) return reply.code(400).send({ error: err.message });
    if (err instanceof ImportSourceError || err instanceof CatalogError) return reply.code(502).send({ error: err.message });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    app.log.error({ err: { message: e.message } }, "unhandled error");
    return reply.code(500).send({ error: "Something went wrong on the server" });
  });

  let streams = 0;
  const open = new Set<import("node:http").ServerResponse>();
  app.addHook("onClose", async () => {
    for (const r of open) r.end();
  });
  let lastFailedUnlock = 0;

  // Guards: host (DNS rebinding), origin, CSRF header, lock state.
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0] ?? "";
    if (!url.startsWith("/api/")) return;
    if (!hostAllowed(req.headers.host, config.allowedHosts)) {
      return reply.code(421).send({ error: "This host name is not allowed. Add it to ALLOWED_HOSTS.", code: "host_not_allowed" });
    }
    const origin = req.headers.origin;
    if (origin && origin !== "null") {
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = "";
      }
      if (hostName(originHost) !== hostName(req.headers.host ?? "")) return reply.code(403).send({ error: "Cross-origin request refused" });
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-filamentry"] !== "1") {
      return reply.code(403).send({ error: "Missing X-Filamentry header" });
    }
    req.clientInfo = auth.client(req.socket.remoteAddress, req.headers);
    const ctx = auth.authenticate(readCookie(req.headers.cookie, SESSION_COOKIE));
    req.authCtx = ctx;
    if (ctx?.refreshed) reply.header("Set-Cookie", sessionCookie(readCookie(req.headers.cookie, SESSION_COOKIE)!, req.clientInfo.secure));
    if (!ctx && !isPublic(req.method, url, auth.hasUser())) {
      return reply.code(401).send({ error: "Sign in required", code: "unauthenticated" });
    }
    const open = url === "/api/health" || url.startsWith("/api/setup/") || url.startsWith("/api/auth/");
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
    if (keys.state !== "locked") return reply.code(409).send({ error: "This installation is not locked." });
    if (Date.now() - lastFailedUnlock < UNLOCK_GAP_MS) return reply.code(429).send({ error: "Wait a moment before trying again." });
    const { words } = z.object({ words: z.string().min(10).max(400) }).parse(req.body);
    if (!keys.unlock(words)) {
      lastFailedUnlock = Date.now();
      return reply.code(400).send({ error: "These words do not unlock this installation." });
    }
    printers.autoConnectAll();
    return { state: keys.state };
  });

  app.post("/api/setup/reset-secrets", async (req, reply) => {
    if (keys.state !== "locked") return reply.code(409).send({ error: "Only a locked installation can be reset." });
    z.object({ confirm: z.literal("RESET") }).parse(req.body);
    keys.resetSecrets();
    printers.autoConnectAll();
    app.log.warn("stored secrets were reset: new key, access codes and Bambu account removed");
    return { state: keys.state };
  });

  // ---- about ----
  app.get("/api/about", async () => ({
    version: config.version,
    dataDir: config.dataDir,
    keyDir: config.keyDir,
    database: { scheme: deps.db.scheme, file: deps.db.file },
    repository: "https://github.com/DaveRutten/Filamentry",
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
    if (streams >= MAX_EVENT_STREAMS) return reply.code(503).send({ error: "Too many open event streams" });
    streams++;
    reply.hijack();
    const res = reply.raw;
    open.add(res);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const send = (snap: PrinterSnapshot) => res.write(`event: printer\ndata: ${JSON.stringify(snap)}\n\n`);
    res.write("retry: 3000\n\n");
    if (keys.state !== "locked") for (const p of printers.list()) send(printers.snapshot(p.id));
    const onChange = (snap: PrinterSnapshot) => send(snap);
    printers.on("change", onChange);
    const sendUnread = (unread: number) => res.write(`event: notifications\ndata: ${JSON.stringify({ unread })}\n\n`);
    if (req.authCtx) {
      sendUnread(notifications.unreadCount());
      notifications.on("change", sendUnread);
    }
    const sid = req.authCtx?.session.id;
    const beat = setInterval(() => {
      if (sid && !auth.sessionValid(sid)) return res.end(); // signed out, revoked or expired
      res.write(": keep-alive\n\n");
    }, 25_000);
    req.raw.on("close", () => {
      streams--;
      open.delete(res);
      clearInterval(beat);
      printers.off("change", onChange);
      notifications.off("change", sendUnread);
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

  registerAuthRoutes(app, auth);
  const inventory = deps.inventory ?? new InventoryService(deps.repo, printers);
  const catalog = deps.catalog ?? new CatalogService(config.dataDir);
  registerInventoryRoutes(app, inventory, prefs);
  registerUserRoutes(app, prefs, notifications, new SearchService(deps.repo, inventory));
  registerUsageRoutes(app, deps.usage ?? new UsageService(deps.repo, printers, inventory, bambu, { logger: deps.logger, notifier: notifications }));
  registerOverviewRoutes(app, deps.overview ?? new OverviewService(deps.repo));
  registerSettingsRoutes(app, deps.repo);
  registerImportRoutes(app, catalog, deps.imports ?? new ImportService(deps.repo, inventory, catalog, undefined, undefined, notifications));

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
