import { baseMaterial } from "../catalog/derive.js";
import { norm } from "../catalog/service.js";

export interface MatchShape {
  manufacturer: string;
  line: string;
  material: string;
  colorName: string;
}

/** At or above this a catalogue entry is treated as the same product. */
export const STRONG_MATCH = 85;
/** At or above this an existing filament is picked automatically. */
export const EXACT_MATCH = 90;
/** Below this a candidate is not worth showing. */
export const MIN_MATCH = 50;

const stripCodes = (s: string) => norm(s.replace(/[([][^)\]]*[)\]]/g, " "));

/** 0..100: brand 40, material 20, colour 30 (20 when one contains the other), product line 10 (5 when one is empty). */
export function scoreMatch(want: MatchShape, have: MatchShape): number {
  let score = 0;
  const wb = norm(want.manufacturer);
  const hb = norm(have.manufacturer);
  if (wb && wb === hb) score += 40;
  else if (wb && hb && (wb.includes(hb) || hb.includes(wb))) score += 25;

  const wm = norm(want.material);
  const hm = norm(have.material);
  if (wm && wm === hm) score += 20;
  else if (wm && hm && baseMaterial(want.material) === baseMaterial(have.material)) score += 10;

  const wc = stripCodes(want.colorName);
  const hc = stripCodes(have.colorName);
  if (wc && wc === hc) score += 30;
  else if (wc.length >= 3 && hc.length >= 3 && (wc.includes(hc) || hc.includes(wc))) score += 20;

  const wl = norm(want.line);
  const hl = norm(have.line);
  if (!wl || !hl) score += 5;
  else if (wl === hl) score += 10;
  return score;
}
