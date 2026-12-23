export type Finish = "glossy" | "matte" | "silk" | "carbon" | "translucent" | "other";
export type SpoolStatus = "sealed" | "open" | "empty" | "archived";
export type LocationKind = "shelf" | "drybox" | "other";
export type EventKind = "created" | "weighed" | "adjusted" | "used" | "emptied" | "restored" | "moved" | "opened" | "dried";

export interface Manufacturer { id: number; name: string; emptySpoolWeight: number | null }

export interface Filament {
  id: number;
  manufacturer: Manufacturer;
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  finish: Finish | null;
  diameter: number;
  density: number | null;
  netWeight: number;
  spoolWeight: number | null;
  effectiveSpoolWeight: number;
  bambuIdx: string | null;
  createdAt: number;
}

export interface Location { id: number; name: string; kind: LocationKind; sort: number; createdAt: number; spoolCount: number }

export interface InPrinter { printerId: string; printerName: string; label: string; amsId: number | null; slotId: number; source: "rfid" | "manual" | "suggestion-confirmed" }

export interface Spool {
  id: string;
  code: string;
  status: SpoolStatus;
  filament: Filament;
  location: { id: number; name: string; kind: LocationKind } | null;
  initialWeight: number;
  remaining: number;
  needsWeighing: boolean;
  percent: number;
  tareGrams: number;
  rfidUuid: string | null;
  tagUid: string | null;
  purchaseDate: string | null;
  priceCents: number | null;
  currency: string;
  shop: string | null;
  orderNo: string | null;
  openedAt: number | null;
  driedAt: number | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
  emptiedAt: number | null;
  inPrinter: InPrinter | null;
}

export interface SpoolEvent { id: number; at: number; kind: EventKind; deltaGrams: number; grossMeasured: number | null; note: string | null; source: "manual" | "import" | "printer" }
export interface SpoolDetail extends Spool { events: SpoolEvent[] }

export interface InventorySummary {
  counts: Record<SpoolStatus, number>;
  activeSpools: number;
  totalRemainingGrams: number;
  totalRemainingKg: number;
  lowStock: number;
}

export interface AmsCandidate {
  printerId: string; printerName: string; amsId: number | null; slotId: number; label: string; external: boolean;
  trayType: string | null; color: string | null; colors: string[]; subBrands: string | null; bambuIdx: string | null;
  netWeight: number | null; remainPercent: number | null; rfid: boolean; trayUuid: string | null; tagUid: string | null;
  matchedSpoolId: string | null;
}
