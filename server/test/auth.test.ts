import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { clientInfo, isPrivateIp, normalizeIp, parseProxyList } from "../src/auth/network.js";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "../src/auth/password.js";
import { LoginLimiter } from "../src/auth/ratelimit.js";
import { H, PASSWORD, bootAuth, createAdmin, startMockOidc, type Client, type MockOidc } from "./auth-helpers.js";

describe("passwords", () => {
  it("hashes with scrypt, stores the parameters, and verifies in constant time", async () => {
    const h = await hashPassword(PASSWORD);
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword(PASSWORD, h)).toBe(true);
    expect(await verifyPassword(PASSWORD + "x", h)).toBe(false);
    expect(await verifyPassword("", h)).toBe(false);
    expect(await hashPassword(PASSWORD)).not.toBe(h); // fresh salt
  });

  it("never matches a malformed or hostile stored hash", async () => {
    for (const bad of ["", "plain", "scrypt$1$2$3$a$b", "scrypt$99999999$8$1$AAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "bcrypt$x$y$z$a$b"]) {
      expect(await verifyPassword("anything", bad)).toBe(false);
    }
    expect(await verifyPassword("anything", dummyHash())).toBe(false);
  });

  it("enforces a minimum length and rejects trivial passwords", () => {
    expect(passwordProblem("short")).toMatch(/at least 10/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repeated/);
    expect(passwordProblem("dave-the-admin", "dave-the-admin")).toMatch(/same as the user name/);
    expect(passwordProblem(PASSWORD, "dave")).toBeNull();
  });
});

describe("rate limiter", () => {
  it("backs off per user name and per address, and a success clears only the user", () => {
    let now = 1_000_000;
    const l = new LoginLimiter(() => now);
    for (let i = 0; i < 5; i++) {
      expect(l.check("1.1.1.1", "dave").ok).toBe(true);
      l.failure("1.1.1.1", "dave");
    }
    const blocked = l.check("1.1.1.1", "dave");
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfter).toBe(1);
    // the same user name from another address is blocked too (per user)
    expect(l.check("2.2.2.2", "dave").ok).toBe(false);
    // another user from the same address is fine until the address limit
    expect(l.check("1.1.1.1", "other").ok).toBe(true);
    now += 1_100;
    expect(l.check("1.1.1.1", "dave").ok).toBe(true);
    l.failure("1.1.1.1", "dave");
    expect(l.check("1.1.1.1", "dave").retryAfter).toBe(2); // doubled
    l.success("dave");
    expect(l.check("3.3.3.3", "dave").ok).toBe(true);
  });

  it("limits an address that tries many names", () => {
    const l = new LoginLimiter(() => 5_000);
    for (let i = 0; i < 9; i++) l.failure("9.9.9.9", `name${i}`);
    expect(l.check("9.9.9.9", "fresh").ok).toBe(true); // up to 9 failures from one address
    l.failure("9.9.9.9", "name11");
    expect(l.check("9.9.9.9", "fresh").ok).toBe(false);
  });
});

