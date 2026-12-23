import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Finish } from "../db/schema.js";
import { CATALOG_SOURCE, MATERIALS_SOURCE } from "./source.js";
import { DERIVATION_NOTE, deriveCatalog, normHex, type CatalogFile, type CatalogMeta, type RawFilament } from "./derive.js";

export interface CatalogEntry {
  id: number;
  manufacturer: string;
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  density: number | null;
  netWeight: number;
  spoolWeight: number | null;
  diameter: number;
  finish: Finish | null;
}

export interface CatalogQuery {
  /** Free text: every word must occur in brand, line, material or colour name. */
  q?: string;
  brand?: string;
  material?: string;
  color?: string;
  /** "#rrggbb": nearest colours first. */
  hex?: string;
  limit?: number;
}

export interface CatalogStatus {
  entries: number;
  manufacturers: number;
  source: string;
  fetchedAt: string;
  license: string;
  copyright: string;
  /** True when the snapshot was refreshed from the source (and is kept in the data folder). */
  refreshed: boolean;
}

export class CatalogError extends Error {}

interface Indexed {
  entry: CatalogEntry;
  /** Normalised words of brand, line, material and colour name. */
  words: string[];
  brand: string;
  color: string;
  rgb: [number, number, number];
}

type FetchFn = typeof fetch;

const MAX_DOWNLOAD = 40 * 1024 * 1024;

