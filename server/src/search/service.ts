import type { Repo } from "../db/repo.js";
import type { InventoryService } from "../inventory/service.js";

export const DEFAULT_PER_GROUP = 5;
const MAX_JOBS = 2000;

export interface SearchResults {
  q: string;
  spools: { id: string; code: string; brand: string; material: string; line: string; colorName: string; colors: string[]; status: string; remaining: number; percent: number }[];
  filaments: { id: number; brand: string; material: string; line: string; colorName: string; colors: string[] }[];
  prints: { id: string; title: string; printerName: string; state: string; startedAt: number }[];
  imports: { id: string; name: string; kind: string; status: string; open: number; orderNo: string | null; createdAt: number }[];
}

const words = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
const matches = (ws: string[], ...parts: (string | null | undefined)[]): boolean => {
  const hay = parts.filter(Boolean).join(" ").toLowerCase();
  return ws.every((w) => hay.includes(w));
};

/** One search over spools, filaments, print titles and imports. Pages and settings are searched in the web app. */
export class SearchService {
  constructor(
    private readonly repo: Repo,
    private readonly inventory: InventoryService,
  ) {}

  search(q: string, limit = DEFAULT_PER_GROUP): SearchResults {
    const query = q.trim();
    const out: SearchResults = { q: query, spools: [], filaments: [], prints: [], imports: [] };
    const ws = words(query);
    if (ws.length === 0) return out;

    for (const s of this.inventory.listSpools()) {
      if (out.spools.length >= limit) break;
      if (!matches(ws, s.code, s.filament.manufacturer.name, s.filament.material, s.filament.line, s.filament.colorName)) continue;
      out.spools.push({ id: s.id, code: s.code, brand: s.filament.manufacturer.name, material: s.filament.material, line: s.filament.line, colorName: s.filament.colorName, colors: s.filament.colors, status: s.status, remaining: s.remaining, percent: s.percent });
    }
    for (const f of this.inventory.listFilaments()) {
      if (out.filaments.length >= limit) break;
      if (!matches(ws, f.manufacturer.name, f.material, f.line, f.colorName)) continue;
      out.filaments.push({ id: f.id, brand: f.manufacturer.name, material: f.material, line: f.line, colorName: f.colorName, colors: f.colors });
    }
    for (const j of this.repo.listJobs({ limit: MAX_JOBS, offset: 0 })) {
      if (out.prints.length >= limit) break;
      if (!matches(ws, j.title, j.printerName)) continue;
      out.prints.push({ id: j.id, title: j.title, printerName: j.printerName, state: j.state, startedAt: j.startedAt });
    }
    for (const imp of this.repo.listImports()) {
      if (out.imports.length >= limit) break;
      const orderNos = this.repo
        .listImportLines(imp.id)
        .map((l) => l.data.orderNo)
        .filter((o): o is string => !!o);
      const orderNo = [...new Set(orderNos)].find((o) => matches(ws, o)) ?? null;
      if (!orderNo && !matches(ws, imp.label, imp.kind)) continue;
      out.imports.push({ id: imp.id, name: imp.label || imp.kind, kind: imp.kind, status: imp.status, open: imp.counts.draft, orderNo: orderNo ?? [...new Set(orderNos)][0] ?? null, createdAt: imp.createdAt });
    }
    return out;
  }
}