describe("client address and proxies", () => {
  const trusted = parseProxyList(["10.0.0.2", "172.20.0.0/16"]);
  const none = parseProxyList([]);

  it("knows private ranges, including mapped IPv6", () => {
    for (const ip of ["10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.5.5", "127.0.0.1", "::1", "fd12::1", "fe80::1", "::ffff:192.168.1.5"]) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "1.1.1.1", "2001:4860::1", "", "not-an-ip"]) expect(isPrivateIp(ip), ip).toBe(false);
    expect(normalizeIp("[::ffff:10.0.0.9]")).toBe("10.0.0.9");
  });

  it("uses the peer when there is no trusted proxy and ignores forwarding headers from others", () => {
    expect(clientInfo("192.168.1.9", {}, none)).toEqual({ ip: "192.168.1.9", secure: false, local: true });
    // a spoofed header from an untrusted peer must not make a remote client look local, or https
    expect(clientInfo("8.8.8.8", { "x-forwarded-for": "192.168.1.1", "x-forwarded-proto": "https" }, none)).toEqual({ ip: "8.8.8.8", secure: false, local: false });
    // an unknown proxy on a private address: its own address says nothing, so not local
    expect(clientInfo("172.18.0.5", { "x-forwarded-for": "8.8.8.8" }, none).local).toBe(false);
  });

  it("believes X-Forwarded-For and -Proto only from a trusted proxy, read from the right", () => {
    expect(clientInfo("10.0.0.2", { "x-forwarded-for": "8.8.8.8", "x-forwarded-proto": "https" }, trusted)).toEqual({ ip: "8.8.8.8", secure: true, local: false });
    expect(clientInfo("10.0.0.2", { "x-forwarded-for": "192.168.1.50" }, trusted)).toMatchObject({ ip: "192.168.1.50", local: true });
    // a client that prepends a fake local address: the rightmost untrusted entry wins
    expect(clientInfo("10.0.0.2", { "x-forwarded-for": "192.168.1.1, 8.8.8.8" }, trusted)).toMatchObject({ ip: "8.8.8.8", local: false });
    expect(clientInfo("172.20.5.5", { "x-forwarded-for": "8.8.8.8, 172.20.0.9" }, trusted).ip).toBe("8.8.8.8");
    expect(clientInfo("10.0.0.3", { "x-forwarded-for": "8.8.8.8" }, trusted).ip).toBe("10.0.0.3"); // not in the list
  });

  it("refuses a typo in the trusted list", () => {
    expect(() => parseProxyList(["10.0.0.2", "nope"])).toThrow(/TRUSTED_PROXIES/);
    expect(() => parseProxyList(["10.0.0.0/40"])).toThrow(/prefix/);
  });
});

describe("first user", () => {
  it("is created once, from the local network, after the recovery words", async () => {
    const t = bootAuth({ recovery: false });
    const c = t.client();
    expect((await c.get("/api/auth/state")).json).toMatchObject({ hasUser: false, adminCreatable: true });
    const body = { username: "dave", displayName: "Dave", password: PASSWORD };
    expect((await c.post("/api/setup/admin", body)).json.code).toBe("recovery_pending");
    t.env.keys.acknowledgeRecovery();

    const remote = t.client({ remoteAddress: "8.8.8.8" });
    expect((await remote.get("/api/auth/state")).json.adminCreatable).toBe(false);
    expect((await remote.post("/api/setup/admin", body)).status).toBe(403);
    expect((await c.post("/api/setup/admin", { ...body, password: "short" })).json.code).toBe("password_weak");
    expect((await c.post("/api/setup/admin", { ...body, username: "x" })).json.code).toBe("username_invalid");

    const ok = await c.post("/api/setup/admin", body);
    expect(ok.status).toBe(201);
    expect(ok.json.user).toMatchObject({ username: "dave", displayName: "Dave" });
    expect(ok.body).not.toContain("scrypt");
    expect((await c.get("/api/auth/state")).json).toMatchObject({ hasUser: true, user: { username: "dave" } });
    expect((await c.post("/api/setup/admin", { ...body, username: "second" })).status).toBe(409);
    expect(t.env.repo.countUsers()).toBe(1);
    expect(t.env.repo.firstUser()!.passwordHash).toMatch(/^scrypt\$/);
  });

  it("keeps the setup endpoints behind a session once a user exists", async () => {
    const t = bootAuth();
    const c = t.client();
    // no user yet: the setup flow is open
    expect((await c.get("/api/setup/recovery")).status).toBe(404); // acknowledged already, but not 401
    await createAdmin(c);
    const stranger = t.client();
    expect((await stranger.get("/api/setup/state")).status).toBe(200);
    for (const [m, u] of [["GET", "/api/setup/recovery"], ["POST", "/api/setup/unlock"], ["POST", "/api/setup/reset-secrets"], ["POST", "/api/setup/recovery/ack"]] as const) {
      expect((await stranger.call(m, u, m === "POST" ? {} : undefined)).status, u).toBe(401);
    }
  });
});

