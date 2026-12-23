import { useId, useMemo } from "react";
import { t } from "../i18n";

const PITCH = 4.6;
const OUTER = 184 + 16 * PITCH;

/** One Archimedean spiral from the hub out to the rim, like filament wound on a spool. */
function spiralPath(): { d: string; len: number } {
  const turns = 16;
  const steps = turns * 90;
  let d = "";
  let len = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= steps; i++) {
    const th = -turns * 2 * Math.PI + (i / steps) * turns * 2 * Math.PI;
    const r = OUTER + (th / (2 * Math.PI)) * PITCH;
    const x = 300 + r * Math.cos(th);
    const y = 300 + r * Math.sin(th);
    if (i) len += Math.hypot(x - px, y - py);
    d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    px = x;
    py = y;
  }
  return { d, len: Math.ceil(len) };
}

/** The decorative spool behind the sign-in card. Purely visual. */
export function LoginSpool() {
  const id = useId().replace(/:/g, "");
  const spiral = useMemo(spiralPath, []);
  const rimText = t("login.rim").repeat(3);
  return (
    <svg viewBox="0 0 600 600" className="login-svg" aria-hidden="true" focusable="false">
      <defs>
        <path id={`${id}-rim`} d="M300 300 m-271 0 a271 271 0 1 1 542 0 a271 271 0 1 1 -542 0" />
        <radialGradient id={`${id}-grad`} cx="300" cy="300" r={OUTER} gradientUnits="userSpaceOnUse">
          <stop offset="0.7" style={{ stopColor: "color-mix(in srgb, var(--accent) 78%, #000)" }} />
          <stop offset="0.88" style={{ stopColor: "var(--accent)" }} />
          <stop offset="1" style={{ stopColor: "color-mix(in srgb, var(--accent) 86%, #fff)" }} />
        </radialGradient>
      </defs>
      <circle cx="300" cy="300" r="296" className="lg-flange" />
      <g className="lg-rimtext">
        <text><textPath href={`#${id}-rim`}>{rimText}</textPath></text>
      </g>
      <circle cx="300" cy="300" r="262" className="lg-flange-rim" />
      <path d={spiral.d} className="lg-spiral" stroke={`url(#${id}-grad)`} style={{ ["--len" as string]: spiral.len }} />
      <circle cx="300" cy="300" r="180" className="lg-hub" />
      <circle cx="300" cy="300" r="170" className="lg-hub-rim" />
    </svg>
  );
}
