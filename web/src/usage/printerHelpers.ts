import type { RecentPrint } from "../overview/types";
import type { Summary } from "../types";

/** "00M00A123456025" -> "00M•••••••••025": the serial number is never shown in full. */
export function maskSerial(serial: string): string {
  const s = serial.trim();
  if (s.length <= 6) return "•".repeat(Math.max(s.length, 3));
  return `${s.slice(0, 3)}${"•".repeat(s.length - 6)}${s.slice(-3)}`;
}

/** Model by the first three characters of a Bambu serial number (community notes; unknown prefixes give null). */
const MODEL_BY_PREFIX: Record<string, string> = {
  "00M": "X1 Carbon",
  "00W": "X1",
  "03W": "X1E",
  "01S": "P1P",
  "01P": "P1S",
  "030": "A1 mini",
  "039": "A1",
};
export function printerModel(serial: string): string | null {
  const m = MODEL_BY_PREFIX[serial.trim().slice(0, 3).toUpperCase()];
  return m ? `Bambu Lab ${m}` : null;
}

/** True when the printer is using this slot (amsId null = the external holder). Only while the printer is online. */
export function isActiveSlot(s: Pick<Summary, "trayNowKind" | "trayNowAms" | "trayNowSlot">, amsId: number | null, slotId: number, online: boolean): boolean {
  if (!online) return false;
  if (amsId === null) return s.trayNowKind === "external";
  return s.trayNowKind === "ams" && s.trayNowAms === amsId && s.trayNowSlot === slotId;
}

/** The newest finished, failed or cancelled print of this printer; running prints do not count. */
export function lastPrintFor(printerName: string, prints: readonly RecentPrint[] | null): RecentPrint | null {
  if (!prints) return null;
  const done = prints.filter((p) => p.printerName === printerName && p.state !== "running");
  done.sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));
  return done[0] ?? null;
}

/** Grams left on a tray that has no linked spool: net weight times the reported percentage. */
export function trayGrams(weight: number | null, remain: number | null): number | null {
  if (weight === null || weight <= 0 || remain === null || remain < 0) return null;
  return Math.round((weight * Math.min(100, remain)) / 100);
}

/** Gcode states in which a print is under way. */
export const ACTIVE_STATES: ReadonlySet<string> = new Set(["RUNNING", "PREPARE", "PAUSE"]);
export const isPrintActive = (gcodeState: string | null): boolean => ACTIVE_STATES.has(gcodeState ?? "");

/** Minutes as "74 min" or "2 h 05 min"; null when unknown. */
export function fmtMinutes(min: number | null): string | null {
  if (min === null || !Number.isFinite(min) || min < 0) return null;
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
