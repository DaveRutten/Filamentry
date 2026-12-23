import { Client } from "basic-ftp";
import { describeConnectionError } from "./errors.js";

export interface FtpEntry {
  name: string;
  size: number;
  modifiedAt: string | null;
  isDirectory: boolean;
}

export interface FtpsResult {
  ok: boolean;
  error: string | null;
  listings: Record<string, { entries: FtpEntry[]; error: string | null }>;
}

/** Implicit FTPS on port 990, user bblp. Lists names, sizes and dates only. Behaviour on real firmware is to verify. */
export async function ftpsTest(host: string, accessCode: string): Promise<FtpsResult> {
  const client = new Client(10_000);
  const result: FtpsResult = { ok: false, error: null, listings: {} };
  try {
    await client.access({
      host,
      port: 990,
      user: "bblp",
      password: accessCode,
      secure: "implicit",
      secureOptions: { rejectUnauthorized: false }, // self-signed printer certificate
    });
    result.ok = true;
    for (const dir of ["/", "/cache"]) {
      try {
        const list = await client.list(dir);
        result.listings[dir] = {
          error: null,
          entries: list.slice(0, 200).map((f) => ({
            name: f.name,
            size: f.size,
            modifiedAt: f.modifiedAt ? f.modifiedAt.toISOString() : (f.rawModifiedAt || null),
            isDirectory: f.isDirectory,
          })),
        };
      } catch (e) {
        result.listings[dir] = { entries: [], error: describeConnectionError(e, "ftps") };
      }
    }
  } catch (e) {
    result.error = describeConnectionError(e, "ftps");
  } finally {
    client.close();
  }
  return result;
}