describe("password reset with the recovery words", () => {
  it("sets a new password, ends every session and tells the user name", async () => {
    const t = bootAuth({ recovery: false });
    const words = t.env.keys.recoveryWords()!.join(" ");
    t.env.keys.acknowledgeRecovery();
    const c = t.client();
    await createAdmin(c);
    expect((await c.get("/api/printers")).status).toBe(200);

    const other = t.client();
    const next = "a brand new passphrase 42";
    const r = await other.post("/api/auth/reset-password", { words: `  ${words.toUpperCase()} `, password: next });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ reset: true, username: "dave" });
    expect(r.cookies).toHaveLength(0);
    // the old session is gone, the old password no longer works, the new one does
    expect((await c.get("/api/printers")).status).toBe(401);
    expect((await other.post("/api/auth/login", { username: "dave", password: PASSWORD })).status).toBe(401);
    expect((await other.post("/api/auth/login", { username: "dave", password: next })).status).toBe(200);
    expect(t.logs()).not.toContain(words.split(" ")[0] + " " + words.split(" ")[1]);
  });

  it("refuses wrong words and weak passwords, and slows down guessing", async () => {
    const t = bootAuth();
    await createAdmin(t.client());
    const c = t.client();
    const wrongWords = Array(12).fill("abandon").join(" ");
    const bad = await c.post("/api/auth/reset-password", { words: wrongWords, password: "a brand new passphrase 42" });
    expect(bad.json.code).toBe("recovery_wrong");
    expect((await c.post("/api/auth/reset-password", { words: "not twelve words", password: "x" })).json.code).toBe("recovery_wrong");
    let limited = false;
    for (let i = 0; i < 12 && !limited; i++) limited = (await c.post("/api/auth/reset-password", { words: wrongWords, password: "a brand new passphrase 42" })).status === 429;
    expect(limited).toBe(true);
    expect((await t.client().post("/api/auth/login", { username: "dave", password: PASSWORD })).status).toBe(200);
  });

  it("checks the password strength after the words, and needs an account", async () => {
    const t = bootAuth({ recovery: false });
    const words = t.env.keys.recoveryWords()!.join(" ");
    t.env.keys.acknowledgeRecovery();
    const c = t.client();
    expect((await c.post("/api/auth/reset-password", { words, password: "a brand new passphrase 42" })).json.code).toBe("no_user");
    await createAdmin(c);
    expect((await c.post("/api/auth/reset-password", { words, password: "short" })).json.code).toBe("password_weak");
  });
});

