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
