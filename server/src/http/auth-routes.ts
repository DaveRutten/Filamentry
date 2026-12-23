import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, FastifyReply, RawServerDefault } from "fastify";
import { z } from "zod";
import { OIDC_COOKIE, SESSION_COOKIE, clearCookie, readCookie, setCookie } from "../auth/cookies.js";
import type { ClientInfo } from "../auth/network.js";
import { AuthError, PASSWORD_MODES, SESSION_DAYS, toPublic, type AuthContext, type AuthService } from "../auth/service.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by the guard when the request carries a valid session. */
    authCtx: AuthContext | null;
    /** Who is calling, after trusted-proxy handling. */
    clientInfo: ClientInfo;
  }
}

const SESSION_MAX_AGE_S = SESSION_DAYS * 24 * 60 * 60;
const FLOW_MAX_AGE_S = 10 * 60;

const username = z.string().min(1).max(64);
const password = z.string().min(1).max(256);

export function sessionCookie(token: string, secure: boolean): string {
  return setCookie(SESSION_COOKIE, token, { secure, maxAgeS: SESSION_MAX_AGE_S });
}

function must(req: { authCtx: AuthContext | null }): AuthContext {
  if (!req.authCtx) throw new AuthError("Sign in required", 401, "unauthenticated");
  return req.authCtx;
}

function appendCookie(reply: FastifyReply, cookie: string): void {
  const prev = reply.getHeader("set-cookie");
  reply.header("set-cookie", prev ? [...(Array.isArray(prev) ? prev : [String(prev)]), cookie] : cookie);
}

export function registerAuthRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, auth: AuthService): void {
  // ---- public ----

  app.get("/api/auth/state", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const c = req.clientInfo;
    const gate = auth.passwordAllowed(c);
    const hasUser = auth.hasUser();
    return {
      hasUser,
      user: req.authCtx ? toPublic(req.authCtx.user) : null,
      adminCreatable: !hasUser && c.local,
      passwordLogin: { mode: auth.effectiveMode(), allowed: gate.allowed, reason: gate.reason },
      oidc: { enabled: auth.oidcEnabled(), label: auth.oidcLabel() },
      secure: c.secure,
    };
  });

  app.post("/api/setup/admin", async (req, reply) => {
    const b = z.object({ username: z.string().min(1).max(64), displayName: z.string().min(1).max(100), password }).parse(req.body);
    const { user, token } = await auth.createAdmin(b, req.clientInfo, String(req.headers["user-agent"] ?? ""));
    reply.header("Set-Cookie", sessionCookie(token, req.clientInfo.secure));
    reply.header("Cache-Control", "no-store");
    return reply.code(201).send({ user: toPublic(user) });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const b = z.object({ username, password }).parse(req.body);
    const { user, token } = await auth.login(b.username, b.password, req.clientInfo, String(req.headers["user-agent"] ?? ""));
    reply.header("Set-Cookie", sessionCookie(token, req.clientInfo.secure));
    reply.header("Cache-Control", "no-store");
    return { user: toPublic(user) };
  });

  app.post("/api/auth/reset-password", async (req, reply) => {
    const b = z.object({ words: z.string().min(1).max(400), password }).parse(req.body);
    const r = await auth.resetPassword(b.words, b.password, req.clientInfo);
    reply.header("Cache-Control", "no-store");
    return { reset: true, username: r.username };
  });

  app.post("/api/auth/oidc/login", async (req, reply) => {
    const { url, flowId } = await auth.beginOidc("login", null, req.clientInfo, req.headers.host);
    reply.header("Set-Cookie", setCookie(OIDC_COOKIE, flowId, { secure: req.clientInfo.secure, maxAgeS: FLOW_MAX_AGE_S }));
    return { url };
  });

  app.get("/api/auth/oidc/callback", async (req, reply) => {
    const q = z.object({ code: z.string().max(2048).optional(), state: z.string().max(256).optional(), error: z.string().max(200).optional() }).parse(req.query);
    const secure = req.clientInfo.secure;
    appendCookie(reply, clearCookie(OIDC_COOKIE, secure));
    try {
      const done = await auth.finishOidc(q, readCookie(req.headers.cookie, OIDC_COOKIE), req.authCtx, req.clientInfo, String(req.headers["user-agent"] ?? ""));
      if (done.token) appendCookie(reply, sessionCookie(done.token, secure));
      return reply.redirect(done.purpose === "link" ? "/#/profile/signin?linked=1" : "/", 302);
    } catch (e) {
      const code = e instanceof AuthError ? e.code : "oidc_failed";
      if (e instanceof AuthError) req.log.warn({ errorCode: code, reason: e.message }, "oidc callback refused");
      else req.log.error({ err: { message: (e as Error).message } }, "oidc callback failed");
      return reply.redirect(`/?auth_error=${encodeURIComponent(code)}`, 302);
    }
  });

  // ---- signed in ----

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.authCtx) auth.signOut(req.authCtx);
    reply.header("Set-Cookie", clearCookie(SESSION_COOKIE, req.clientInfo.secure));
    return reply.code(204).send();
  });

  app.patch("/api/auth/profile", async (req) => {
    const b = z.object({ displayName: z.string().max(100) }).parse(req.body);
    return { user: auth.updateProfile(must(req), b.displayName) };
  });

  app.post("/api/auth/password", async (req) => {
    const b = z.object({ current: password, next: password }).parse(req.body);
    const ended = await auth.changePassword(must(req), b.current, b.next, req.clientInfo);
    return { changed: true, otherSessionsEnded: ended };
  });

  app.get("/api/auth/sessions", async (req) => ({ sessions: auth.listSessions(must(req)) }));
  app.post("/api/auth/sessions/revoke-others", async (req) => ({ ended: auth.revokeOtherSessions(must(req)) }));
  app.delete<{ Params: { id: string } }>("/api/auth/sessions/:id", async (req, reply) => {
    auth.revokeSession(must(req), req.params.id);
    return reply.code(204).send();
  });

  app.get("/api/auth/settings", async (req) => auth.settingsView(must(req), req.clientInfo, req.headers.host));

  app.put("/api/auth/settings", async (req) => {
    const ctx = must(req);
    const b = z
      .object({
        passwordMode: z.enum(PASSWORD_MODES as unknown as [string, ...string[]]).optional(),
        oidc: z.union([z.null(), z.object({ issuer: z.string().max(500), clientId: z.string().max(300), clientSecret: z.string().max(2000).optional(), label: z.string().max(60).optional() })]).optional(),
      })
      .parse(req.body);
    // Provider first: a changed provider can reset the mode, and the mode check looks at the result.
    if (b.oidc !== undefined) auth.setOidc(b.oidc);
    if (b.passwordMode !== undefined) auth.setPasswordMode(b.passwordMode as (typeof PASSWORD_MODES)[number]);
    return auth.settingsView(ctx, req.clientInfo, req.headers.host);
  });

  app.post("/api/auth/oidc/test", async () => ({ ok: true, ...(await auth.testOidc()) }));

  app.post("/api/auth/oidc/link", async (req, reply) => {
    const { url, flowId } = await auth.beginOidc("link", must(req), req.clientInfo, req.headers.host);
    reply.header("Set-Cookie", setCookie(OIDC_COOKIE, flowId, { secure: req.clientInfo.secure, maxAgeS: FLOW_MAX_AGE_S }));
    return { url };
  });

  app.delete("/api/auth/oidc/link", async (req, reply) => {
    auth.unlink(must(req));
    return reply.code(204).send();
  });
}