describe("password login", () => {
  it("signs in, sets a hardened cookie and guards the API and the event stream", async () => {
    const t = bootAuth();
    const admin = t.client();
    await createAdmin(admin);
    const c = t.client();
    expect((await c.get("/api/printers")).json).toMatchObject({ code: "unauthenticated" });
    expect((await c.get("/api/events")).status).toBe(401);
    expect((await c.get("/api/health")).status).toBe(200);

    const r = await c.post("/api/auth/login", { username: "Dave ", password: PASSWORD });
    expect(r.status).toBe(200);
    const cookie = r.cookies[0]!;
    expect(cookie).toMatch(/^filamentry_session=[A-Za-z0-9_-]{40,}/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Secure");
    expect((await c.get("/api/printers")).status).toBe(200);
    // only a hash of the token is stored
    const token = /filamentry_session=([^;]+)/.exec(cookie)![1]!;
    expect(JSON.stringify(t.env.repo.listSessions(t.env.repo.firstUser()!.id))).not.toContain(token);
  });

  it("serves the event stream to a signed-in session", async () => {
    const t = bootAuth();
    const c = t.client();
    await createAdmin(c);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (t.app.server.address() as AddressInfo).port;
    const cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const status = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = http.get({ host: "127.0.0.1", port, path: "/api/events", headers }, (res) => { resolve(res.statusCode ?? 0); res.destroy(); });
        req.on("error", reject);
      });
    expect(await status({})).toBe(401);
    expect(await status({ cookie })).toBe(200);
    await t.app.close();
  });

  it("marks the cookie Secure over https behind a trusted proxy only", async () => {
    const t = bootAuth({ env: { TRUSTED_PROXIES: "10.0.0.2" } });
    await createAdmin(t.client());
    const body = { username: "dave", password: PASSWORD };
    const viaProxy = t.client({ remoteAddress: "10.0.0.2", headers: { "x-forwarded-for": "192.168.1.30", "x-forwarded-proto": "https" } });
    expect((await viaProxy.post("/api/auth/login", body)).cookies[0]).toContain("; Secure");
    const spoofed = t.client({ remoteAddress: "192.168.1.30", headers: { "x-forwarded-proto": "https" } });
    expect((await spoofed.post("/api/auth/login", body)).cookies[0]).not.toContain("Secure");
    const plain = t.client({ remoteAddress: "10.0.0.2", headers: { "x-forwarded-for": "192.168.1.30", "x-forwarded-proto": "http" } });
    expect((await plain.post("/api/auth/login", body)).cookies[0]).not.toContain("Secure");
  });

  it("answers the same for a wrong password and an unknown user, and rate limits both", async () => {
    const t = bootAuth();
    await createAdmin(t.client());
    const c = t.client();
    const wrong = await c.post("/api/auth/login", { username: "dave", password: "not the password" });
    const unknown = await c.post("/api/auth/login", { username: "nobody", password: "not the password" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toBe(wrong.body);
    expect(wrong.json).toEqual({ error: "Wrong user name or password", code: "bad_credentials" });
    expect(wrong.cookies).toHaveLength(0);

    // keep failing against the real name until it is limited
    let limited: Awaited<ReturnType<typeof c.post>> | null = null;
    for (let i = 0; i < 8 && !limited; i++) {
      const r = await c.post("/api/auth/login", { username: "dave", password: `wrong password ${i}` });
      if (r.status === 429) limited = r;
    }
    expect(limited).not.toBeNull();
    expect(limited!.headers["retry-after"]).toBeDefined();
    // even the right password waits, and an unknown name has its own counter that behaves alike
    expect((await c.post("/api/auth/login", { username: "dave", password: PASSWORD })).status).toBe(429);
    let unknownLimited = false;
    for (let i = 0; i < 8 && !unknownLimited; i++) unknownLimited = (await c.post("/api/auth/login", { username: "ghost", password: "x" + i })).status === 429;
    expect(unknownLimited).toBe(true);
  });

  it("slides the expiry and ends expired, signed-out and revoked sessions", async () => {
    let now = Date.now();
    const t = bootAuth({ clock: () => now });
    await createAdmin(t.client());
    const a = t.client();
    const b = t.client();
    await a.post("/api/auth/login", { username: "dave", password: PASSWORD });
    await b.post("/api/auth/login", { username: "dave", password: PASSWORD });
    const list = (await a.get("/api/auth/sessions")).json.sessions as { id: string; current: boolean; ip: string; method: string }[];
    expect(list.length).toBe(3); // the one from setup and two sign-ins
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const other = list.find((s) => !s.current && s.method === "password")!;
    expect((await a.del(`/api/auth/sessions/${other.id}`)).status).toBe(204);
    expect((await a.del(`/api/auth/sessions/${other.id}`)).status).toBe(404);
    // b is the one revoked or still valid, depending on which was "other"; one of them must be gone
    const statuses = [(await a.get("/api/printers")).status, (await b.get("/api/printers")).status].sort();
    expect(statuses).toEqual([200, 401]);

    const alive = statuses[0] === 200 ? ((await a.get("/api/printers")).status === 200 ? a : b) : a;
    now += 10 * 60_000; // sliding: a touch after 5 minutes renews the cookie
    const touched = await alive.get("/api/printers");
    expect(touched.cookies[0]).toMatch(/^filamentry_session=/);
    now += 29 * 24 * 60 * 60_000;
    expect((await alive.get("/api/printers")).status).toBe(200); // still inside 30 days of the last touch
    now += 31 * 24 * 60 * 60_000;
    expect((await alive.get("/api/printers")).status).toBe(401);
  });

  it("signs out and changing the password ends the other sessions", async () => {
    const t = bootAuth();
    await createAdmin(t.client());
    const a = t.client();
    const b = t.client();
    await a.post("/api/auth/login", { username: "dave", password: PASSWORD });
    await b.post("/api/auth/login", { username: "dave", password: PASSWORD });
    expect((await a.post("/api/auth/password", { current: "wrong wrong wrong", next: "a brand new password" })).json.code).toBe("bad_credentials");
    expect((await a.post("/api/auth/password", { current: PASSWORD, next: "short" })).json.code).toBe("password_weak");
    const changed = await a.post("/api/auth/password", { current: PASSWORD, next: "a brand new password" });
    expect(changed.json.changed).toBe(true);
    expect((await b.get("/api/printers")).status).toBe(401);
    expect((await a.get("/api/printers")).status).toBe(200);
    expect((await t.client().post("/api/auth/login", { username: "dave", password: PASSWORD })).status).toBe(401);
    expect((await t.client().post("/api/auth/login", { username: "dave", password: "a brand new password" })).status).toBe(200);

    expect((await a.post("/api/auth/logout")).status).toBe(204);
    expect((await a.get("/api/printers")).status).toBe(401);
  });

  it("updates the display name", async () => {
    const t = bootAuth();
    const c = t.client();
    await createAdmin(c);
    expect((await c.patch("/api/auth/profile", { displayName: "  David  " })).json.user.displayName).toBe("David");
    expect((await c.patch("/api/auth/profile", { displayName: "   " })).status).toBe(400);
  });

  it("needs the X-Filamentry header and same origin on sign-in like everything else", async () => {
    const t = bootAuth();
    await createAdmin(t.client());
    const noHeader = await t.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "dave", password: PASSWORD } });
    expect(noHeader.statusCode).toBe(403);
    const cross = await t.app.inject({ method: "POST", url: "/api/auth/login", headers: { ...H, origin: "http://evil.example" }, payload: { username: "dave", password: PASSWORD } });
    expect(cross.statusCode).toBe(403);
  });
});

