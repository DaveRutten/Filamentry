import { describe, expect, it } from "vitest";
import { entryTitle, isSelectable, lineColors, lineSubtitle, lineTitle, spoolsToAdd } from "./helpers";
import type { ImportLine, LineData } from "./types";

const data: LineData = {
  manufacturer: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName: "Jade White", colors: ["#e8eae6"], finish: null, diameter: null, density: null,
  netWeight: 1000, spoolWeight: null, quantity: 2, remaining: null, priceCents: 1999, currency: "EUR", locationName: null, purchaseDate: null, shop: null,
  orderNo: null, notes: null, archived: false, catalogLabel: null,
};
const line = (over: Partial<ImportLine> = {}): ImportLine => ({
  id: "a", position: 0, status: "draft", confidence: "sure", raw: "PLA Basic Jade White", data, issues: [], matchFilamentId: null, filament: null, locationId: null, spoolIds: [], complete: true, ...over,
});

describe("import line helpers", () => {
  it("titles a line by colour name, or by the source text when nothing was read", () => {
    expect(lineTitle(line())).toBe("Jade White");
    expect(lineTitle(line({ data: { ...data, colorName: "" }, raw: "Mystery spool 1kg\nsecond" }))).toBe("Mystery spool 1kg");
    expect(lineSubtitle(line())).toBe("Bambu Lab · PLA Basic · PLA");
    expect(lineSubtitle(line({ data: { ...data, manufacturer: "", line: "" } }))).toBe("PLA");
    expect(lineColors(line())).toEqual(["#e8eae6"]);
  });

  it("counts the spools of selected, complete drafts only", () => {
    const lines = [line({ id: "a" }), line({ id: "b", complete: false }), line({ id: "c", status: "confirmed" }), line({ id: "d", data: { ...data, quantity: 3 } })];
    expect(isSelectable(lines[1]!)).toBe(false);
    expect(isSelectable(lines[2]!)).toBe(false);
    expect(spoolsToAdd(lines, new Set(["a", "b", "c", "d"]))).toBe(5);
    expect(spoolsToAdd(lines, new Set())).toBe(0);
  });

  it("names a catalogue entry", () => {
    expect(entryTitle({ manufacturer: "Prusament", line: "", material: "PETG", colorName: "Orange" })).toBe("Prusament · PETG · Orange");
  });
});
