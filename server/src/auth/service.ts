import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { Logger } from "pino";
import type * as client from "openid-client";
import type { Config } from "../config.js";
import type { KeyService } from "../crypto/keystate.js";
import type { Repo, SessionRow, UserRow } from "../db/repo.js";
import { clientInfo, parseProxyList, type ClientInfo, type ProxyList } from "./network.js";
import { OidcError, configSummary, discover, finishAuthorization, startAuthorization, type OidcSettings } from "./oidc.js";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { LoginLimiter } from "./ratelimit.js";

export type PasswordMode = "always" | "lan" | "off";
export const PASSWORD_MODES: readonly PasswordMode[] = ["always", "lan", "off"];

export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60_000;
const TOUCH_EVERY_MS = 5 * 60_000;
const FLOW_TTL_MS = 10 * 60_000;
const MAX_FLOWS = 50;
/** Rate-limit bucket for password resets; the space keeps it apart from any real user name. */
const RESET_BUCKET = " recovery";

export class AuthError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(message);
  }
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  oidcLinked: boolean;
}

export interface SessionInfo {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  userAgent: string;
  ip: string;
  method: SessionRow["method"];
  current: boolean;
}

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
}

interface Flow {
  state: string;
  nonce: string;
  verifier: string;
  purpose: "login" | "link";
  userId: string | null;
  redirectUri: string;
  config: client.Configuration;
  settings: OidcSettings;
  expires: number;
}

export interface OidcSettingsInput {
  issuer: string;
  clientId: string;
  /** Left out or empty keeps the stored secret. */
  clientSecret?: string;
  label?: string;
}

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");
const normalizeName = (name: string): string => name.trim().toLowerCase();
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function toPublic(u: UserRow): PublicUser {
  return { id: u.id, username: u.username, displayName: u.displayName, oidcLinked: !!u.oidcSub };
}

export class AuthService {
  readonly proxies: ProxyList;
  private readonly limiter: LoginLimiter;
  private readonly flows = new Map<string, Flow>();

  constructor(
    private readonly repo: Repo,
    private readonly keys: KeyService,
    private readonly config: Config,
    private readonly logger: Logger,
    private readonly clock: () => number = Date.now,
  ) {
    this.proxies = parseProxyList(config.trustedProxies);
    this.limiter = new LoginLimiter(clock);
  }

  // ---- who is calling ----

  client(peer: string | undefined, headers: IncomingHttpHeaders): ClientInfo {
    return clientInfo(peer, headers, this.proxies);
  }

  hasUser(): boolean {
    return this.repo.countUsers() > 0;
  }

  // ---- password login mode ----

  /** The stored mode, or "always" when FILAMENTRY_PASSWORD_LOGIN=true forces it on. */
  effectiveMode(): PasswordMode {
    return this.config.passwordLoginForced ? "always" : this.repo.getAuthSettings().passwordMode;
  }

  passwordAllowed(c: ClientInfo): { allowed: boolean; reason: "off" | "lan" | null } {
    const mode = this.effectiveMode();
    if (mode === "off") return { allowed: false, reason: "off" };
    if (mode === "lan" && !c.local) return { allowed: false, reason: "lan" };
    return { allowed: true, reason: null };
  }

  // ---- first user ----

  /**
   * Creates the admin while no user exists. Only from the owner's own network: before this step
   * nobody is signed in, so whoever gets here first would own the installation.
   */
  async createAdmin(input: { username: string; displayName: string; password: string }, c: ClientInfo, userAgent: string): Promise<{ user: UserRow; token: string }> {
    if (this.hasUser()) throw new AuthError("An admin user already exists", 409, "admin_exists");
    if (!c.local) throw new AuthError("The admin user can only be created from your own network", 403, "setup_lan_only");
    if (this.keys.recoveryPending) throw new AuthError("Confirm the recovery words first", 409, "recovery_pending");
    const username = normalizeName(input.username);
    if (!USERNAME_RE.test(username)) throw new AuthError("User name: 3 to 32 letters, digits, dots, dashes or underscores", 400, "username_invalid");
    const displayName = input.displayName.trim();
    if (!displayName || displayName.length > 60) throw new AuthError("Name: 1 to 60 characters", 400, "name_invalid");
    const problem = passwordProblem(input.password, username);
    if (problem) throw new AuthError(problem, 400, "password_weak");
    const now = this.clock();
    const user: UserRow = { id: randomUUID(), username, displayName, passwordHash: await hashPassword(input.password), oidcIssuer: null, oidcSub: null, oidcLinkedAt: null, createdAt: now, updatedAt: now };
    if (!this.repo.insertFirstUser(user)) throw new AuthError("An admin user already exists", 409, "admin_exists");
    this.logger.info({ ip: c.ip }, "admin user created");
    return { user, token: this.createSession(user.id, c.ip, userAgent, "setup") };
  }

