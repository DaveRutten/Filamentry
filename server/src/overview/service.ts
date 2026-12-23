import type { PrintJobRow, PrintUsageRow, Repo, SpoolJoined } from "../db/repo.js";
import { computeRemaining, inStock } from "../inventory/weights.js";

/** Cents and grams are plain numbers: the currency is the viewer's choice and nothing is converted. */
export interface Costs {
  /** "2026-12": the calendar month these figures are about (server time). */
  month: string;
  /** Purchase price of the spools bought this month (purchase date in this month). */
  spentCents: number;
  /** Spools bought this month that have a price. */
  spentSpools: number;
  /** What is left on the sealed and open spools: price × remaining / net weight. */
  valueCents: number;
  /** Booked print usage this month, in grams. */
  usedGrams: number;
  /** Prints this month whose filament cost is known. */
  costedPrints: number;
  /** Average filament cost of those prints; null when there are none. */
  avgPrintCents: number | null;
  /** Sealed and open spools without a purchase price (not in the figures above). */
  spoolsWithoutPrice: number;
}

export interface RecentPrint {
  id: string;
  title: string;
  printerName: string;
  state: string;
  startedAt: number;
  endedAt: number | null;
  /** Grams used (usage rows, else the slicer total); null when unknown. */
  grams: number | null;
  /** Filament cost in cents; null when a spool used has no price or no spool is known. */
  costCents: number | null;
  /** One colour list per slot used, for the swatches. */
  swatches: string[][];
  /** What each slot used: the spool's colour name, or the slicer material when no spool is known. */
  slots: RecentPrintSlot[];
}

export interface RecentPrintSlot {
  amsId: number | null;
  slotId: number;
  name: string;
  colors: string[];
  grams: number | null;
  spoolCode: string | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "2026-12" for a time, in server local time. */
export function monthKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** [start, end) of the month a time falls in. */
export function monthRange(ms: number): { from: number; to: number } {
  const d = new Date(ms);
  return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() };
}

/** Price of one gram of a spool in cents (price over the net weight of the filament); null without a price. */
export function centsPerGram(priceCents: number | null, netWeight: number): number | null {
  if (priceCents === null || !(netWeight > 0)) return null;
  return priceCents / netWeight;
}

/**
 * Filament cost of one print in cents. Null when there is nothing to count, or when a slot that used filament has no priced spool
 * (a partial sum would read as a real cost).
 */
export function printCostCents(rows: { grams: number | null; perGram: number | null }[]): number | null {
  const used = rows.filter((r) => r.grams !== null && r.grams > 0);
  if (used.length === 0) return null;
  let sum = 0;
  for (const r of used) {
    if (r.perGram === null) return null;
    sum += r.grams! * r.perGram;
  }
  return Math.round(sum);
}

export class OverviewService {
  constructor(
    private readonly repo: Repo,
    private readonly now: () => number = Date.now,
  ) {}

  private spoolMap(): Map<string, SpoolJoined> {
    return new Map(this.repo.listSpools().map((j) => [j.spool.id, j]));
  }

  private costRows(usage: PrintUsageRow[], spools: Map<string, SpoolJoined>) {
    return usage.map((u) => {
      const j = u.spoolId ? spools.get(u.spoolId) : undefined;
      return { grams: u.grams, perGram: j ? centsPerGram(j.spool.priceCents, j.filament.netWeight) : null };
    });
  }

  costs(): Costs {
    const now = this.now();
    const month = monthKey(now);
    const range = monthRange(now);
    const spools = this.spoolMap();

    let spentCents = 0;
    let spentSpools = 0;
    let value = 0;
    let withoutPrice = 0;
    for (const j of spools.values()) {
      const { priceCents, purchaseDate, status } = j.spool;
      if (priceCents !== null && purchaseDate !== null && purchaseDate.startsWith(month)) {
        spentCents += priceCents;
        spentSpools++;
      }
      if (!inStock(status)) continue;
      if (priceCents === null) {
        withoutPrice++;
        continue;
      }
      const { remaining } = computeRemaining(j.spool.initialWeight, j.deltaSum);
      value += priceCents * Math.min(1, remaining / Math.max(1, j.filament.netWeight));
    }

    const jobs = this.repo.listJobsBetween(range.from, range.to);
    const usageByJob = new Map<string, PrintUsageRow[]>();
    for (const u of this.repo.listUsage(jobs.map((x) => x.id))) {
      if (!u.booked) continue;
      const list = usageByJob.get(u.jobId) ?? [];
      list.push(u);
      usageByJob.set(u.jobId, list);
    }
    let used = 0;
    let costTotal = 0;
    let costed = 0;
    for (const job of jobs) {
      const rows = usageByJob.get(job.id) ?? [];
      for (const u of rows) used += u.grams ?? 0;
      const cost = printCostCents(this.costRows(rows, spools));
      if (cost !== null) {
        costTotal += cost;
        costed++;
      }
    }

    return {
      month,
      spentCents,
      spentSpools,
      valueCents: Math.round(value),
      usedGrams: round1(used),
      costedPrints: costed,
      avgPrintCents: costed > 0 ? Math.round(costTotal / costed) : null,
      spoolsWithoutPrice: withoutPrice,
    };
  }

  /** The last finished, failed or cancelled prints, newest first, with grams and cost. */
  recentPrints(limit: number): RecentPrint[] {
    const spools = this.spoolMap();
    const jobs: PrintJobRow[] = [];
    for (let offset = 0; jobs.length < limit; offset += 50) {
      const page = this.repo.listJobs({ limit: 50, offset });
      if (page.length === 0) break;
      for (const j of page) if (j.state !== "running" && jobs.length < limit) jobs.push(j);
    }
    const usage = this.repo.listUsage(jobs.map((j) => j.id));
    return jobs.map((job) => {
      const rows = usage.filter((u) => u.jobId === job.id);
      const known = rows.filter((u) => u.grams !== null);
      const grams = known.length > 0 ? round1(known.reduce((s, u) => s + (u.grams ?? 0), 0)) : job.totalGrams !== null ? round1(job.totalGrams) : null;
      const swatches: string[][] = [];
      const slots: RecentPrintSlot[] = rows.map((u) => {
        const sp = u.spoolId ? spools.get(u.spoolId) : undefined;
        return {
          amsId: u.amsId,
          slotId: u.slotId,
          name: sp ? sp.filament.colorName : (u.material ?? "–"),
          colors: sp ? sp.filament.colors : u.color ? [u.color] : [],
          grams: u.grams === null ? null : round1(u.grams),
          spoolCode: sp ? sp.spool.code : null,
        };
      });
      for (const u of rows) {
        const sp = u.spoolId ? spools.get(u.spoolId) : undefined;
        const cols = sp ? sp.filament.colors : u.color ? [u.color] : [];
        if (cols.length > 0) swatches.push(cols);
      }
      return {
        id: job.id,
        title: job.title,
        printerName: job.printerName,
        state: job.state,
        startedAt: job.startedAt,
        endedAt: job.endedAt,
        grams,
        costCents: printCostCents(this.costRows(rows, spools)),
        swatches: swatches.slice(0, 4),
        slots,
      };
    });
  }
}
