/**
 * Unofficial Bambu Lab cloud API client. Every endpoint, field and flow here is "to verify"
 * against the real service; the API is not documented and may change.
 */

export type Region = "global" | "china";

export const API_BASE: Record<Region, string> = {
  global: "https://api.bambulab.com",
  china: "https://api.bambulab.cn",
};
export const WEB_BASE: Record<Region, string> = {
  global: "https://bambulab.com",
  china: "https://bambulab.cn",
};
export const MQTT_HOST: Record<Region, string> = {
  global: "us.mqtt.bambulab.com",
  china: "cn.mqtt.bambulab.cn", // to verify
};

import { VERSION } from "../config.js";

/** Filamentry says who it is. It does not pretend to be a browser or a Bambu Lab app. */
export const CLIENT_HEADERS: Record<string, string> = {
  "User-Agent": `Filamentry/${VERSION} (+https://github.com/DaveRutten/Filamentry)`,
  Accept: "application/json",
};

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface CloudLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export type LoginResult =
  | { status: "ok"; accessToken: string; expiresIn: number | null }
  | { status: "code_required" }
  | { status: "tfa_required"; tfaKey: string };

export class NeedsLoginError extends Error {
  constructor() {
    super("Bambu Lab session expired or rejected; log in again");
    this.name = "NeedsLoginError";
  }
}

export class CloudError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly excerpt: string | null = null) {
    super(message);
    this.name = "CloudError";
  }
}

const WRONG_CODE = /incorrect|invalid|wrong/i;
const WRONG_CODE_MESSAGE = "The authenticator code was not accepted. Wait for a new code and try again";

/** Bambu Lab's website sits behind a Cloudflare bot check. Filamentry does not try to get past it. */
export class BotCheckError extends CloudError {
  readonly code = "bot_check";
  constructor(status: number) {
    super("Bambu Lab's website answered with a browser check (Cloudflare) instead of logging in. A server cannot pass that check. Sign in with a token from your own browser instead", status, null);
    this.name = "BotCheckError";
  }
}

export function isBotCheck(res: Response, text: string): boolean {
  if (res.status !== 403 && res.status !== 503 && res.status !== 429) return false;
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  return /<title>\s*Just a moment|challenge-platform|cf-chl-|cf_chl_/i.test(text);
}

/** Reads `exp` from a JWT-shaped token, in ms. Bambu tokens may not be JWTs (to verify). */
export function tokenExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Accepts the bare token, "token=…", "Bearer …" or a whole cookie header copied from the browser. */
export function cleanPastedToken(input: string): string {
  let v = input.trim();
  const fromCookie = /(?:^|;\s*)token=([^;\s]+)/.exec(v);
  if (fromCookie?.[1]) v = fromCookie[1];
  v = v.replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();
  try {
    v = decodeURIComponent(v);
  } catch {
    /* keep as is */
  }
  return v;
}

