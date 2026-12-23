import { locale } from "./i18n";

export function fmtNumber(n: number | null | undefined, opts: Intl.NumberFormatOptions = {}, loc: string = locale): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "–";
  return new Intl.NumberFormat(loc, { maximumFractionDigits: 1, ...opts }).format(n);
}

export function fmtDateTime(value: string | number | null | undefined, loc: string = locale): string {
  if (value === null || value === undefined || value === "") return "–";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat(loc, { dateStyle: "medium", timeStyle: "short" }).format(d);
}

/** "2026-12-23" (a calendar date without time) in the locale's medium style. */
export function fmtDate(iso: string | null | undefined, loc: string = locale): string {
  if (!iso) return "–";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return new Intl.DateTimeFormat(loc, { dateStyle: "medium" }).format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/** Seconds to "1 h 05 min" style, locale neutral units. */
export function fmtDuration(seconds: number | null | undefined, loc: string = locale): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "–";
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const nf = new Intl.NumberFormat(loc);
  return h > 0 ? `${nf.format(h)} h ${String(m).padStart(2, "0")} min` : `${nf.format(m)} min`;
}

/** Age in the coarsest sensible unit. */
export function fmtAge(fromMs: number | null | undefined, now = Date.now(), loc: string = locale): string {
  if (!fromMs) return "–";
  const rtf = new Intl.RelativeTimeFormat(loc, { numeric: "auto" });
  const s = Math.round((fromMs - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}

/** "RRGGBBAA" or "RRGGBB" to "#rrggbb"; null when not a colour. */
export function hexColor(c: string | null | undefined): string | null {
  if (!c) return null;
  const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(c);
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

/** Multi-colour spool: the colours flow into each other, like the filament itself. */
export function swatchBackground(color: string | null, cols: string[]): string | undefined {
  const list = (cols.length > 1 ? cols : color ? [color] : []).map(hexColor).filter((x): x is string => x !== null);
  if (list.length === 0) return undefined;
  if (list.length === 1) return list[0];
  return `linear-gradient(135deg, ${list.join(", ")})`;
}

/** A colour dot's background: like swatchBackground, grey when the colour is unknown. */
export const dotBackground = (cols: string[]): string => swatchBackground(cols[0] ?? null, cols) ?? "#8a8f98";

// ---- currency: the signed-in user's choice (Profile › Appearance). Display only, nothing is converted. ----
export const DEFAULT_CURRENCY = "EUR";
let currency = DEFAULT_CURRENCY;
export const getCurrency = (): string => currency;
export const setCurrency = (code: string): void => { currency = /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY; };

/** Cents in the chosen currency, with Intl.NumberFormat. */
export function fmtMoney(cents: number | null | undefined, code: string = currency, loc: string = locale): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return "–";
  try {
    return new Intl.NumberFormat(loc, { style: "currency", currency: code }).format(cents / 100);
  } catch {
    return `${fmtNumber(cents / 100, { minimumFractionDigits: 2 }, loc)} ${code}`;
  }
}

/** The currencies offered in Profile › Appearance; any other ISO code the server accepts also works. */
export const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "CAD", "AUD", "NZD", "JPY", "CNY"] as const;