describe("password login mode", () => {
  const login = (c: Client) => c.post("/api/auth/login", { username: "dave", password: PASSWORD });

  it("Always works from anywhere, Only on my own network refuses remote clients, Off refuses everyone", async () => {
    const t = bootAuth();
    const admin = t.client();
    await createAdmin(admin);
    const remote = () => t.client({ remoteAddress: "8.8.8.8" });
    expect((await login(remote())).status).toBe(200); // default: always

    t.auth.setPasswordMode("lan");
    expect((await login(t.client())).status).toBe(200);
    const denied = await login(remote());
    expect(denied.status).toBe(403);
    expect(denied.json.code).toBe("password_login_lan_only");
    expect((await remote().get("/api/auth/state")).json.passwordLogin).toMatchObject({ mode: "lan", allowed: false, reason: "lan" });

    t.env.repo.updateAuthSettings({ passwordMode: "off" });
    const off = await login(t.client());
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("password_login_off");
  });

  it("only trusts X-Forwarded-For from a trusted proxy", async () => {
    const t = bootAuth({ env: { TRUSTED_PROXIES: "10.0.0.2" } });
    await createAdmin(t.client());
    t.auth.setPasswordMode("lan");
    // the proxy reports an outside client: refused
    expect((await login(t.client({ remoteAddress: "10.0.0.2", headers: { "x-forwarded-for": "8.8.8.8" } }))).status).toBe(403);
    // the proxy reports a LAN client: allowed
    expect((await login(t.client({ remoteAddress: "10.0.0.2", headers: { "x-forwarded-for": "192.168.1.77" } }))).status).toBe(200);
    // an outside host claims a LAN address itself: refused
    expect((await login(t.client({ remoteAddress: "8.8.8.8", headers: { "x-forwarded-for": "192.168.1.77" } }))).status).toBe(403);
    // an unlisted proxy on a private address forwards an outside client: refused, never mistaken for local
    expect((await login(t.client({ remoteAddress: "10.0.0.9", headers: { "x-forwarded-for": "8.8.8.8" } }))).status).toBe(403);
  });

  it("FILAMENTRY_PASSWORD_LOGIN=true keeps password login on", async () => {
    const t = bootAuth({ env: { FILAMENTRY_PASSWORD_LOGIN: "true" } });
    await createAdmin(t.client());
    t.env.repo.updateAuthSettings({ passwordMode: "off" });
    expect((await login(t.client({ remoteAddress: "8.8.8.8" }))).status).toBe(200);
    const s = (await t.client().get("/api/auth/state")).json;
    expect(s.passwordLogin).toMatchObject({ mode: "always", allowed: true });
  });

  it("turns off only after the identity provider worked once", async () => {
    const t = bootAuth();
    const c = t.client();
    await createAdmin(c);
    const r = await c.put("/api/auth/settings", { passwordMode: "off" });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe("oidc_not_verified");
    expect((await c.put("/api/auth/settings", { passwordMode: "lan" })).json.passwordMode).toBe("lan");
    expect((await c.put("/api/auth/settings", { passwordMode: "bogus" })).status).toBe(400);
  });
});

