/** Pure weight rules of the inventory. */

export interface Remaining {
  /** initialWeight + sum of deltas, can be negative. */
  raw: number;
  /** raw clamped to 0, what the UI shows. */
  remaining: number;
  /** True when the raw sum is below 0: the calculation ran out before the spool did. */
  needsWeighing: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeRemaining(initialWeight: number, deltaSum: number): Remaining {
  const raw = round1(initialWeight + deltaSum);
  return { raw, remaining: Math.max(0, raw), needsWeighing: raw < 0 };
}

/** Remaining as a percentage of the filament's net weight, 0..100. */
export function percentOf(remaining: number, netWeight: number): number {
  if (!(netWeight > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((remaining / netWeight) * 100)));
}

/** Empty spool weight: the filament's own, else the manufacturer's, else the default. */
export function effectiveSpoolWeight(filamentWeight: number | null, manufacturerWeight: number | null, fallback: number): number {
  return filamentWeight ?? manufacturerWeight ?? fallback;
}

/** A spool that still counts as stock: not used up, lost or given away. */
export function inStock(status: string): boolean {
  return status === "sealed" || status === "open";
}

export interface StockLimits {
  /** Fraction of the net weight below which a spool counts as low. */
  fraction: number;
  /** Grams below which a spool counts as low. */
  grams: number;
}
export const LOW_STOCK: StockLimits = { fraction: 0.15, grams: 150 };

export function isLow(remaining: number, netWeight: number, limits: StockLimits = LOW_STOCK): boolean {
  return remaining < limits.grams || remaining < netWeight * limits.fraction;
}
