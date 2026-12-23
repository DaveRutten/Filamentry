import type { Spool } from "../inventory/types";

/** Same rule as the server: below the user's grams, or below 15 % of the net weight. */
export const LOW_FRACTION = 0.15;
export const isLowSpool = (remaining: number, netWeight: number, grams: number): boolean => remaining < grams || remaining < netWeight * LOW_FRACTION;

const active = (s: Spool) => s.status === "sealed" || s.status === "open";

export interface LowRow { spool: Spool; replacement: boolean }

/** Sealed and open spools that are running low, emptiest first. `replacement`: a sealed spool of the same filament is on the shelf. */
export function lowRows(spools: readonly Spool[], grams: number): LowRow[] {
  return spools
    .filter((s) => active(s) && isLowSpool(s.remaining, s.filament.netWeight, grams))
    .sort((a, b) => a.remaining - b.remaining || a.code.localeCompare(b.code))
    .map((spool) => ({ spool, replacement: spools.some((o) => o.id !== spool.id && o.status === "sealed" && o.filament.id === spool.filament.id) }));
}

export const sealedSpools = (spools: readonly Spool[]): Spool[] => spools.filter((s) => s.status === "sealed").sort((a, b) => a.code.localeCompare(b.code));

/** Grams left per material over sealed and open spools, most first. */
export function materialTotals(spools: readonly Spool[]): { material: string; grams: number }[] {
  const m = new Map<string, number>();
  for (const s of spools) if (active(s)) m.set(s.filament.material, (m.get(s.filament.material) ?? 0) + s.remaining);
  return [...m.entries()].map(([material, grams]) => ({ material, grams })).sort((a, b) => b.grams - a.grams || a.material.localeCompare(b.material));
}
