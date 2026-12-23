import type { AmsTray } from "../bambu/parser.js";
import type { PrinterSnapshot } from "../printers/runtime.js";

/** One filled AMS slot or external spool, as offered when adding a spool "from AMS". No serial numbers or access codes. */
export interface AmsCandidate {
  printerId: string;
  printerName: string;
  /** AMS unit id; null for the external spool. */
  amsId: number | null;
  slotId: number;
  /** "AMS A3", "Ext". */
  label: string;
  external: boolean;
  trayType: string | null;
  /** "#RRGGBB" */
  color: string | null;
  /** All colours as "#RRGGBB" (dual-colour spools have several). */
  colors: string[];
  /** Bambu product line, e.g. "PETG HF". */
  subBrands: string | null;
  bambuIdx: string | null;
  /** Net weight in grams from the tag; null = unknown. */
  netWeight: number | null;
  /** 0..100; null = unknown. */
  remainPercent: number | null;
  rfid: boolean;
  trayUuid: string | null;
  tagUid: string | null;
  matchedSpoolId: string | null;
}

/** "RRGGBBAA" or "RRGGBB" to "#RRGGBB" (alpha dropped); null when it is not a colour. */
export function toHex(c: string | null | undefined): string | null {
  if (!c) return null;
  const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(c);
  return m ? `#${m[1]!.toUpperCase()}` : null;
}

/** AMS units 0..3 are A..D. Other ids (AMS HT, AMS Lite variants) are "to verify": shown by number. */
export function slotLabel(amsId: number | null, slotId: number): string {
  if (amsId === null) return "Ext";
  const unit = amsId >= 0 && amsId <= 3 ? String.fromCharCode(65 + amsId) : `#${amsId}`;
  return `AMS ${unit}${slotId + 1}`;
}

function toCandidate(snap: PrinterSnapshot, printerName: string, tray: AmsTray, amsId: number | null, matched: (uuid: string | null) => string | null): AmsCandidate {
  const main = toHex(tray.color);
  const cols = tray.cols.map(toHex).filter((c): c is string => c !== null);
  const slotId = amsId === null ? 0 : tray.id;
  return {
    printerId: snap.id,
    printerName,
    amsId,
    slotId,
    label: slotLabel(amsId, slotId),
    external: amsId === null,
    trayType: tray.trayType,
    color: main ?? cols[0] ?? null,
    colors: cols.length > 0 ? cols : main ? [main] : [],
    subBrands: tray.subBrands,
    bambuIdx: tray.trayInfoIdx,
    netWeight: tray.weight && tray.weight > 0 ? tray.weight : null,
    remainPercent: tray.remain !== null && tray.remain >= 0 ? Math.min(100, tray.remain) : null,
    rfid: tray.rfid,
    trayUuid: tray.trayUuid,
    tagUid: tray.tagUid,
    matchedSpoolId: matched(tray.trayUuid),
  };
}

/**
 * Every non-empty tray of every printer that has reported anything (last known state, also while the
 * connection is down). Order: printer, AMS unit, slot, then the external spool.
 */
export function amsCandidates(
  printers: { name: string; snapshot: PrinterSnapshot }[],
  matched: (trayUuid: string | null) => string | null,
): AmsCandidate[] {
  const out: AmsCandidate[] = [];
  // An empty external holder still reports a colour (black) but no material: only offer trays with a material.
  const filled = (t: AmsTray) => !t.empty && t.trayType !== null;
  for (const p of printers) {
    if (p.snapshot.lastMessageAt === null) continue;
    const s = p.snapshot.summary;
    for (const unit of s.ams) for (const tray of unit.trays) if (filled(tray)) out.push(toCandidate(p.snapshot, p.name, tray, unit.id, matched));
    if (s.externalSpool && filled(s.externalSpool)) out.push(toCandidate(p.snapshot, p.name, s.externalSpool, null, matched));
  }
  return out;
}
