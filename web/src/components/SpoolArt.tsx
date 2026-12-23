import { useId } from "react";
import type { ArtFinish } from "../inventory/helpers";

interface Props {
  /** 1..4 "#rrggbb" colours. */
  colors: string[];
  finish?: ArtFinish;
  /** 0..1: how much of the winding is left. */
  fill?: number;
  /** Printed on the rim when the spool is big enough. */
  brand?: string;
  size?: number;
  label?: string;
}

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
};

/** Blend hex colour a toward b by t (0..1). */
const mix = (a: string, b: string, t: number) => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, "0")}`;
};

/**
 * Spool seen from the side: winding rings with the filament colour(s), a finish (gloss, silk sheen, matte grain,
 * carbon speckle, translucent), the brand on the flange. The colour is data and is set inline; everything else reads tokens.
 */
export function SpoolArt({ colors, finish = "gloss", fill = 1, brand, size = 96, label }: Props) {
  const uid = useId().replace(/:/g, "");
  const full = 43.5;
  const hub = 16.5;
  const f = Math.max(0, Math.min(1, fill));
  const r = Math.sqrt(hub * hub + f * (full * full - hub * hub));
  const list = colors.length > 0 ? colors.slice(0, 4) : ["#8a8f98"];
  const c1 = list[0]!;
  const light = lum(c1) > 215;
  const dark = lum(c1) < 50;
  const rings: number[] = [];
  for (let rr = hub + 2; rr < r - 0.8; rr += 2.2) rings.push(rr);
  const rim = (brand ?? "").toUpperCase();

  return (
    <svg className="spool-art" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={label}>
      <defs>
        {list.length > 1 ? (
          // Dual, tri and gradient spools: colours flow into each other instead of meeting at a hard edge.
          <linearGradient id={`fill${uid}`} x1="0.05" y1="0.1" x2="0.95" y2="0.9">
            {list.map((c, i) => <stop key={i} offset={i / (list.length - 1)} stopColor={c} />)}
          </linearGradient>
        ) : finish === "silk" ? (
          // Single-colour silk: a soft tonal sweep, lighter where the light hits and deeper in the shade.
          <linearGradient id={`fill${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={mix(c1, "#ffffff", 0.28)} />
            <stop offset="0.45" stopColor={c1} />
            <stop offset="1" stopColor={mix(c1, "#000000", 0.3)} />
          </linearGradient>
        ) : (
          <radialGradient id={`fill${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="0.35" stopColor={c1} />
            <stop offset="1" stopColor={c1} stopOpacity={finish === "translucent" ? 0.75 : 1} />
          </radialGradient>
        )}
        <linearGradient id={`gloss${uid}`} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.32" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id={`silk${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0.08" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.3" stopColor="#fff" stopOpacity="0.42" />
          <stop offset="0.52" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.74" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.9" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <pattern id={`grain${uid}`} width="2.6" height="2.6" patternUnits="userSpaceOnUse">
          <circle cx="0.6" cy="0.7" r="0.35" fill="#000" fillOpacity="0.5" />
          <circle cx="1.9" cy="1.5" r="0.3" fill="#000" fillOpacity="0.35" />
          <circle cx="1.1" cy="2.3" r="0.25" fill="#fff" fillOpacity="0.25" />
        </pattern>
        <pattern id={`cf${uid}`} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
          <rect width="3" height="3" fill="transparent" />
          <rect width="1.4" height="0.5" y="0.6" fill="#000" fillOpacity="0.35" />
          <rect width="0.9" height="0.45" x="1.6" y="2" fill="#fff" fillOpacity="0.18" />
        </pattern>
        <clipPath id={`band${uid}`}><circle cx="50" cy="50" r={r} /></clipPath>
        <path id={`arc${uid}`} d="M 50 50 m -45.6 0 a 45.6 45.6 0 1 1 91.2 0" />
      </defs>

      <circle cx="50" cy="50" r="50" className="spool-flange" />
      <circle cx="50" cy="50" r="49.4" fill="none" stroke="#fff" strokeOpacity="0.07" strokeWidth="1.2" />
      {rim && size >= 90 ? (
        <text className="spool-rim" fontSize="6.6" letterSpacing="1.4">
          <textPath href={`#arc${uid}`} startOffset="50%" textAnchor="middle">{rim}</textPath>
        </text>
      ) : null}
      <circle cx="50" cy="50" r={full} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeDasharray="1.6 2.2" />

      {f > 0 ? (
        <g clipPath={`url(#band${uid})`}>
          <circle cx="50" cy="50" r={r} fill={`url(#fill${uid})`} fillOpacity={finish === "translucent" ? 0.82 : 1} />
          {rings.map((rr) => (
            <circle key={rr} cx="50" cy="50" r={rr} fill="none" stroke={dark ? "#fff" : "#000"} strokeOpacity={finish === "matte" ? 0.05 : dark ? 0.09 : 0.08} strokeWidth="0.55" />
          ))}
          {finish === "gloss" ? <circle cx="50" cy="50" r={r} fill={`url(#gloss${uid})`} /> : null}
          {finish === "translucent" ? <circle cx="50" cy="50" r={r} fill={`url(#gloss${uid})`} opacity="0.8" /> : null}
          {finish === "silk" ? <circle cx="50" cy="50" r={r} fill={`url(#silk${uid})`} /> : null}
          {finish === "matte" ? <circle cx="50" cy="50" r={r} fill={`url(#grain${uid})`} opacity="0.8" /> : null}
          {finish === "cf" ? <circle cx="50" cy="50" r={r} fill={`url(#cf${uid})`} /> : null}
        </g>
      ) : null}
      {f > 0 ? <circle cx="50" cy="50" r={r - 0.4} fill="none" stroke={light ? "rgba(0,0,0,0.3)" : dark ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.14)"} strokeWidth={light ? 1 : 0.8} /> : null}

      <circle cx="50" cy="50" r={hub} className="spool-hub" />
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <circle key={a} cx={50 + Math.cos((a * Math.PI) / 180) * 11.5} cy={50 + Math.sin((a * Math.PI) / 180) * 11.5} r="2.3" className="spool-hole" />
      ))}
      <circle cx="50" cy="50" r="6.5" className="spool-hole" />
      <circle cx="50" cy="50" r="6.5" fill="none" stroke="#000" strokeOpacity="0.12" />
    </svg>
  );
}
