import { hexColor } from "../format";
import type { Job, SpoolBrief } from "./types";

/** "RRGGBBAA" from a slicer or tray to "#rrggbb"; null when unusable. */
export const trayHex = (c: string | null | undefined): string | null => hexColor(c);

/** Finish guess for the small spool picture of a brief. */
export function briefFinish(s: Pick<SpoolBrief, "finish" | "material">): "gloss" | "silk" | "matte" | "cf" | "translucent" {
  switch (s.finish) {
    case "matte": return "matte";
    case "silk": return "silk";
    case "carbon": return "cf";
    case "translucent": return "translucent";
    case "glossy": return "gloss";
    default: break;
  }
  const m = s.material.toLowerCase();
  return m.includes("silk") ? "silk" : m.includes("matte") ? "matte" : /-cf\b|carbon/.test(m) ? "cf" : "gloss";
}

/** A job that wants the owner's attention: a row without a spool, or usage nobody has filled in. */
export function needsAttention(j: Job): boolean {
  return (j.usageStatus !== "skipped" && j.unassigned > 0) || j.usageStatus === "unknown";
}
