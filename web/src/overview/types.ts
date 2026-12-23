/** What /api/overview/costs and /api/overview/recent-prints return. Amounts are cents in the user's currency; nothing is converted. */
export interface Costs {
  month: string;
  spentCents: number;
  spentSpools: number;
  valueCents: number;
  usedGrams: number;
  costedPrints: number;
  avgPrintCents: number | null;
  spoolsWithoutPrice: number;
}

export interface RecentPrint {
  id: string;
  title: string;
  printerName: string;
  state: "running" | "finished" | "failed" | "cancelled" | "unknown";
  startedAt: number;
  endedAt: number | null;
  grams: number | null;
  costCents: number | null;
  swatches: string[][];
  slots?: { amsId: number | null; slotId: number; name: string; colors: string[]; grams: number | null; spoolCode: string | null }[];
}