/** Lower case, no accents, punctuation to spaces (a "+" stays: "PLA+" differs from "PLA"). */
export function norm(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

function rgbOf(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function defaultSnapshotDir(): string {
  // src/catalog -> ../../catalog/spoolmandb ; dist/catalog -> ../../catalog/spoolmandb
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "catalog", "spoolmandb");
}

/** The SpoolmanDB catalogue: the snapshot shipped with the app, or the copy refreshed into the data folder. */
export class CatalogService {
  private items: Indexed[] = [];
  private meta!: CatalogMeta;
  private refreshed = false;
  private loaded = false;

  constructor(
    private readonly dataDir: string | null = null,
    private readonly fetchImpl: FetchFn = fetch,
    private readonly snapshotDir: string = defaultSnapshotDir(),
  ) {}

  private refreshedDir(): string | null {
    return this.dataDir ? path.join(this.dataDir, "catalog") : null;
  }

  private load(): void {
    if (this.loaded) return;
    const dirs = [this.refreshedDir(), this.snapshotDir].filter((d): d is string => d !== null);
    for (const dir of dirs) {
      try {
        const file = JSON.parse(fs.readFileSync(path.join(dir, "catalog.json"), "utf8")) as CatalogFile;
        const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")) as CatalogMeta;
        this.index(file, meta, dir !== this.snapshotDir);
        return;
      } catch {
        // try the next folder
      }
    }
    // No snapshot found: the app still works, only without suggestions.
    this.index({ version: 1, manufacturers: [], rows: [] }, { source: CATALOG_SOURCE, materialsSource: MATERIALS_SOURCE, fetchedAt: "", entries: 0, manufacturers: 0, license: "MIT", copyright: "", derivation: DERIVATION_NOTE }, false);
  }

  private index(file: CatalogFile, meta: CatalogMeta, refreshed: boolean): void {
    this.items = file.rows.map((r, i) => {
      const [mi, line, material, colorName, colorsCsv, density, netWeight, spoolWeight, diameter, finish] = r;
      const manufacturer = file.manufacturers[mi] ?? "";
      const colors = colorsCsv.split(",");
      const entry: CatalogEntry = { id: i, manufacturer, line, material, colorName, colors, density, netWeight, spoolWeight, diameter, finish };
      const hay = norm(`${manufacturer} ${line} ${material} ${colorName}`);
      return { entry, words: hay.split(" "), brand: norm(manufacturer), color: norm(colorName), rgb: rgbOf(colors[0] ?? "#808080") };
    });
    this.meta = meta;
    this.refreshed = refreshed;
    this.loaded = true;
  }

  status(): CatalogStatus {
    this.load();
    return {
      entries: this.items.length,
      manufacturers: new Set(this.items.map((i) => i.entry.manufacturer)).size,
      source: this.meta.source,
      fetchedAt: this.meta.fetchedAt,
      license: this.meta.license,
      copyright: this.meta.copyright,
      refreshed: this.refreshed,
    };
  }

  /** Distinct brand names, most filaments first. */
  brands(): { name: string; count: number }[] {
    this.load();
    const counts = new Map<string, number>();
    for (const i of this.items) counts.set(i.entry.manufacturer, (counts.get(i.entry.manufacturer) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  get(id: number): CatalogEntry | null {
    this.load();
    return this.items[id]?.entry ?? null;
  }

  search(query: CatalogQuery): CatalogEntry[] {
    this.load();
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const tokens = norm(query.q ?? "").split(" ").filter(Boolean);
    const brandTokens = norm(query.brand ?? "").split(" ").filter(Boolean);
    const colorTokens = norm(query.color ?? "").split(" ").filter(Boolean);
    const material = norm(query.material ?? "");
    const hex = query.hex ? normHex(query.hex) : null;
    const target = hex ? rgbOf(hex) : null;
    const scored: { item: Indexed; score: number }[] = [];
    for (const item of this.items) {
      if (brandTokens.length && !brandTokens.every((t) => item.brand.includes(t))) continue;
      if (colorTokens.length && !colorTokens.every((t) => item.color.includes(t))) continue;
      if (material) {
        const m = norm(item.entry.material);
        if (m !== material && !m.startsWith(material + " ") && !material.startsWith(m + " ")) continue;
      }
      let score = 0;
      let ok = true;
      for (const t of tokens) {
        let best = 0;
        for (const w of item.words) {
          if (w === t) best = 3;
          else if (best < 2 && w.startsWith(t)) best = 2;
          else if (best < 1 && w.includes(t)) best = 1;
          if (best === 3) break;
        }
        if (best === 0) {
          ok = false;
          break;
        }
        score += best;
      }
      if (!ok) continue;
      if (target) {
        const d = Math.hypot(item.rgb[0] - target[0], item.rgb[1] - target[1], item.rgb[2] - target[2]);
        score -= d / 10; // nearer colours first
      }
      scored.push({ item, score });
    }
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.item.entry.diameter === 1.75) - Number(a.item.entry.diameter === 1.75) ||
        a.item.entry.colorName.length - b.item.entry.colorName.length ||
        a.item.entry.id - b.item.entry.id,
    );
    return scored.slice(0, limit).map((s) => s.item.entry);
  }

  /** Downloads the compiled catalogue again and keeps it in the data folder. Replaces the loaded data only when everything is valid. */
  async update(): Promise<CatalogStatus> {
    const dir = this.refreshedDir();
    if (!dir) throw new CatalogError("No data folder to keep the update in");
    const raw = await this.download(CATALOG_SOURCE);
    if (!Array.isArray(raw)) throw new CatalogError("The catalogue file has an unexpected format");
    const file = deriveCatalog(raw as RawFilament[]);
    if (file.rows.length < 100) throw new CatalogError("The catalogue file looks empty or damaged; the old one was kept");
    const meta: CatalogMeta = {
      source: CATALOG_SOURCE,
      materialsSource: MATERIALS_SOURCE,
      fetchedAt: new Date().toISOString(),
      entries: file.rows.length,
      manufacturers: file.manufacturers.length,
      license: "MIT",
      copyright: "Copyright (c) 2024 Donkie",
      derivation: DERIVATION_NOTE,
    };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "catalog.json.tmp"), JSON.stringify(file));
    fs.renameSync(path.join(dir, "catalog.json.tmp"), path.join(dir, "catalog.json"));
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
    this.index(file, meta, true);
    return this.status();
  }

  private async download(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(60_000), headers: { "user-agent": "Filamentry" } });
    } catch {
      throw new CatalogError("The catalogue source could not be reached");
    }
    if (!res.ok) throw new CatalogError(`The catalogue source answered HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_DOWNLOAD) throw new CatalogError("The catalogue file is unexpectedly large");
    try {
      return JSON.parse(text);
    } catch {
      throw new CatalogError("The catalogue file is not valid JSON");
    }
  }
}
