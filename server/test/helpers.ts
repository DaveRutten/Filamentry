import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { KeyService } from "../src/crypto/keystate.js";
import { openDatabase } from "../src/db/index.js";
import { Repo } from "../src/db/repo.js";

export function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "filamentry-test-"));
}

export function makeEnv(dir = tmpDir()) {
  const handle = openDatabase(`sqlite:${path.join(dir, "test.db")}`);
  const repo = new Repo(handle.db);
  const keyDir = path.join(dir, "keys");
  const keys = new KeyService(repo, keyDir);
  return { dir, handle, repo, keyDir, keys, restart: () => new KeyService(repo, keyDir) };
}

export const TEST_TOKEN = "test-session-token-0123456789abcdef";

/** Creates the admin user and a session directly, then makes `app.inject` send the session cookie. Returns the cookie value. */
export function signIn<A extends { inject: (...a: never[]) => unknown }>(app: A, repo: Repo, token = TEST_TOKEN): string {
  const now = Date.now();
  const user =
    repo.firstUser() ??
    (() => {
      const u = { id: "user-1", username: "admin", displayName: "Admin", passwordHash: "x", oidcIssuer: null, oidcSub: null, oidcLinkedAt: null, createdAt: now, updatedAt: now };
      repo.insertFirstUser(u);
      return u;
    })();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  if (!repo.getSessionByHash(tokenHash)) {
    repo.insertSession({ id: `s-${tokenHash.slice(0, 8)}`, userId: user.id, tokenHash, createdAt: now, lastSeenAt: now, expiresAt: now + 86_400_000, userAgent: "test", ip: "127.0.0.1", method: "password" });
  }
  const cookie = `filamentry_session=${token}`;
  const orig = (app.inject as (o: unknown) => unknown).bind(app);
  (app as unknown as { inject: (o: unknown) => unknown }).inject = (opts: unknown) => {
    const o = typeof opts === "string" ? { url: opts } : { ...(opts as object) };
    const h = (o as { headers?: Record<string, string> }).headers ?? {};
    return orig({ ...o, headers: { cookie, ...h } });
  };
  return cookie;
}
