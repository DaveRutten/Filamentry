import { describe, expect, it } from "vitest";
import { artFinish, filterSpools, fmtDelta, fmtGrams, fmtKg, groupSpools, netFromGross, normalizeHex, parseNumber, placeOf, remainingFromPercent, sortSpools, toCents } from "./helpers";
import type { Spool } from "./types";

let n = 0;
function spool(over: Partial<Spool> & { material?: string; brand?: string; colorName?: string } = {}): Spool {
  n++;
  const { material = "PLA", brand = "Bambu Lab", colorName = "Red", ...rest } = over;
  return {
    id: `id${n}`, code: `F-${String(n).padStart(4, "0")}`, status: "open",
    filament: { id: 1, manufacturer: { id: 1, name: brand, emptySpoolWeight: null }, line: "Basic", material, colorName, colors: ["#ff0000"], finish: null, diameter: 1.75, density: null, netWeight: 1000, spoolWeight: null, effectiveSpoolWeight: 250, bambuIdx: null, createdAt: 0 },
    location: null, initialWeight: 1000, remaining: 500, needsWeighing: false, percent: 50, tareGrams: 250, rfidUuid: null, tagUid: null,
    purchaseDate: null, priceCents: null, currency: "EUR", shop: null, orderNo: null, openedAt: null, driedAt: null, notes: null, createdAt: 0, updatedAt: 0, emptiedAt: null, inPrinter: null,
    ...rest,
  };
}

describe("weights and money", () => {
  it("formats grams, deltas and kilograms", () => {
    expect(fmtGrams(750, "en")).toBe("750 g");
    expect(fmtGrams(1234, "en")).toBe("1,234 g");
    expect(fmtGrams(null)).toBe("–");
    expect(fmtDelta(-400, "en")).toBe("−400 g");
    expect(fmtDelta(12.5, "en")).toBe("+12.5 g");
    expect(fmtDelta(0, "en")).toBe("0 g");
    expect(fmtKg(12400, "en")).toBe("12.4 kg");
    expect(fmtKg(12400, "nl")).toBe("12,4 kg");
  });
  it("parses decimal input with a comma or a dot", () => {
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber(" 7 ")).toBe(7);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("abc")).toBeNull();
    expect(toCents("21,99")).toBe(2199);
    expect(toCents("-1")).toBeNull();
  });
  it("derives net from a scale reading and remaining from a tag percentage", () => {
    expect(netFromGross(850, 250)).toBe(600);
    expect(netFromGross(200, 250)).toBe(0);
    expect(remainingFromPercent(1000, 80)).toBe(800);
    expect(remainingFromPercent(1000, -1)).toBeNull();
    expect(remainingFromPercent(null, 50)).toBeNull();
  });
});

describe("colours and finish", () => {
  it("normalises hex colours", () => {
    expect(normalizeHex("#FF8800")).toBe("#ff8800");
    expect(normalizeHex("FF8800FF")).toBe("#ff8800");
    expect(normalizeHex("red")).toBeNull();
  });
  it("picks an illustration finish", () => {
    expect(artFinish("matte", "PLA")).toBe("matte");
    expect(artFinish("carbon", "PLA")).toBe("cf");
    expect(artFinish(null, "PLA Silk")).toBe("silk");
    expect(artFinish(null, "PETG-CF")).toBe("cf");
    expect(artFinish(null, "PETG")).toBe("gloss");
  });
  it("describes where a spool is", () => {
    expect(placeOf(spool({ inPrinter: { printerId: "p", printerName: "X1C", label: "AMS A3", amsId: 0, slotId: 2, source: "rfid" } }))).toEqual({ kind: "printer", text: "X1C · AMS A3" });
    expect(placeOf(spool({ location: { id: 1, name: "Shelf", kind: "shelf" } }))).toEqual({ kind: "location", text: "Shelf" });
    expect(placeOf(spool()).kind).toBe("none");
  });
});

describe("filter, sort and group", () => {
  const list = [
    spool({ material: "PLA", colorName: "Red", remaining: 800, status: "open", location: { id: 1, name: "Shelf", kind: "shelf" } }),
    spool({ material: "PETG", brand: "Prusament", colorName: "Orange", remaining: 100, status: "sealed" }),
    spool({ material: "PLA", colorName: "Blue", remaining: 0, status: "empty" }),
    spool({ material: "PLA", colorName: "Old", remaining: 300, status: "archived" }),
  ];
  const all = { q: "", material: "", status: "all" as const, locationId: "" };

  it("filters by status; all includes archived", () => {
    expect(filterSpools(list, { ...all, status: "active" })).toHaveLength(2);
    expect(filterSpools(list, { ...all, status: "empty" })).toHaveLength(1);
    expect(filterSpools(list, { ...all, status: "archived" })).toHaveLength(1);
    expect(filterSpools(list, all)).toHaveLength(4);
  });

  it("filters by words, material and location", () => {
    const act = { ...all, status: "active" as const };
    expect(filterSpools(list, { ...act, q: "orange" })).toHaveLength(1);
    expect(filterSpools(list, { ...act, q: "prusa petg" })).toHaveLength(1);
    expect(filterSpools(list, { ...act, q: "orange red" })).toHaveLength(0);
    expect(filterSpools(list, { ...act, q: "f-000" })).toHaveLength(2);
    expect(filterSpools(list, { ...act, material: "PLA" })).toHaveLength(1);
    expect(filterSpools(list, { ...act, locationId: "1" })).toHaveLength(1);
    expect(filterSpools(list, { ...act, locationId: "none" })).toHaveLength(1);
  });

  it("sorts by code, remaining and material", () => {
    expect(sortSpools(list, "remaining").map((s) => s.remaining)).toEqual([0, 100, 300, 800]);
    expect(sortSpools(list, "remaining", "desc")[0]!.remaining).toBe(800);
    expect(sortSpools(list, "material").map((s) => s.filament.material)).toEqual(["PETG", "PLA", "PLA", "PLA"]);
    expect(sortSpools(list, "code", "desc")[0]!.code > sortSpools(list, "code")[0]!.code).toBe(true);
  });

  it("groups by material, brand and location with unassigned last", () => {
    const g = groupSpools(list, "material");
    expect(g.map((x) => [x.label, x.spools.length, x.grams])).toEqual([["PETG", 1, 100], ["PLA", 3, 1100]]);
    expect(groupSpools(list, "brand").map((x) => x.label)).toEqual(["Bambu Lab", "Prusament"]);
    const byLoc = groupSpools(list, "location", "No location");
    expect(byLoc.map((x) => x.label)).toEqual(["Shelf", "No location"]);
    expect(groupSpools(list, "none")).toHaveLength(1);
    expect(groupSpools([], "none")).toEqual([]);
  });
});