describe("OpenID Connect", () => {
  let mock: MockOidc | null = null;
  afterAll(async () => { await mock?.close(); });

  async function setup() {
    mock = mock ?? (await startMockOidc());
    mock.sub = "user-abc";
    mock.breakNonce = false;
    const t = bootAuth();
    const c = t.client();
    await createAdmin(c);
    const saved = await c.put("/api/auth/settings", { oidc: { issuer: mock.issuer, clientId: mock.clientId, clientSecret: mock.clientSecret, label: "Pocket ID" } });
    expect(saved.status).toBe(200);
    return { t, c, m: mock };
  }

  /** Runs the link flow for a signed-in client. */
  async function link(c: Awaited<ReturnType<typeof setup>>["c"], m: MockOidc) {
    const start = await c.post("/api/auth/oidc/link");
    expect(start.status).toBe(200);
    const back = await m.authorize(start.json.url);
    return c.get(back);
  }

  it("never returns the client secret, only its last two characters, and never logs it", async () => {
    const { t, c, m } = await setup();
    const settings = await c.get("/api/auth/settings");
    expect(settings.body).not.toContain(m.clientSecret);
    expect(settings.json.oidc.clientSecretHint).toBe(`••${m.clientSecret.slice(-2)}`);
    expect(settings.json.oidc).toMatchObject({ configured: true, usable: true, issuer: m.issuer, clientId: m.clientId, linked: false, verifiedAt: null });
    expect(settings.json.redirectUri).toMatch(/\/api\/auth\/oidc\/callback$/);
    // stored encrypted, not in clear
    expect(t.env.repo.getAuthSettings().oidcClientSecret).toMatch(/^enc:v1:/);
    expect((await c.get("/api/auth/state")).body).not.toContain(m.clientSecret);
    await c.post("/api/auth/oidc/test");
    expect(t.logs()).not.toContain(m.clientSecret);
    expect(t.logs()).not.toContain(PASSWORD);
    // a save that leaves the secret out keeps the stored one
    const again = await c.put("/api/auth/settings", { oidc: { issuer: m.issuer, clientId: m.clientId } });
    expect(again.json.oidc.clientSecretHint).toBe(`••${m.clientSecret.slice(-2)}`);
  });

  it("reads the discovery document in the test", async () => {
    const { c, m } = await setup();
    const r = await c.post("/api/auth/oidc/test");
    expect(r.json).toMatchObject({ ok: true, issuer: m.issuer, authorizationEndpoint: `${m.issuer}/authorize`, pkce: true });
    await c.put("/api/auth/settings", { oidc: { issuer: "http://127.0.0.1:1", clientId: m.clientId } });
    const bad = await c.post("/api/auth/oidc/test");
    expect(bad.status).toBe(502);
    expect(bad.json.code).toBe("oidc_discovery_failed");
    expect(bad.body).not.toContain(m.clientSecret);
  });

  it("links the identity, then signs in with it (PKCE, state and nonce are checked)", async () => {
    const { t, c, m } = await setup();
    const done = await link(c, m);
    expect(done.status).toBe(302);
    expect(done.headers.location).toBe("/#/profile/signin?linked=1");
    const p = m.authorizeParams!;
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get("response_type")).toBe("code");
    expect(p.get("scope")).toContain("openid");
    expect(p.get("state")!.length).toBeGreaterThan(20);
    expect(p.get("nonce")!.length).toBeGreaterThan(20);
    expect(m.tokenRequests.at(-1)).toEqual({ codeVerifierOk: true, secretOk: true, redirectOk: true });
    const s = (await c.get("/api/auth/settings")).json;
    expect(s.oidc.linked).toBe(true);
    expect(s.oidc.verifiedAt).toBeGreaterThan(0);
    expect(t.env.repo.firstUser()!.oidcSub).toBe("user-abc");

    // sign out, then sign in with the provider
    await c.post("/api/auth/logout");
    expect((await c.get("/api/printers")).status).toBe(401);
    const start = await c.post("/api/auth/oidc/login");
    expect(start.cookies[0]).toMatch(/^filamentry_oidc=.*HttpOnly.*SameSite=Lax/);
    const cb = await c.get(await m.authorize(start.json.url));
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe("/");
    expect((await c.get("/api/printers")).status).toBe(200);
    expect((await c.get("/api/auth/sessions")).json.sessions.some((x: { method: string }) => x.method === "oidc")).toBe(true);

    // now password login may go off, and then only the provider works
    expect((await c.put("/api/auth/settings", { passwordMode: "off" })).json.passwordMode).toBe("off");
    expect((await t.client().post("/api/auth/login", { username: "dave", password: PASSWORD })).json.code).toBe("password_login_off");
    // unlinking is refused while password login is off
    expect((await c.del("/api/auth/oidc/link")).status).toBe(409);
    // a changed provider resets the mode so the owner cannot lock themselves out
    const reset = await c.put("/api/auth/settings", { oidc: { issuer: m.issuer, clientId: "another-client" } });
    expect(reset.json.passwordMode).toBe("always");
    expect(reset.json.oidc).toMatchObject({ linked: false, verifiedAt: null });
  });

  it("rejects a wrong or missing state, a replayed state and a callback in another browser", async () => {
    const { c, m, t } = await setup();
    await link(c, m);
    await c.post("/api/auth/logout");

    const start = await c.post("/api/auth/oidc/login");
    const back = new URL(await m.authorize(start.json.url), "http://x");
    const state = back.searchParams.get("state")!;

    const wrongState = await c.get(`${back.pathname}?code=${back.searchParams.get("code")}&state=${state}tampered`);
    expect(wrongState.headers.location).toBe("/?auth_error=oidc_state");
    expect((await c.get("/api/printers")).status).toBe(401);

    // the flow is single use: the right state now fails too
    const replay = await c.get(back.pathname + back.search);
    expect(replay.headers.location).toBe("/?auth_error=oidc_state");

    const noState = await c.get(`${back.pathname}?code=abc`);
    expect(noState.headers.location).toBe("/?auth_error=oidc_state");

    // a callback arriving in a browser that never started the flow (no cookie)
    const start2 = await c.post("/api/auth/oidc/login");
    const back2 = await m.authorize(start2.json.url);
    const stranger = t.client();
    expect((await stranger.get(back2)).headers.location).toBe("/?auth_error=oidc_state");
    expect((await stranger.get("/api/printers")).status).toBe(401);

    // the provider says no
    const start3 = await c.post("/api/auth/oidc/login");
    const st = new URL(start3.json.url).searchParams.get("state")!;
    expect((await c.get(`/api/auth/oidc/callback?error=access_denied&state=${st}`)).headers.location).toBe("/?auth_error=oidc_denied");
  });

  it("rejects an identity that is not linked and an ID token with the wrong nonce", async () => {
    const { c, m } = await setup();
    await link(c, m);
    await c.post("/api/auth/logout");

    m.sub = "someone-else";
    const start = await c.post("/api/auth/oidc/login");
    const cb = await c.get(await m.authorize(start.json.url));
    expect(cb.headers.location).toBe("/?auth_error=oidc_not_linked");
    expect((await c.get("/api/printers")).status).toBe(401);

    m.sub = "user-abc";
    m.breakNonce = true;
    const start2 = await c.post("/api/auth/oidc/login");
    const cb2 = await c.get(await m.authorize(start2.json.url));
    expect(cb2.headers.location).toBe("/?auth_error=oidc_failed");
    expect((await c.get("/api/printers")).status).toBe(401);
  });

  it("needs a session to link, and unlink works while password login is on", async () => {
    const { t, c, m } = await setup();
    expect((await t.client().post("/api/auth/oidc/link")).status).toBe(401);
    await link(c, m);
    expect((await c.del("/api/auth/oidc/link")).status).toBe(204);
    expect((await c.get("/api/auth/settings")).json.oidc.linked).toBe(false);
  });

  it("is offered on the sign-in page only when it is usable", async () => {
    const t = bootAuth();
    const c = t.client();
    await createAdmin(c);
    expect((await t.client().get("/api/auth/state")).json.oidc.enabled).toBe(false);
    expect((await t.client().post("/api/auth/oidc/login")).json.code).toBe("oidc_not_configured");
    const m = await startMockOidc();
    try {
      await c.put("/api/auth/settings", { oidc: { issuer: m.issuer, clientId: m.clientId, clientSecret: m.clientSecret, label: "Pocket ID" } });
      expect((await t.client().get("/api/auth/state")).json.oidc).toEqual({ enabled: true, label: "Pocket ID" });
      expect((await c.put("/api/auth/settings", { oidc: null })).json.oidc.configured).toBe(false);
    } finally {
      await m.close();
    }
  });
});

