import type { Filament, Finish, Spool } from "../inventory/types";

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

export interface CatalogStatus {
  entries: number;
  manufacturers: number;
  source: string;
  fetchedAt: string;
  license: string;
  copyright: string;
  refreshed: boolean;
}

export type ImportKind = "csv" | "spoolman" | "text";
export type ImportStatus = "open" | "done" | "discarded";
export type LineStatus = "draft" | "confirmed" | "discarded";

export interface ImportSummary {
  id: string;
  kind: ImportKind;
  label: string;
  status: ImportStatus;
  ignored: number;
  note: string | null;
  createdAt: number;
  counts: Record<LineStatus, number>;
}

export interface LineData {
  manufacturer: string;
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  finish: Finish | null;
  diameter: number | null;
  density: number | null;
  netWeight: number | null;
  spoolWeight: number | null;
  quantity: number;
  remaining: number | null;
  priceCents: number | null;
  currency: string;
  locationName: string | null;
  purchaseDate: string | null;
  shop: string | null;
  orderNo: string | null;
  notes: string | null;
  archived: boolean;
  catalogLabel: string | null;
}

export interface ImportLine {
  id: string;
  position: number;
  status: LineStatus;
  confidence: "sure" | "check";
  raw: string;
  data: LineData;
  issues: string[];
  matchFilamentId: number | null;
  filament: Filament | null;
  locationId: number | null;
  spoolIds: string[];
  complete: boolean;
}

export interface LinePatch {
  data?: Partial<LineData>;
  matchFilamentId?: number | null;
  locationId?: number | null;
  catalogId?: number;
  discarded?: boolean;
}

export interface MatchCandidates {
  filaments: { filament: Filament; score: number }[];
  catalog: { catalogId: number; entry: CatalogEntry; score: number }[];
}

export interface ConfirmResult {
  created: Spool[];
  failed: { lineId: string; error: string }[];
  skipped: number;
}
