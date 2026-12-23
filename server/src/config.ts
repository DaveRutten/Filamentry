
export interface Config {
  port: number;
  host: string;
  dataDir: string;
  keyDir: string;
  databaseUrl: string;
  logLevel: string;
  version: string;
  webDir: string | null;
  /** Extra host names the web interface may be reached on (besides IP addresses and localhost). */
  allowedHosts: string[];
  /** Reverse proxies (IPs or CIDR ranges) whose X-Forwarded-For and X-Forwarded-Proto headers are believed. */
  trustedProxies: string[];
  /** FILAMENTRY_PASSWORD_LOGIN=true: password login stays on whatever the stored setting says (emergency access). */
  passwordLoginForced: boolean;
  /** Optional public address (https://filamentry.example.com) used for the OpenID Connect redirect URI. */
  publicUrl: string | null;
}

export const VERSION = "0.1.0-dev";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = env.DATA_DIR ?? "/data";
  const keyDir = env.KEY_DIR ?? "/keys";
  const port = Number(env.PORT ?? 8484);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT "${env.PORT}" is not a valid port`);
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    dataDir,
    keyDir,
    databaseUrl: env.DATABASE_URL ?? `sqlite:${dataDir.replace(/[\\/]+$/, "")}/filamentry.db`,
    logLevel: env.LOG_LEVEL ?? "info",
    version: VERSION,
    webDir: env.WEB_DIR ?? null,
    allowedHosts: (env.ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
    trustedProxies: (env.TRUSTED_PROXIES ?? "").split(",").map((h) => h.trim()).filter(Boolean),
    passwordLoginForced: (env.FILAMENTRY_PASSWORD_LOGIN ?? "").trim().toLowerCase() === "true",
    publicUrl: (env.PUBLIC_URL ?? "").trim().replace(/\/+$/, "") || null,
  };
}

/** Parses DATABASE_URL. Only sqlite is supported in this build. */
export function parseDatabaseUrl(url: string): { scheme: "sqlite"; file: string } {
  const m = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(url);
  const scheme = m?.[1]?.toLowerCase() ?? "";
  if (scheme !== "sqlite") {
    throw new Error(`DATABASE_URL scheme ${scheme || url} is not supported yet in this build; use sqlite`);
  }
  let file = (m?.[2] ?? "").replace(/^\/\//, "");
  if (!file) throw new Error("DATABASE_URL sqlite path is empty");
  return { scheme: "sqlite", file };
}
