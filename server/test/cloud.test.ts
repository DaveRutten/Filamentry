import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { BambuCloud, CloudError, NeedsLoginError, sanitizeRaw } from "../src/bambu/cloud.js";
import { BambuService } from "../src/bambu/service.js";
import { PrinterService } from "../src/printers/service.js";
import { createLogger } from "../src/logger.js";
import { makeEnv } from "./helpers.js";

const PASSWORD = "hunter2-very-secret";
const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz0123456789";

type Call = { url: string; init?: RequestInit };
function mockFetch(handler: (url: string, init: RequestInit | undefined, calls: Call[]) => Response) {
  const calls: Call[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init, calls);
  };
  return { fn, calls };
}
const json = (body: unknown, status = 200, headers?: [string, string][]) => {
  const h = new Headers({ "Content-Type": "application/json" });
  for (const [k, v] of headers ?? []) h.append(k, v);
  return new Response(JSON.stringify(body), { status, headers: h });
};

function capture() {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
  return { lines, logger: createLogger("debug", stream) };
}

function setup(handler: Parameters<typeof mockFetch>[0]) {
  const env = makeEnv();
  env.keys.init();
  env.keys.acknowledgeRecovery();
  const cap = capture();
  const m = mockFetch(handler);
  const cloud = new BambuCloud(m.fn, cap.logger);
  const printers = new PrinterService(env.repo, env.keys);
  const svc = new BambuService(env.repo, env.keys, cloud, printers);
  return { env, cap, m, svc, printers };
}

const api = (url: string) => new URL(url).pathname;

