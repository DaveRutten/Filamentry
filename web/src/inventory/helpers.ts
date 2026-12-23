import { fmtNumber } from "../format";
import type { Finish, Spool, SpoolStatus } from "./types";

/** Material names offered as suggestions in the form. Free text stays possible. */
export const MATERIALS = ["PLA", "PLA Matte", "PLA Silk", "PETG", "PETG HF", "ABS", "ASA", "TPU", "PA", "PC", "PLA-CF", "PETG-CF"];
export const FINISHES: Finish[] = ["glossy", "matte", "silk", "carbon", "translucent", "other"];

export type GroupBy = "none" | "material" | "location" | "brand";
export type SortKey = "code" | "remaining" | "material";
export type StatusFilter = "active" | SpoolStatus | "all";

/** "750 g" */
export function fmtGrams(g: number | null | undefined, loc?: string): string {
  return g === null || g === undefined ? "–" : `${fmtNumber(g, { maximumFractionDigits: 0 }, loc)} g`;
}

/** "+12.5 g" / "−400 g", for history rows. */
export function fmtDelta(g: number, loc?: string): string {
  const sign = g > 0 ? "+" : g < 0 ? "−" : "";
  return `${sign}${fmtNumber(Math.abs(g), { maximumFractionDigits: 1 }, loc)} g`;
}

/** Grams as kilograms with up to two decimals: "12.4 kg". */
export function fmtKg(g: number, loc?: string): string {
  return `${fmtNumber(g / 1000, { maximumFractionDigits: 2 }, loc)} kg`;
}

/** Accepts "12,5", "12.5" and surrounding spaces. Empty or invalid input gives null. */
export function parseNumber(text: string): number | null {
  const s = text.trim().replace(",", ".");
  if (s === "" || !/^-?\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Price typed in whole currency units to cents; null when empty or invalid. */
export function toCents(text: string): number | null {
  const n = parseNumber(text);
  return n === null || n < 0 ? null : Math.round(n * 100);
}

export function fromCents(cents: number | null, currency = "EUR", loc?: string): string {
  if (cents === null) return "–";
  try {
    return new Intl.NumberFormat(loc, { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${fmtNumber(cents / 100, { minimumFractionDigits: 2 }, loc)} ${currency}`;
  }
}

/** Net filament on a scale reading: gross minus the empty spool, never below 0. */
export function netFromGross(gross: number, tare: number): number {
  return Math.max(0, gross - tare);
}

/** Remaining grams from a tag's weight and remaining percentage; null when either is unknown. */
export function remainingFromPercent(weight: number | null, percent: number | null): number | null {
  if (weight === null || percent === null || percent < 0) return null;
  return Math.round((weight * Math.min(100, percent)) / 100);
}

/** "#RRGGBB" in any case to lower case; null when not a colour. Input type=color needs lower case. */
export function normalizeHex(c: string | null | undefined): string | null {
  const m = c ? /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(c) : null;
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

export type ArtFinish = "gloss" | "silk" | "matte" | "cf" | "translucent";

/** Finish for the spool illustration: the stored finish, else a guess from the material name. */
export function artFinish(finish: Finish | null, material: string): ArtFinish {
  switch (finish) {
    case "matte": return "matte";
    case "silk": return "silk";
    case "carbon": return "cf";
    case "translucent": return "translucent";
    case "glossy": return "gloss";
    default: break;
  }
  const m = material.toLowerCase();
  if (m.includes("silk")) return "silk";
  if (m.includes("matte")) return "matte";
  if (/-cf\b|carbon/.test(m)) return "cf";
  return "gloss";
}

/** Where a spool is: in a printer slot, at a location, or nowhere known. */
export function placeOf(s: Pick<Spool, "inPrinter" | "location">): { kind: "printer" | "location" | "none"; text: string } {
  if (s.inPrinter) return { kind: "printer", text: `${s.inPrinter.printerName} · ${s.inPrinter.label}` };
  if (s.location) return { kind: "location", text: s.location.name };
  return { kind: "none", text: "" };
}

export interface Filters { q: string; material: string; status: StatusFilter; locationId: string }

/** Client-side filter: status "active" is sealed and open; "all" includes archived. Words in q must all match. */
export function filterSpools(list: Spool[], f: Filters): Spool[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => {
    if (f.status === "active" ? s.status !== "sealed" && s.status !== "open" : f.status === "all" ? false : s.status !== f.status) return false;
    if (f.material && s.filament.material !== f.material) return false;
    if (f.locationId === "none" ? s.location !== null : f.locationId !== "" && String(s.location?.id ?? "") !== f.locationId) return false;
    if (words.length === 0) return true;
    const hay = [s.code, s.filament.colorName, s.filament.manufacturer.name, s.filament.line, s.filament.material].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function sortSpools(list: Spool[], key: SortKey, dir: "asc" | "desc" = "asc"): Spool[] {
  const sign = dir === "asc" ? 1 : -1;
  const cmp = (a: Spool, b: Spool) =>
    key === "remaining" ? a.remaining - b.remaining
    : key === "material" ? a.filament.material.localeCompare(b.filament.material) || a.code.localeCompare(b.code)
    : a.code.localeCompare(b.code);
  return [...list].sort((a, b) => sign * cmp(a, b));
}

export interface Group { key: string; label: string; spools: Spool[]; grams: number }

/** Groups keep the order of the list inside; groups go alphabetically with "no location" last. */
export function groupSpools(list: Spool[], by: GroupBy, noLocation = "–"): Group[] {
  if (by === "none") return list.length ? [{ key: "", label: "", spools: list, grams: sum(list) }] : [];
  const map = new Map<string, Group>();
  for (const s of list) {
    const label = by === "material" ? s.filament.material : by === "brand" ? s.filament.manufacturer.name : (s.location?.name ?? noLocation);
    const key = by === "location" && !s.location ? "\uffff" : label.toLowerCase();
    const g = map.get(key) ?? { key, label, spools: [], grams: 0 };
    g.spools.push(s);
    g.grams += s.remaining;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

const sum = (l: Spool[]) => l.reduce((a, s) => a + s.remaining, 0);
