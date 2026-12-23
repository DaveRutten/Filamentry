import type { Finish, SpoolStatus } from "../inventory/types";

export interface SpoolBrief {
  id: string; code: string; status: SpoolStatus; manufacturer: string; line: string; material: string; colorName: string;
  colors: string[]; finish: Finish | null; netWeight: number; remaining: number; percent: number; needsWeighing: boolean;
}
export interface Suggestion { spool: SpoolBrief; distance: number }
export interface EarlierUsage { usageId: number; jobId: string; title: string; endedAt: number | null; grams: number | null }

export interface SlotView {
  printerId: string; printerName: string; amsId: number | null; slotId: number; label: string; external: boolean;
  active: boolean; empty: boolean;
  tray: { trayType: string | null; subBrands: string | null; color: string | null; colors: string[]; remainPercent: number | null; netWeight: number | null; rfid: boolean } | null;
  assignment: { id: number; spoolId: string; source: "rfid" | "manual" | "suggestion-confirmed"; assignedAt: number } | null;
  spool: SpoolBrief | null;
  suggestions: Suggestion[];
  exactMatchSpoolId: string | null;
}
export interface AssignResult extends SlotView { earlier: EarlierUsage[] }

export type JobState = "running" | "finished" | "failed" | "cancelled" | "unknown";
export type UsageStatus = "pending" | "booked" | "unknown" | "not_booked" | "skipped";
export interface UsageRow {
  id: number; amsId: number | null; slotId: number; label: string; material: string | null; color: string | null;
  grams: number | null; method: "slicer" | "slicer-scaled" | "gcode" | "manual"; estimated: boolean; booked: boolean; spool: SpoolBrief | null;
}
export interface Job {
  id: string; printerId: string | null; printerName: string; title: string; startedAt: number; endedAt: number | null;
  durationSeconds: number | null; state: JobState; percent: number | null; layer: number | null; totalLayers: number | null;
  source: "live" | "backfill"; usageStatus: UsageStatus; totalGrams: number | null; estimated: boolean; unassigned: number; usage: UsageRow[];
}
export interface ImportResult { imported: number; skipped: number; resolved: number; seen: number }
