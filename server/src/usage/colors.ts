/** Colour distance and material families, used to suggest which inventory spool is in a slot. */

export type Lab = [number, number, number];

/** "#RRGGBB" (any case) to CIE L*a*b* (D65). Null when it is not a colour. */
export function hexToLab(hex: string | null | undefined): Lab | null {
  const m = hex ? /^#?([0-9a-fA-F]{6})/.exec(hex) : null;
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((n >> 16) & 255);
  const g = lin((n >> 8) & 255);
  const b = lin(n & 255);
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE76 colour difference. About 2 is barely visible, 10 clearly a shade apart, 50 a different colour. */
export function deltaE(a: string | null | undefined, b: string | null | undefined): number | null {
  const la = hexToLab(a);
  const lb = hexToLab(b);
  if (!la || !lb) return null;
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

/** Smallest difference between any colour of one list and any of the other; null when either has no valid colour. */
export function minDeltaE(a: string[], b: string[]): number | null {
  let best: number | null = null;
  for (const x of a) {
    for (const y of b) {
      const d = deltaE(x, y);
      if (d !== null && (best === null || d < best)) best = d;
    }
  }
  return best;
}

/**
 * "PLA Matte" and "PLA-CF" are PLA, "PETG HF" is PETG: the leading letters before a space or dash.
 * Upper case; empty for an empty name. To verify against the materials people really type.
 */
export function materialFamily(material: string | null | undefined): string {
  const m = /^[A-Za-z]+/.exec((material ?? "").trim());
  return m ? m[0].toUpperCase() : "";
}