describe("bambu cloud login", () => {
  it("password success stores an encrypted token, never the password", async () => {
    const t = setup((url, init) => {
      if (api(url) === "/v1/user-service/user/login") {
        expect(JSON.parse(String(init?.body))).toEqual({ account: "me@example.com", password: PASSWORD });
        return json({ accessToken: TOKEN, refreshToken: "r", expiresIn: 7776000 });
      }
      if (api(url) === "/v1/design-user-service/my/preference") {
        expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
        return json({ uid: 123456 });
      }
      return json({}, 404);
    });
    expect(await t.svc.login("global", "me@example.com", PASSWORD)).toBe("ok");
    const row = t.env.repo.getBambuAccount()!;
    expect(row.uid).toBe("123456");
    expect(row.token.startsWith("enc:v1:")).toBe(true);
    expect(row.email.startsWith("enc:v1:")).toBe(true);
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
    const acc = t.svc.account();
    expect(acc).toMatchObject({ linked: true, uid: "123456", emailMasked: "m••••@example.com", needsLogin: false });
    expect(JSON.stringify(acc)).not.toContain("me@example.com");
    expect(t.m.calls[0]?.url).toBe("https://api.bambulab.com/v1/user-service/user/login");
  });

  it("verifyCode flow: send code, then login with code", async () => {
    const t = setup((url, init) => {
      const p = api(url);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (p === "/v1/user-service/user/login" && body.password) return json({ loginType: "verifyCode" });
      if (p === "/v1/user-service/user/sendemail/code") {
        expect(body).toEqual({ email: "me@example.com", type: "codeLogin" });
        return json({});
      }
      if (p === "/v1/user-service/user/login" && body.code === "123456") return json({ accessToken: TOKEN });
      if (p === "/v1/design-user-service/my/preference") return json({ uid: "9" });
      return json({}, 404);
    });
    expect(await t.svc.login("global", "me@example.com", PASSWORD)).toBe("code_required");
    expect(t.svc.account().pending).toBe("code");
    await t.svc.sendCode();
    expect(await t.svc.loginWithCode("123456")).toBe("ok");
    expect(t.svc.account().linked).toBe(true);
  });

  it("tfa flow carries the csrf cookie and reads the token from a cookie", async () => {
    const t = setup((url, init) => {
      const p = api(url);
      if (p === "/v1/user-service/user/login") return json({ loginType: "tfa", tfaKey: "KEY123" });
      if (url === "https://bambulab.com/api/csrf") return json({ csrfToken: "csrf-1" }, 200, [["Set-Cookie", "csrf=abc; Path=/; HttpOnly"], ["Set-Cookie", "sess=def; Path=/"]]);
      if (url === "https://bambulab.com/api/sign-in/tfa") {
        const h = init?.headers as Record<string, string>;
        expect(h.Cookie).toBe("csrf=abc; sess=def");
        expect(h["X-CSRF-Token"]).toBe("csrf-1");
        expect(JSON.parse(String(init?.body))).toEqual({ tfaKey: "KEY123", tfaCode: "654321" });
        return json({}, 200, [["Set-Cookie", `token=${TOKEN}; Path=/; HttpOnly`]]);
      }
      if (p === "/v1/design-user-service/my/preference") return json({ uid: "5" });
      return json({}, 404);
    });
    expect(await t.svc.login("global", "me@example.com", PASSWORD)).toBe("tfa_required");
    expect(await t.svc.loginTfa("654321")).toBe("ok");
    expect(t.svc.account().uid).toBe("5");
  });

  it("tfa failure returns the status and a sanitized excerpt", async () => {
    const cloud = new BambuCloud(async (url) => {
      if (url.endsWith("/api/csrf")) return json({});
      return new Response(`{"error":"bad code","token":"${TOKEN}"}`, { status: 400 });
    });
    const err = await cloud.loginTfa("global", "k", "000000").catch((e) => e);
    expect(err).toBeInstanceOf(CloudError);
    expect(err.status).toBe(400);
    expect(err.excerpt).toContain("bad code");
    expect(err.excerpt).not.toContain(TOKEN);
  });

  it("a 401 marks the account as needing login and no refresh is attempted", async () => {
    let unauthorised = false;
    const t = setup((url) => {
      const p = api(url);
      if (p === "/v1/user-service/user/login") return json({ accessToken: TOKEN });
      if (p === "/v1/design-user-service/my/preference") return json({ uid: "5" });
      if (p === "/v1/iot-service/api/user/bind") return unauthorised ? json({}, 401) : json({ devices: [{ dev_id: "DEV12345", name: "X1C", online: true, dev_access_code: "12345678" }] });
      return json({}, 404);
    });
    await t.svc.login("global", "me@example.com", PASSWORD);
    const ok = await t.svc.devices();
    expect(ok.devices[0]).toMatchObject({ devId: "DEV12345", name: "X1C" });
    expect(JSON.stringify(ok)).not.toContain("12345678");
    unauthorised = true;
    await expect(t.svc.devices()).rejects.toBeInstanceOf(NeedsLoginError);
    expect(t.svc.account().needsLogin).toBe(true);
    expect(t.m.calls.some((c) => /refresh/i.test(c.url))).toBe(false);
  });

  it("use as printer stores the device access code encrypted", async () => {
    const t = setup((url) => {
      const p = api(url);
      if (p === "/v1/user-service/user/login") return json({ accessToken: TOKEN });
      if (p === "/v1/design-user-service/my/preference") return json({ uid: "5" });
      if (p === "/v1/iot-service/api/user/bind") return json({ devices: [{ dev_id: "DEV12345", name: "X1C", dev_access_code: "12345678" }] });
      return json({}, 404);
    });
    await t.svc.login("global", "me@example.com", PASSWORD);
    const p = await t.svc.useDevice("DEV12345");
    expect(p).toMatchObject({ connection: "cloud", serial: "DEV12345", accessCodeSet: true, accessCodeHint: "••••78" });
    expect(t.env.repo.getPrinter(p.id)!.accessCode.startsWith("enc:v1:")).toBe(true);
    expect(JSON.stringify(p)).not.toContain("12345678");
  });

  it("never writes the password or token to the log", async () => {
    const t = setup((url) => {
      const p = api(url);
      if (p === "/v1/user-service/user/login") return json({ accessToken: TOKEN, refreshToken: "refresh-secret-value" });
      if (p === "/v1/design-user-service/my/preference") return json({ uid: "5" });
      return json({ hits: [], total: 0 });
    });
    await t.svc.login("global", "me@example.com", PASSWORD);
    await t.svc.tasks("DEV12345");
    t.cap.logger.info({ password: PASSWORD, accessToken: TOKEN, token: TOKEN, accessCode: "12345678", code: "111111", req: { headers: { authorization: `Bearer ${TOKEN}` } }, nested: { authorization: `Bearer ${TOKEN}` } }, "probe");
    const all = t.cap.lines.join("");
    expect(all.length).toBeGreaterThan(0);
    for (const secret of [PASSWORD, TOKEN, "12345678", "111111", "refresh-secret-value"]) expect(all).not.toContain(secret);
  });
});

describe("tasks mapping and raw view", () => {
  it("maps tasks and strips secrets from raw", async () => {
    const cloud = new BambuCloud(async () =>
      json({
        total: 1,
        hits: [{
          title: "Benchy", status: 2, startTime: "2026-12-01T10:00:00Z", endTime: "2026-12-01T11:00:00Z", weight: 13.4, length: 4500, costTime: 3600, plateIndex: 1, deviceId: "D1", deviceName: "X1C",
          cover: "https://cdn.example.com/a.png?Signature=abcdef",
          amsDetailMapping: [{ amsId: 0, slotId: 1, sourceColor: "FF0000FF", targetColor: "FF0000FF", filamentType: "PLA", filamentId: "GFA00", weight: 12.1 }],
        }],
      }),
    );
    const r = await cloud.getTasks("global", TOKEN, "D1");
    expect(r.total).toBe(1);
    expect(r.tasks[0]).toMatchObject({ title: "Benchy", status: 2, weight: 13.4, costTime: 3600, deviceName: "X1C" });
    expect(r.tasks[0]!.slots[0]).toMatchObject({ amsId: 0, slotId: 1, filamentType: "PLA", weight: 12.1 });
    expect(JSON.stringify(r.raw)).not.toContain("Signature=abcdef");
  });

  it("sanitizeRaw removes secret keys", () => {
    expect(sanitizeRaw({ a: { dev_access_code: "1", token: "t", ok: 1 } })).toEqual({ a: { dev_access_code: "[removed]", token: "[removed]", ok: 1 } });
  });
});