  // ---- sessions ----

  private createSession(userId: string, ip: string, userAgent: string, method: SessionRow["method"]): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.clock();
    this.repo.insertSession({ id: randomUUID(), userId, tokenHash: hashToken(token), createdAt: now, lastSeenAt: now, expiresAt: now + SESSION_MS, userAgent: userAgent.slice(0, 300), ip: ip.slice(0, 64), method });
    return token;
  }

  /** Looks up a session by its cookie token and slides the expiry. `refreshed` tells the caller to renew the cookie. */
  authenticate(token: string | undefined): (AuthContext & { refreshed: boolean }) | null {
    if (!token || token.length < 20 || token.length > 100) return null;
    const session = this.repo.getSessionByHash(hashToken(token));
    if (!session) return null;
    const now = this.clock();
    if (session.expiresAt <= now) {
      this.repo.deleteSession(session.userId, session.id);
      return null;
    }
    const user = this.repo.getUser(session.userId);
    if (!user) return null;
    let refreshed = false;
    let current = session;
    if (now - session.lastSeenAt > TOUCH_EVERY_MS) {
      current = { ...session, lastSeenAt: now, expiresAt: now + SESSION_MS };
      this.repo.touchSession(session.id, current.lastSeenAt, current.expiresAt);
      refreshed = true;
    }
    return { user, session: current, refreshed };
  }

  /** Used by long-lived connections (the event stream) to notice sign-out, revocation and expiry. */
  sessionValid(id: string): boolean {
    const row = this.repo.getSession(id);
    return !!row && row.expiresAt > this.clock();
  }

  signOut(ctx: AuthContext): void {
    this.repo.deleteSession(ctx.user.id, ctx.session.id);
  }

  listSessions(ctx: AuthContext): SessionInfo[] {
    return this.repo.listSessions(ctx.user.id).map((s) => ({ id: s.id, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt, userAgent: s.userAgent, ip: s.ip, method: s.method, current: s.id === ctx.session.id }));
  }

  revokeSession(ctx: AuthContext, id: string): void {
    if (!this.repo.deleteSession(ctx.user.id, id)) throw new AuthError("Session not found", 404, "not_found");
  }

  revokeOtherSessions(ctx: AuthContext): number {
    return this.repo.deleteOtherSessions(ctx.user.id, ctx.session.id);
  }

  sweep(): void {
    const now = this.clock();
    this.repo.deleteExpiredSessions(now);
    for (const [k, f] of this.flows) if (f.expires <= now) this.flows.delete(k);
  }

  // ---- password login ----

  async login(username: string, password: string, c: ClientInfo, userAgent: string): Promise<{ user: UserRow; token: string }> {
    const gate = this.passwordAllowed(c);
    if (!gate.allowed) {
      throw gate.reason === "off"
        ? new AuthError("Password sign-in is turned off for this installation", 403, "password_login_off")
        : new AuthError("Password sign-in is only possible from your own network", 403, "password_login_lan_only");
    }
    const name = normalizeName(username).slice(0, 64);
    const limit = this.limiter.check(c.ip, name);
    if (!limit.ok) throw new AuthError("Too many attempts. Wait a moment and try again.", 429, "rate_limited", limit.retryAfter);
    const user = this.repo.getUserByName(name);
    // One hash computation either way, so timing does not tell whether the user exists.
    const ok = await verifyPassword(password, user?.passwordHash ?? dummyHash());
    if (!user || !ok) {
      this.limiter.failure(c.ip, name);
      this.logger.warn({ ip: c.ip }, "failed sign-in");
      throw new AuthError("Wrong user name or password", 401, "bad_credentials");
    }
    this.limiter.success(name);
    return { user, token: this.createSession(user.id, c.ip, userAgent, "password") };
  }

  async changePassword(ctx: AuthContext, current: string, next: string, c: ClientInfo): Promise<number> {
    const limit = this.limiter.check(c.ip, ctx.user.username);
    if (!limit.ok) throw new AuthError("Too many attempts. Wait a moment and try again.", 429, "rate_limited", limit.retryAfter);
    if (!(await verifyPassword(current, ctx.user.passwordHash))) {
      this.limiter.failure(c.ip, ctx.user.username);
      throw new AuthError("The current password is not right", 400, "bad_credentials");
    }
    this.limiter.success(ctx.user.username);
    const problem = passwordProblem(next, ctx.user.username);
    if (problem) throw new AuthError(problem, 400, "password_weak");
    this.repo.updateUser(ctx.user.id, { passwordHash: await hashPassword(next), updatedAt: this.clock() });
    return this.repo.deleteOtherSessions(ctx.user.id, ctx.session.id);
  }

  /**
   * Forgotten password: the 12 recovery words prove ownership (they unlock every stored secret anyway).
   * Sets a new password, ends every session and returns the user name, which may be forgotten too.
   * Rate limited like a sign-in; the words are checked with the slow key derivation.
   */
  async resetPassword(words: string, next: string, c: ClientInfo): Promise<{ username: string; sessionsEnded: number }> {
    const limit = this.limiter.check(c.ip, RESET_BUCKET);
    if (!limit.ok) throw new AuthError("Too many attempts. Wait a moment and try again.", 429, "rate_limited", limit.retryAfter);
    const user = this.repo.firstUser();
    if (!user) throw new AuthError("There is no account yet. Create one first.", 409, "no_user");
    if (!this.keys.wordsMatch(words)) {
      this.limiter.failure(c.ip, RESET_BUCKET);
      this.logger.warn({ ip: c.ip }, "password reset with wrong recovery words");
      throw new AuthError("These are not the recovery words of this installation", 400, "recovery_wrong");
    }
    this.limiter.success(RESET_BUCKET);
    const problem = passwordProblem(next, user.username);
    if (problem) throw new AuthError(problem, 400, "password_weak");
    this.repo.updateUser(user.id, { passwordHash: await hashPassword(next), updatedAt: this.clock() });
    const sessionsEnded = this.repo.deleteSessionsOfUser(user.id);
    this.logger.warn({ ip: c.ip, sessionsEnded }, "password reset with the recovery words");
    return { username: user.username, sessionsEnded };
  }

  updateProfile(ctx: AuthContext, displayName: string): PublicUser {
    const name = displayName.trim();
    if (!name || name.length > 60) throw new AuthError("Name: 1 to 60 characters", 400, "name_invalid");
    this.repo.updateUser(ctx.user.id, { displayName: name, updatedAt: this.clock() });
    return toPublic(this.repo.getUser(ctx.user.id)!);
  }

  // ---- settings ----

  private storedSecret(): string | null {
    const s = this.repo.getAuthSettings();
    if (!s.oidcClientSecret || !this.keys.isUnlocked) return null;
    try {
      return this.keys.decrypt("auth_settings", "oidc_client_secret", 1, s.oidcClientSecret);
    } catch {
      return null;
    }
  }

  private oidcSettings(): OidcSettings | null {
    const s = this.repo.getAuthSettings();
    const secret = this.storedSecret();
    if (!s.oidcIssuer || !s.oidcClientId || !secret) return null;
    return { issuer: s.oidcIssuer, clientId: s.oidcClientId, clientSecret: secret };
  }

  /** OpenID Connect is offered on the sign-in page when it is set up and its secret can be read. */
  oidcEnabled(): boolean {
    return this.oidcSettings() !== null;
  }

  oidcLabel(): string {
    return this.repo.getAuthSettings().oidcLabel;
  }

  redirectUri(c: ClientInfo, host: string | undefined): string {
    const base = this.config.publicUrl ?? `${c.secure ? "https" : "http"}://${host ?? "localhost"}`;
    return `${base}/api/auth/oidc/callback`;
  }

  settingsView(ctx: AuthContext, c: ClientInfo, host: string | undefined) {
    const s = this.repo.getAuthSettings();
    const secret = this.storedSecret();
    const user = this.repo.getUser(ctx.user.id)!;
    return {
      passwordMode: s.passwordMode,
      passwordForcedByEnv: this.config.passwordLoginForced,
      oidc: {
        configured: !!(s.oidcIssuer && s.oidcClientId && s.oidcClientSecret),
        usable: this.oidcEnabled(),
        issuer: s.oidcIssuer,
        clientId: s.oidcClientId,
        clientSecretHint: s.oidcClientSecret ? (secret ? `••${secret.slice(-2)}` : "••") : null,
        label: s.oidcLabel,
        linked: !!user.oidcSub,
        linkedAt: user.oidcLinkedAt,
        verifiedAt: s.oidcVerifiedAt,
      },
      redirectUri: this.redirectUri(c, host),
      secure: c.secure,
      local: c.local,
      trustedProxies: this.proxies.size,
    };
  }

  setPasswordMode(mode: PasswordMode): void {
    if (mode === "off") {
      const s = this.repo.getAuthSettings();
      const user = this.repo.firstUser();
      if (!this.oidcEnabled() || !s.oidcVerifiedAt || !user?.oidcSub) {
        throw new AuthError("Turn password sign-in off only after you have signed in with your identity provider once. Link it first.", 409, "oidc_not_verified");
      }
    }
    this.repo.updateAuthSettings({ passwordMode: mode });
  }

  /** Saves the provider. A change clears the test result and, for another issuer or client, the link. */
  setOidc(input: OidcSettingsInput | null): void {
    const before = this.repo.getAuthSettings();
    if (input === null) {
      this.repo.updateAuthSettings({ oidcIssuer: "", oidcClientId: "", oidcClientSecret: "", oidcVerifiedAt: null, ...(before.passwordMode === "off" ? { passwordMode: "always" as const } : {}) });
      this.unlinkAll();
      return;
    }
    const issuer = input.issuer.trim();
    const clientId = input.clientId.trim();
    const label = (input.label ?? before.oidcLabel).trim() || "Pocket ID";
    if (!issuer || !clientId) throw new AuthError("Issuer URL and client ID are required", 400, "oidc_incomplete");
    try {
      const u = new URL(issuer);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
    } catch {
      throw new AuthError("The issuer URL is not a valid address", 400, "oidc_issuer_invalid");
    }
    if (!this.keys.isUnlocked) throw new AuthError("Secrets are locked", 423, "locked");
    const newSecret = input.clientSecret?.trim();
    if (!newSecret && !before.oidcClientSecret) throw new AuthError("A client secret is required", 400, "oidc_incomplete");
    const sameApp = before.oidcIssuer === issuer && before.oidcClientId === clientId;
    const patch: Parameters<Repo["updateAuthSettings"]>[0] = { oidcIssuer: issuer, oidcClientId: clientId, oidcLabel: label.slice(0, 40) };
    if (newSecret) patch.oidcClientSecret = this.keys.encrypt("auth_settings", "oidc_client_secret", 1, newSecret);
    if (!sameApp || newSecret) {
      patch.oidcVerifiedAt = null;
      if (before.passwordMode === "off") patch.passwordMode = "always";
    }
    this.repo.updateAuthSettings(patch);
    if (!sameApp) this.unlinkAll();
  }

  private unlinkAll(): void {
    const u = this.repo.firstUser();
    if (u?.oidcSub) this.repo.updateUser(u.id, { oidcIssuer: null, oidcSub: null, oidcLinkedAt: null });
  }

  unlink(ctx: AuthContext): void {
    if (this.effectiveMode() === "off") throw new AuthError("Password sign-in is off. Turn it on before you unlink your identity provider.", 409, "password_login_off");
    this.repo.updateUser(ctx.user.id, { oidcIssuer: null, oidcSub: null, oidcLinkedAt: null, updatedAt: this.clock() });
  }

  /** Reads the provider's discovery document with the stored settings. */
  async testOidc(): Promise<ReturnType<typeof configSummary>> {
    if (!this.keys.isUnlocked) throw new AuthError("Secrets are locked", 423, "locked");
    const s = this.oidcSettings();
    if (!s) throw new AuthError("Save the issuer URL, client ID and client secret first", 409, "oidc_incomplete");
    return configSummary(await this.mapOidc(() => discover(s)));
  }

  // ---- OpenID Connect flow ----

  private async mapOidc<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OidcError) throw new AuthError(e.message, 502, e.code);
      throw e;
    }
  }

  /** Starts a sign-in (purpose "login") or a link (purpose "link", needs a session). Returns the provider URL and the flow id for the cookie. */
  async beginOidc(purpose: "login" | "link", ctx: AuthContext | null, c: ClientInfo, host: string | undefined): Promise<{ url: string; flowId: string }> {
    if (!this.keys.isUnlocked) throw new AuthError("Secrets are locked", 423, "locked");
    const settings = this.oidcSettings();
    if (!settings) throw new AuthError("Sign-in with an identity provider is not set up", 409, "oidc_not_configured");
    if (purpose === "link" && !ctx) throw new AuthError("Sign in first", 401, "unauthenticated");
    const config = await this.mapOidc(() => discover(settings));
    const redirectUri = this.redirectUri(c, host);
    const start = await this.mapOidc(() => startAuthorization(config, redirectUri));
    const now = this.clock();
    for (const [k, f] of this.flows) if (f.expires <= now) this.flows.delete(k);
    if (this.flows.size >= MAX_FLOWS) {
      const oldest = this.flows.keys().next().value;
      if (oldest !== undefined) this.flows.delete(oldest);
    }
    this.flows.set(start.state, { state: start.state, nonce: start.nonce, verifier: start.verifier, purpose, userId: ctx?.user.id ?? null, redirectUri, config, settings, expires: now + FLOW_TTL_MS });
    return { url: start.url, flowId: start.state };
  }

  /**
   * Finishes the flow. `cookieFlow` is the flow id from the browser's cookie: it has to be the
   * state the provider sent back, so a callback cannot be injected into another browser.
   */
  async finishOidc(
    query: { code?: string; state?: string; error?: string },
    cookieFlow: string | undefined,
    ctx: AuthContext | null,
    c: ClientInfo,
    userAgent: string,
  ): Promise<{ purpose: "login" | "link"; token: string | null }> {
    const state = query.state ?? "";
    const flow = state ? this.flows.get(state) : undefined;
    if (state) this.flows.delete(state); // single use, whatever happens next
    if (!flow || !cookieFlow || cookieFlow !== state || flow.expires <= this.clock()) throw new AuthError("The sign-in request is unknown or expired. Start again.", 400, "oidc_state");
    if (query.error) throw new AuthError("The identity provider refused the sign-in", 400, "oidc_denied");
    if (!query.code) throw new AuthError("The identity provider did not send a code", 400, "oidc_failed");
    const url = new URL(flow.redirectUri);
    url.searchParams.set("code", query.code);
    url.searchParams.set("state", state);
    const identity = await this.mapOidc(() => finishAuthorization(flow.config, url, { state: flow.state, nonce: flow.nonce, verifier: flow.verifier }, flow.settings.clientSecret));
    if (flow.purpose === "link") {
      if (!ctx || ctx.user.id !== flow.userId) throw new AuthError("Sign in first, then link your identity provider", 401, "unauthenticated");
      this.repo.updateUser(ctx.user.id, { oidcIssuer: identity.issuer, oidcSub: identity.sub, oidcLinkedAt: this.clock(), updatedAt: this.clock() });
      this.repo.updateAuthSettings({ oidcVerifiedAt: this.clock() });
      return { purpose: "link", token: null };
    }
    const user = this.repo.firstUser();
    if (!user || user.oidcSub !== identity.sub || user.oidcIssuer !== identity.issuer) {
      this.logger.warn({ ip: c.ip }, "sign-in with an identity that is not linked");
      throw new AuthError("This account is not linked to Filamentry. Sign in with your password and link it in your profile.", 403, "oidc_not_linked");
    }
    this.repo.updateAuthSettings({ oidcVerifiedAt: this.clock() });
    return { purpose: "login", token: this.createSession(user.id, c.ip, userAgent, "oidc") };
  }
}
