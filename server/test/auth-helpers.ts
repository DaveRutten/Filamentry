import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Writable } from "node:stream";
import { AuthService } from "../src/auth/service.js";
import { BambuService } from "../src/bambu/service.js";
import { loadConfig } from "../src/config.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { createLogger } from "../src/logger.js";
import { PrinterService } from "../src/printers/service.js";
import { makeEnv } from "./helpers.js";

export const H = { "x-filamentry": "1" };
export const PASSWORD = "correct horse battery";

/** An app with nobody signed in. `env` are server environment variables (TRUSTED_PROXIES and so on). */
export function bootAuth(opts: { env?: Record<string, string>; clock?: () => number; recovery?: boolean } = {}) {
  const env = makeEnv();
  env.keys.init();
  if (opts.recovery !== false) env.keys.acknowledgeRecovery();
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _enc, cb) { lines.push(String(chunk)); cb(); } });
  const logger = createLogger("debug", stream);
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir, ...opts.env }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const auth = new AuthService(env.repo, env.keys, config, logger, opts.clock);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu, auth });
  return { env, app, auth, logs: () => lines.join(""), client: (o?: ClientOpts) => makeClient(app, o) };
}

export interface ClientOpts {
  /** Direct peer address of the connection. */
  remoteAddress?: string;
  /** Headers sent with every request. */
  headers?: Record<string, string>;
}

export interface Res {
  status: number;
  body: string;
  json: any;
  headers: Record<string, unknown>;
  cookies: string[];
}

/** A browser stand-in: keeps cookies between requests. */
export function makeClient(app: ReturnType<typeof buildApp>, o: ClientOpts = {}) {
  const jar = new Map<string, string>();
  async function call(method: string, url: string, payload?: unknown, extra: Record<string, string> = {}): Promise<Res> {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await app.inject({
      method: method as "GET",
      url,
      remoteAddress: o.remoteAddress ?? "192.168.1.20",
      headers: { ...H, host: "localhost:8484", ...(cookie ? { cookie } : {}), ...(o.headers ?? {}), ...extra },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    const raw = r.headers["set-cookie"];
    const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
    for (const c of cookies) {
      const [pair = "", ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (value === "" || attrs.some((a) => /^\s*Max-Age=0/i.test(a))) jar.delete(name);
      else jar.set(name, value);
    }
    let json: unknown = null;
    try { json = r.body ? JSON.parse(r.body) : null; } catch { json = null; }
    return { status: r.statusCode, body: r.body, json, headers: r.headers, cookies };
  }
  return { call, get: (u: string, extra?: Record<string, string>) => call("GET", u, undefined, extra), post: (u: string, p?: unknown, extra?: Record<string, string>) => call("POST", u, p ?? {}, extra), put: (u: string, p: unknown) => call("PUT", u, p), patch: (u: string, p: unknown) => call("PATCH", u, p), del: (u: string) => call("DELETE", u), jar };
}

export type Client = ReturnType<typeof makeClient>;

/** Creates the admin and signs the client in. */
export async function createAdmin(c: Client, username = "dave", password = PASSWORD) {
  const r = await c.post("/api/setup/admin", { username, displayName: "Dave", password });
  if (r.status !== 201) throw new Error(`createAdmin failed: ${r.status} ${r.body}`);
  return r;
}

// ---- mock OpenID Connect provider ----

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export interface MockOidc {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The subject the next ID token carries. */
  sub: string;
  /** Make the ID token carry a different nonce than the request had. */
  breakNonce: boolean;
  /** Token requests seen: code verifier checks etc. */
  tokenRequests: { codeVerifierOk: boolean; secretOk: boolean; redirectOk: boolean }[];
  authorizeParams: URLSearchParams | null;
  close(): Promise<void>;
  /** Plays the browser at the provider: returns the callback URL path (with code and state) the provider would redirect to. */
  authorize(authUrl: string): Promise<string>;
}

export async function startMockOidc(): Promise<MockOidc> {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { challenge: string; nonce: string; redirect: string }>();
  const mock = {
    issuer: "",
    clientId: "filamentry-test",
    clientSecret: `secret-${randomBytes(6).toString("hex")}`,
    sub: "user-abc",
    breakNonce: false,
    tokenRequests: [] as MockOidc["tokenRequests"],
    authorizeParams: null as URLSearchParams | null,
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", mock.issuer);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return send(200, {
        issuer: mock.issuer,
        authorization_endpoint: `${mock.issuer}/authorize`,
        token_endpoint: `${mock.issuer}/token`,
        jwks_uri: `${mock.issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      });
    }
    if (url.pathname === "/jwks") return send(200, { keys: [jwk] });
    if (url.pathname === "/authorize") {
      const p = url.searchParams;
      mock.authorizeParams = p;
      const code = randomBytes(8).toString("hex");
      codes.set(code, { challenge: p.get("code_challenge") ?? "", nonce: p.get("nonce") ?? "", redirect: p.get("redirect_uri") ?? "" });
      const back = new URL(p.get("redirect_uri") ?? "");
      back.searchParams.set("code", code);
      back.searchParams.set("state", p.get("state") ?? "");
      back.searchParams.set("iss", mock.issuer);
      return send(302, {}, { location: back.href });
    }
    if (url.pathname === "/token" && req.method === "POST") {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        let secret = form.get("client_secret");
        const basic = req.headers.authorization?.startsWith("Basic ") ? Buffer.from(req.headers.authorization.slice(6), "base64").toString() : null;
        if (basic) secret = decodeURIComponent(basic.split(":")[1] ?? "");
        const entry = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const rec = { codeVerifierOk: !!entry && createHash("sha256").update(verifier).digest("base64url") === entry.challenge, secretOk: secret === mock.clientSecret, redirectOk: !!entry && form.get("redirect_uri") === entry.redirect };
        mock.tokenRequests.push(rec);
        if (!entry || !rec.codeVerifierOk || !rec.secretOk || !rec.redirectOk) return send(400, { error: "invalid_grant" });
        const now = Math.floor(Date.now() / 1000);
        const header = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" }));
        const payload = b64u(JSON.stringify({ iss: mock.issuer, sub: mock.sub, aud: mock.clientId, iat: now, exp: now + 300, nonce: mock.breakNonce ? "not-the-nonce" : entry.nonce }));
        const sig = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKey).toString("base64url");
        return send(200, { access_token: "at-" + randomBytes(4).toString("hex"), token_type: "Bearer", expires_in: 300, id_token: `${header}.${payload}.${sig}` });
      });
      return;
    }
    send(404, { error: "not_found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  mock.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    get issuer() { return mock.issuer; },
    clientId: mock.clientId,
    clientSecret: mock.clientSecret,
    get sub() { return mock.sub; },
    set sub(v: string) { mock.sub = v; },
    get breakNonce() { return mock.breakNonce; },
    set breakNonce(v: boolean) { mock.breakNonce = v; },
    tokenRequests: mock.tokenRequests,
    get authorizeParams() { return mock.authorizeParams; },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
    async authorize(authUrl: string) {
      const r = await fetch(authUrl, { redirect: "manual" });
      const loc = r.headers.get("location");
      if (!loc) throw new Error(`mock authorize did not redirect: ${r.status}`);
      const u = new URL(loc);
      return u.pathname + u.search;
    },
  };
}
