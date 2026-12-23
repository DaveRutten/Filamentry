import { swatchBackground } from "../format";

/** A spool colour. Colours come from the printer's data, so they are set inline; multi-colour spools show as a split swatch. */
export function Swatch({ color, cols = [], empty = false, label }: { color: string | null; cols?: string[]; empty?: boolean; label?: string }) {
  const bg = empty ? undefined : swatchBackground(color, cols);
  return <i className={`swatch${bg ? "" : " is-empty"}`} style={bg ? { background: bg } : undefined} role="img" aria-label={label ?? (bg ? (color ?? cols.join(", ")) : "empty")} />;
}

/** 10 segments, never a smooth bar. */
export function Meter({ value, warnBelow, warn: warnProp, label }: { value: number | null; warnBelow?: number; warn?: boolean; label: string }) {
  const on = value === null || value < 0 ? 0 : Math.round(Math.min(100, value) / 10);
  const warn = warnProp ?? (value !== null && value >= 0 && warnBelow !== undefined && value < warnBelow);
  return (
    <span className={`meter${warn ? " is-warn" : ""}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < on ? "on" : undefined} />)}
    </span>
  );
}
