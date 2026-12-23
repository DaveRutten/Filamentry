import { fmtDuration } from "../format";
import { t, type Key } from "../i18n";
import type { RecentPrint } from "../overview/types";
import type { Summary } from "../types";

/** "00M00A123456025" -> "00M•••••••••025": the serial number is never shown in full. */
export function maskSerial(serial: string): string {
  const s = serial.trim();
  if (s.length <= 6) return "•".repeat(Math.max(s.length, 3));
  return `${s.slice(0, 3)}${"•".repeat(s.length - 6)}${s.slice(-3)}`;
}

/** Model by the first three characters of a Bambu serial number. Source: community notes, to be verified per model; unknown prefixes give null. */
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
const ACTIVE_STATES: ReadonlySet<string> = new Set(["RUNNING", "PREPARE", "PAUSE"]);
export const isPrintActive = (gcodeState: string | null): boolean => ACTIVE_STATES.has(gcodeState ?? "");

/** Minutes as "74 min" or "2 h 05 min"; null when unknown. */
export function fmtMinutes(min: number | null): string | null {
  if (min === null || !Number.isFinite(min) || min < 0) return null;
  return fmtDuration(min * 60);
}

/** Basic colour words, for a tray Filamentry does not know: the nearest by hue, lightness and saturation. */
export type BasicColour = "white" | "black" | "grey" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "brown";

export function basicColour(hex: string | null): BasicColour | null {
  const m = hex ? /^#?([0-9a-f]{6})/i.exec(hex) : null;
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l > 0.9 && s < 0.5) return "white";
  if (l < 0.12) return "black";
  if (s < 0.15) return l > 0.82 ? "white" : "grey";
  let h = 0;
  if (d !== 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 340) return l > 0.75 ? "pink" : "red";
  if (h < 45) return l < 0.35 ? "brown" : "orange";
  if (h < 70) return l < 0.3 ? "brown" : "yellow";
  if (h < 160) return "green";
  if (h < 190) return "teal";
  if (h < 255) return "blue";
  if (h < 290) return "purple";
  return "pink";
}

const COLOUR_KEY: Record<BasicColour, Key> = {
  white: "colour.white", black: "colour.black", grey: "colour.grey", red: "colour.red", orange: "colour.orange", yellow: "colour.yellow",
  green: "colour.green", teal: "colour.teal", blue: "colour.blue", purple: "colour.purple", pink: "colour.pink", brown: "colour.brown",
};

/** The colour word for a tray colour ("White"), or null when the colour is unknown. */
export function colourWord(hex: string | null): string | null {
  const c = basicColour(hex);
  return c ? t(COLOUR_KEY[c]) : null;
}
