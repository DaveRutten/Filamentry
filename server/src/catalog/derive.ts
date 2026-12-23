import type { Finish } from "../db/schema.js";

/** One filament of the SpoolmanDB compiled JSON, only the fields we read. */
export interface RawFilament {
  manufacturer: string;
  name: string;
  material: string;
  density?: number | null;
  weight?: number | null;
  spool_weight?: number | null;
  diameter?: number | null;
  color_hex?: string | null;
  color_hexes?: string[] | null;
  finish?: string | null;
  pattern?: string | null;
  translucent?: boolean | null;
}

/**
 * Compact catalogue file. `rows` hold one filament each:
 * [manufacturerIndex, line, material, colourName, "#rrggbb,#rrggbb", density, netWeight, spoolWeight, diameter, finish].
 */
export interface CatalogFile {
  version: 1;
  manufacturers: string[];
  rows: CatalogRow[];
}
export type CatalogRow = [number, string, string, string, string, number | null, number, number | null, number, Finish | null];

export interface CatalogMeta {
  source: string;
  materialsSource: string;
  fetchedAt: string;
  entries: number;
  manufacturers: number;
  license: string;
  copyright: string;
  derivation: string;
}

const HEX6 = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i;

export function normHex(v: string | null | undefined): string | null {
  const m = HEX6.exec((v ?? "").trim());
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

/** Material base, e.g. "PLA" for "PLA+" or "PLA-CF". */
export function baseMaterial(material: string): string {
  return material.trim().toUpperCase().split(/[\s+\-0-9]/)[0] ?? "";
}

/**
 * SpoolmanDB has no product line. For Bambu Lab the line follows from the colour name and finish
 * (a best-effort rule: "Jade White" is PLA Basic). Other brands get no line.
 */
export function deriveLine(manufacturer: string, material: string, name: string, finish: string | null | undefined, pattern: string | null | undefined, translucent: boolean | null | undefined): string {
  if (manufacturer.trim().toLowerCase() !== "bambu lab") return "";
  const n = name.toLowerCase();
  const base = material.trim().toUpperCase();
  if (base === "PLA") {
    if (/^matte /.test(n) || finish === "matte") return "PLA Matte";
    if (/^lite /.test(n)) return "PLA Lite";
    if (/aero/.test(n)) return "PLA Aero";
    if (/^glow /.test(n)) return "PLA Glow";
    if (/galaxy/.test(n)) return "PLA Galaxy";
    if (/sparkle/.test(n) || pattern === "sparkle") return "PLA Sparkle";
    if (/metallic/.test(n)) return "PLA Metal";
    if (/silk/.test(n)) return "PLA Silk";
    if (/marble/.test(n) || pattern === "marble") return "PLA Marble";
    if (translucent || /translucent/.test(n)) return "PLA Translucent";
    return "PLA Basic";
  }
  if (base === "PETG" && (translucent || /translucent/.test(n))) return "PETG Translucent";
  return "";
}

export function deriveFinish(r: Pick<RawFilament, "finish" | "pattern" | "translucent" | "name" | "material">): Finish | null {
  const n = r.name.toLowerCase();
  if (r.translucent || /translucent/.test(n)) return "translucent";
  if (/silk/.test(n)) return "silk";
  if (/-cf|carbon/i.test(r.material) || /carbon/.test(n)) return "carbon";
  if (r.finish === "matte") return "matte";
  if (r.finish === "glossy") return "glossy";
  if (r.pattern) return "other";
  return null;
}

/** Turns the SpoolmanDB `filaments.json` into the compact catalogue. Rows without a usable colour are dropped. */
export function deriveCatalog(raw: RawFilament[]): CatalogFile {
  const names: string[] = [];
  const index = new Map<string, number>();
  const rows: CatalogRow[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r.manufacturer !== "string" || typeof r.name !== "string" || typeof r.material !== "string") continue;
    const list = Array.isArray(r.color_hexes) && r.color_hexes.length > 0 ? r.color_hexes : [r.color_hex ?? ""];
    const colors = list.map((h) => normHex(h)).filter((h): h is string => h !== null).slice(0, 4);
    if (colors.length === 0) continue;
    let mi = index.get(r.manufacturer);
    if (mi === undefined) {
      mi = names.length;
      names.push(r.manufacturer);
      index.set(r.manufacturer, mi);
    }
    const line = deriveLine(r.manufacturer, r.material, r.name, r.finish, r.pattern, r.translucent);
    const row: CatalogRow = [
      mi,
      line,
      r.material,
      r.name,
      colors.join(","),
      r.density ?? null,
      r.weight ?? 1000,
      r.spool_weight ?? null,
      r.diameter ?? 1.75,
      deriveFinish(r),
    ];
    const key = row.join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return { version: 1, manufacturers: names, rows };
}

export const DERIVATION_NOTE =
  "Compact form of SpoolmanDB filaments.json: manufacturer, name (colour), material, hex colours, density, weight, spool_weight, diameter and finish. The product line is not in SpoolmanDB; it is derived for Bambu Lab from the colour name (best effort). Built by server/scripts/build-catalog.ts.";
