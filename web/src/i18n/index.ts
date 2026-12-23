import en from "./en.json";
import nl from "./nl.json";

export type Key = keyof typeof en;

export const locale: "en" | "nl" = typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en";
const dict: Record<string, string> = locale === "nl" ? { ...en, ...nl } : en;

/** Looks up a UI string; `{name}` placeholders are replaced. */
export function t(key: Key, params?: Record<string, string | number>): string {
  let s = dict[key] ?? en[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
