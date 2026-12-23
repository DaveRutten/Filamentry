import { z } from "zod";
import type { Repo } from "../db/repo.js";

export const LABEL_FORMATS = ["tape9", "tape12", "tape18", "tape24", "dk62x29", "a4"] as const;
export type LabelFormat = (typeof LABEL_FORMATS)[number];

export interface LabelSettings {
  /** Origin (and optional path) that label QR codes point to. Empty: the labels use the address the browser is on. */
  baseUrl: string;
  format: LabelFormat;
  /** Print the colour swatch in colour instead of black only. */
  color: boolean;
}

export const LABEL_DEFAULTS: LabelSettings = { baseUrl: "", format: "tape12", color: false };

const KEY_URL = "label_base_url";
const KEY_FORMAT = "label_format";
const KEY_COLOR = "label_color";

/**
 * Accepts "" (use the browser's address) or an http(s) URL. Returns it without a trailing slash, or null when it is not acceptable.
 * Sign-in details, a query string and a fragment are refused: the label appends `/#/inventory/<code>` itself.
 */
export function normalizeBaseUrl(input: string): string | null {
  const v = input.trim();
  if (v === "") return "";
  if (v.length > 200 || /\s/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.hostname === "" || u.username || u.password || u.search || u.hash || v.includes("?") || v.includes("#")) return null;
  return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
}

const baseUrl = z
  .string()
  .max(200)
  .transform((v, ctx) => {
    const n = normalizeBaseUrl(v);
    if (n === null) {
      ctx.addIssue({ code: "custom", message: "Use an address that starts with http:// or https://, without a query or #" });
      return z.NEVER;
    }
    return n;
  });

export const labelSettingsPatch = z.object({ baseUrl: baseUrl.optional(), format: z.enum(LABEL_FORMATS).optional(), color: z.boolean().optional() }).strict();

export function readLabelSettings(repo: Repo): LabelSettings {
  const f = repo.getMeta(KEY_FORMAT);
  return {
    baseUrl: repo.getMeta(KEY_URL) ?? LABEL_DEFAULTS.baseUrl,
    format: (LABEL_FORMATS as readonly string[]).includes(f ?? "") ? (f as LabelFormat) : LABEL_DEFAULTS.format,
    color: repo.getMeta(KEY_COLOR) === "1",
  };
}

export function writeLabelSettings(repo: Repo, patch: z.infer<typeof labelSettingsPatch>): LabelSettings {
  if (patch.baseUrl !== undefined) repo.setMeta(KEY_URL, patch.baseUrl);
  if (patch.format !== undefined) repo.setMeta(KEY_FORMAT, patch.format);
  if (patch.color !== undefined) repo.setMeta(KEY_COLOR, patch.color ? "1" : "0");
  return readLabelSettings(repo);
}
