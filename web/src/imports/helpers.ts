import type { ImportLine } from "./types";

/** Colours to show for a line: the matched filament, else what the line says. */
export function lineColors(l: ImportLine): string[] {
  return l.filament ? l.filament.colors : l.data.colors;
}

/** Headline of a line: the colour name, or the source text for a line nothing was read from. */
export function lineTitle(l: ImportLine): string {
  const name = l.filament ? l.filament.colorName : l.data.colorName;
  return name.trim() || l.raw.split("\n")[0]?.trim() || "–";
}

/** "Bambu Lab · PLA Basic · PLA" without empty parts. */
export function lineSubtitle(l: ImportLine): string {
  const d = l.data;
  const f = l.filament;
  const parts = f ? [f.manufacturer.name, f.line, f.material] : [d.manufacturer, d.line, d.material];
  return parts.filter((p) => p && p.trim()).join(" · ");
}

/** A draft can be added when it is complete. */
export function isSelectable(l: ImportLine): boolean {
  return l.status === "draft" && l.complete;
}

/** Number of spools the chosen lines will add. */
export function spoolsToAdd(lines: ImportLine[], selected: ReadonlySet<string>): number {
  return lines.filter((l) => selected.has(l.id) && isSelectable(l)).reduce((n, l) => n + l.data.quantity, 0);
}

/** "Bambu Lab · PLA Basic · Jade White" for a catalogue entry. */
export function entryTitle(e: { manufacturer: string; line: string; material: string; colorName: string }): string {
  return [e.manufacturer, e.line || e.material, e.colorName].filter(Boolean).join(" · ");
}