/** Short, token-free excerpt of a response body so the user can see what happened. */
export function sanitizeExcerpt(text: string, max = 200): string | null {
  if (/^\s*</.test(text)) return null; // an HTML page tells the user nothing useful
  return text
    .replace(/("(?:access|refresh)?[tT]oken"\s*:\s*")[^"]*(")/g, "$1[redacted]$2")
    .replace(/("(?:password|tfaKey|dev_access_code)"\s*:\s*")[^"]*(")/g, "$1[redacted]$2")
    .replace(/[A-Za-z0-9_\-.]{32,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .slice(0, max);
}

const SECRET_KEYS = /^(dev_access_code|accessToken|refreshToken|token|password|authorization|tfaKey|sn)$/i;

/** Raw JSON for the "raw" view: secrets removed, signed-URL query strings stripped. */
export function sanitizeRaw(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeRaw);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[removed]" : sanitizeRaw(v);
    }
    return out;
  }
  if (typeof value === "string" && /^https?:\/\/[^?]+\?/.test(value)) return value.replace(/\?.*$/, "?[removed]");
  return value;
}

export interface BoundDevice {
  devId: string;
  name: string;
  online: boolean | null;
  printStatus: string | null;
  model: string | null;
  product: string | null;
  nozzleDiameter: number | null;
  /** Server side only. Never send to the browser. */
  accessCode: string | null;
}

export interface TaskSlot {
  amsId: number | null;
  slotId: number | null;
  sourceColor: string | null;
  targetColor: string | null;
  filamentType: string | null;
  filamentId: string | null;
  weight: number | null;
}

export interface CloudTask {
  /** Stable task id when the cloud sends one (field `id`, to verify); used to de-duplicate jobs. */
  id: string | null;
  title: string;
  status: number | null;
  startTime: string | null;
  endTime: string | null;
  weight: number | null;
  length: number | null;
  costTime: number | null;
  plateIndex: number | null;
  deviceId: string | null;
  deviceName: string | null;
  slots: TaskSlot[];
}

const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const s = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function mapDevice(d: unknown): BoundDevice {
  const o = rec(d);
  return {
    devId: String(o.dev_id ?? ""),
    name: String(o.name ?? ""),
    online: typeof o.online === "boolean" ? o.online : null,
    printStatus: s(o.print_status),
    model: s(o.dev_model_name),
    product: s(o.dev_product_name),
    nozzleDiameter: n(o.nozzle_diameter),
    accessCode: s(o.dev_access_code),
  };
}

/**
 * Where a filament of a task came from. Seen on an X1C with AMS 2 Pro (2026-12-23): `ams` is the global tray
 * index (AMS unit x 4 + slot, so 3 = AMS A4) while `amsId` and `slotId` in the same entry stay 0. 254 is the
 * external spool. AMS HT units (ids from 128, one slot each) are to verify.
 */
export function slotOf(r: Record<string, unknown>): { amsId: number | null; slotId: number | null } {
  const global = n(r.ams);
  if (global !== null) {
    if (global === 254) return { amsId: null, slotId: 0 };
    if (global >= 0 && global < 128) return { amsId: Math.floor(global / 4), slotId: global % 4 };
    if (global >= 128 && global < 254) return { amsId: global, slotId: 0 };
  }
  return { amsId: n(r.amsId), slotId: n(r.slotId) };
}

export function mapTask(t: unknown): CloudTask {
  const o = rec(t);
  const mapping = Array.isArray(o.amsDetailMapping) ? o.amsDetailMapping : [];
  return {
    id: s(o.id),
    title: String(o.title ?? o.designTitle ?? ""),
    status: n(o.status),
    startTime: s(o.startTime),
    endTime: s(o.endTime),
    weight: n(o.weight),
    length: n(o.length),
    costTime: n(o.costTime),
    plateIndex: n(o.plateIndex),
    deviceId: s(o.deviceId),
    deviceName: s(o.deviceName),
    slots: mapping.map((m) => {
      const r = rec(m);
      const where = slotOf(r);
      return {
        amsId: where.amsId,
        slotId: where.slotId,
        sourceColor: s(r.sourceColor),
        targetColor: s(r.targetColor),
        filamentType: s(r.filamentType),
        filamentId: s(r.filamentId),
        weight: n(r.weight),
      };
    }),
  };
}

export class BambuCloud {
  constructor(
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
    private readonly log?: CloudLogger,
  ) {}

  private async json(res: Response): Promise<{ body: Record<string, unknown>; text: string }> {
    const text = await res.text();
    try {
      return { body: rec(JSON.parse(text)), text };
    } catch {
      return { body: {}, text };
    }
  }

  private async post(region: Region, path: string, payload: object): Promise<{ res: Response; body: Record<string, unknown>; text: string }> {
    this.log?.info({ path, region }, "bambu cloud request");
    let res: Response;
    try {
      res = await this.fetchImpl(API_BASE[region] + path, {
        method: "POST",
        headers: { ...CLIENT_HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      throw new CloudError(`Could not reach Bambu Lab cloud (${(e as Error).message})`);
    }
    const { body, text } = await this.json(res);
    this.log?.info({ path, status: res.status }, "bambu cloud response");
    if (isBotCheck(res, text)) throw new BotCheckError(res.status);
    return { res, body, text };
  }

  private interpretLogin(res: Response, body: Record<string, unknown>, text: string): LoginResult {
    const token = s(body.accessToken);
    if (res.ok && token) return { status: "ok", accessToken: token, expiresIn: n(body.expiresIn) };
    if (res.ok && body.loginType === "verifyCode") return { status: "code_required" };
    if (res.ok && body.loginType === "tfa" && s(body.tfaKey)) return { status: "tfa_required", tfaKey: String(body.tfaKey) };
    throw new CloudError(`Login failed (HTTP ${res.status})`, res.status, sanitizeExcerpt(text));
  }

  async login(region: Region, account: string, password: string): Promise<LoginResult> {
    const { res, body, text } = await this.post(region, "/v1/user-service/user/login", { account, password });
    return this.interpretLogin(res, body, text);
  }

  async sendCode(region: Region, email: string): Promise<void> {
    const { res, text } = await this.post(region, "/v1/user-service/user/sendemail/code", { email, type: "codeLogin" });
    if (!res.ok) throw new CloudError(`Could not send the code (HTTP ${res.status})`, res.status, sanitizeExcerpt(text));
  }

  async loginWithCode(region: Region, account: string, code: string): Promise<LoginResult> {
    const { res, body, text } = await this.post(region, "/v1/user-service/user/login", { account, code });
    return this.interpretLogin(res, body, text);
  }

  /** Token from a JSON body (accessToken/token) or a `token` cookie. */
  private tokenFrom(res: Response, body: Record<string, unknown>): string | null {
    let token = s(body.accessToken) ?? s(body.token);
    if (!token) {
      for (const c of res.headers.getSetCookie()) {
        const m = /^token=([^;]+)/.exec(c);
        if (m?.[1]) token = decodeURIComponent(m[1]);
      }
    }
    return token;
  }

  /**
   * Two-step login with an authenticator code.
   * 1. The API host (`/v1/user-service/user/tfa/login`, body {tfaKey, tfaCode}). Confirmed working 2026-12-23
   *    on a global account with an authenticator app; returns the token without any browser check.
   * 2. Fallback: the website (`/api/sign-in/tfa`) with its CSRF cookie `bbl_csrf_token` echoed in `x-bbl-csrf-token`.
   * A browser check (Cloudflare) on the website ends the attempt; Filamentry does not try to get past it.
   */
  async loginTfa(region: Region, tfaKey: string, tfaCode: string): Promise<Extract<LoginResult, { status: "ok" }>> {
    // 1. API host
    try {
      const api = await this.post(region, "/v1/user-service/user/tfa/login", { tfaKey, tfaCode });
      const token = this.tokenFrom(api.res, api.body);
      if (api.res.ok && token) return { status: "ok", accessToken: token, expiresIn: n(api.body.expiresIn) };
      if (api.res.status === 400 && WRONG_CODE.test(api.text)) throw new CloudError(WRONG_CODE_MESSAGE, 400);
    } catch (e) {
      if (e instanceof BotCheckError || (e instanceof CloudError && e.status === 400)) throw e;
      /* not reachable or not this route: try the website */
    }

    // 2. Website with CSRF cookie
    const web = WEB_BASE[region];
    let csrf: Response;
    try {
      csrf = await this.fetchImpl(`${web}/api/csrf`, { method: "GET", headers: { ...CLIENT_HEADERS } });
    } catch (e) {
      throw new CloudError(`Could not reach Bambu Lab (${(e as Error).message})`);
    }
    const csrfBody = await this.json(csrf);
    if (isBotCheck(csrf, csrfBody.text)) throw new BotCheckError(csrf.status);
    const cookies = csrf.headers.getSetCookie().map((c) => c.split(";")[0]!).filter(Boolean);
    const csrfCookie = cookies.find((c) => c.startsWith("bbl_csrf_token="))?.slice("bbl_csrf_token=".length);
    const csrfToken = csrfCookie ?? s(csrfBody.body.csrfToken ?? csrfBody.body.csrf ?? csrfBody.body.token);
    const headers: Record<string, string> = { ...CLIENT_HEADERS, "Content-Type": "application/json" };
    if (cookies.length) headers.Cookie = cookies.join("; ");
    if (csrfToken) headers["x-bbl-csrf-token"] = decodeURIComponent(csrfToken);

    this.log?.info({ path: "/api/sign-in/tfa" }, "bambu cloud request");
    let res: Response;
    try {
      res = await this.fetchImpl(`${web}/api/sign-in/tfa`, { method: "POST", headers, body: JSON.stringify({ tfaKey, tfaCode }) });
    } catch (e) {
      throw new CloudError(`Could not reach Bambu Lab (${(e as Error).message})`);
    }
    const { body, text } = await this.json(res);
    this.log?.info({ path: "/api/sign-in/tfa", status: res.status }, "bambu cloud response");
    if (isBotCheck(res, text)) throw new BotCheckError(res.status);
    const token = this.tokenFrom(res, body);
    if (res.ok && token) return { status: "ok", accessToken: token, expiresIn: n(body.expiresIn) };
    if (res.status === 400 && WRONG_CODE.test(text)) throw new CloudError(WRONG_CODE_MESSAGE, 400);
    throw new CloudError(`Two-step code was not accepted (HTTP ${res.status})`, res.status, sanitizeExcerpt(text));
  }

  private async get(region: Region, token: string, path: string): Promise<{ body: Record<string, unknown>; raw: unknown }> {
    this.log?.info({ path: path.split("?")[0], region }, "bambu cloud request");
    let res: Response;
    try {
      res = await this.fetchImpl(API_BASE[region] + path, {
        headers: { ...CLIENT_HEADERS, "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
    } catch (e) {
      throw new CloudError(`Could not reach Bambu Lab cloud (${(e as Error).message})`);
    }
    this.log?.info({ path: path.split("?")[0], status: res.status }, "bambu cloud response");
    if (res.status === 401) throw new NeedsLoginError();
    const { body, text } = await this.json(res);
    if (isBotCheck(res, text)) throw new BotCheckError(res.status);
    if (!res.ok) throw new CloudError(`Bambu Lab cloud answered HTTP ${res.status}`, res.status, sanitizeExcerpt(text));
    return { body, raw: body };
  }

  async getUid(region: Region, token: string): Promise<string> {
    const { body } = await this.get(region, token, "/v1/design-user-service/my/preference");
    const uid = s(body.uid);
    if (!uid) throw new CloudError("Bambu Lab did not return a user id");
    return uid;
  }

  async getDevices(region: Region, token: string): Promise<{ devices: BoundDevice[]; raw: unknown }> {
    const { body } = await this.get(region, token, "/v1/iot-service/api/user/bind");
    const list = Array.isArray(body.devices) ? body.devices : [];
    return { devices: list.map(mapDevice), raw: sanitizeRaw(body) };
  }

  async getTasks(region: Region, token: string, deviceId?: string, limit = 20): Promise<{ total: number | null; tasks: CloudTask[]; raw: unknown }> {
    const q = new URLSearchParams();
    q.set("deviceId", deviceId ?? "");
    q.set("limit", String(limit));
    const { body } = await this.get(region, token, `/v1/user-service/my/tasks?${q}`);
    const hits = Array.isArray(body.hits) ? body.hits : [];
    return { total: n(body.total), tasks: hits.map(mapTask), raw: sanitizeRaw(body) };
  }
}
