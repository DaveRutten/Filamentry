import { describe, expect, it } from "vitest";
import type { Spool } from "../inventory/types";
import { DEFAULT_LAYOUT, drawnSpans, mergeLayout, moveTile, nudgeTile, patchTile, sameLayout, serializeLayout, showTile, TILE_IDS, type TileState } from "./layout";
import { isLowSpool, lowRows, materialTotals, sealedSpools } from "./helpers";

const ids = (l: readonly TileState[]) => l.map((t) => t.id);

describe("layout merge", () => {
  it("gives the default for nothing or rubbish", () => {
    for (const v of [null, undefined, 5, "x", {}, { tiles: "no" }, []]) expect(mergeLayout(v)).toEqual(DEFAULT_LAYOUT);
    expect(mergeLayout(null)).not.toBe(DEFAULT_LAYOUT);
  });
  it("keeps a saved order, spans and visibility", () => {
    const saved = serializeLayout(patchTile(moveTile([...DEFAULT_LAYOUT], "inbox", "machine"), "sealed", { visible: true, span: 2 }));
    const back = mergeLayout(JSON.parse(JSON.stringify(saved)));
    expect(ids(back)[0]).toBe("inbox");
    expect(back.find((t) => t.id === "sealed")).toEqual({ id: "sealed", span: 2, visible: true });
  });
  it("drops unknown and repeated tiles, and repairs bad fields from the default", () => {
    const back = mergeLayout({ v: 1, tiles: [{ id: "gone", span: 1, visible: true }, { id: "low", span: 7, visible: "yes" }, { id: "low", span: 2, visible: false }, null, 3] });
    expect(ids(back)[0]).toBe("low");
    expect(back[0]).toEqual({ id: "low", span: 1, visible: true });
    expect(ids(back).filter((i) => i === "low")).toHaveLength(1);
    expect(ids(back).sort()).toEqual([...TILE_IDS].sort());
  });
  it("appends tiles that are new since the layout was saved, as the default says", () => {
    const back = mergeLayout({ v: 1, tiles: [{ id: "recent", span: 2, visible: true }] });
    expect(ids(back)).toEqual(["recent", "machine", "readouts", "low", "costs", "inbox", "material", "sealed"]);
    expect(back.find((t) => t.id === "machine")).toEqual({ id: "machine", span: 2, visible: true });
    expect(back.find((t) => t.id === "material")!.visible).toBe(false);
  });
  it("compares layouts", () => {
    expect(sameLayout(mergeLayout(null), DEFAULT_LAYOUT)).toBe(true);
    expect(sameLayout(patchTile([...DEFAULT_LAYOUT], "low", { span: 2 }), DEFAULT_LAYOUT)).toBe(false);
  });
});

describe("arranging", () => {
  it("moves a tile onto another one, forward and back", () => {
    expect(ids(moveTile([...DEFAULT_LAYOUT], "machine", "low")).slice(0, 3)).toEqual(["readouts", "low", "machine"]);
    expect(ids(moveTile([...DEFAULT_LAYOUT], "low", "machine"))[0]).toBe("low");
    expect(ids(moveTile([...DEFAULT_LAYOUT], "low", "low"))).toEqual(ids(DEFAULT_LAYOUT));
    expect(ids(moveTile([...DEFAULT_LAYOUT], "low", "nope" as never))).toEqual(ids(DEFAULT_LAYOUT));
  });
  it("nudges over shown tiles only and stops at the ends", () => {
    // material is hidden: moving 'inbox' down has nothing to swap with.
    expect(ids(nudgeTile([...DEFAULT_LAYOUT], "inbox", 1))).toEqual(ids(DEFAULT_LAYOUT));
    expect(ids(nudgeTile([...DEFAULT_LAYOUT], "machine", -1))).toEqual(ids(DEFAULT_LAYOUT));
    expect(ids(nudgeTile([...DEFAULT_LAYOUT], "readouts", -1))[0]).toBe("readouts");
    const withHiddenBetween = patchTile([...DEFAULT_LAYOUT], "low", { visible: false });
    expect(ids(nudgeTile(withHiddenBetween, "readouts", 1)).indexOf("readouts")).toBeGreaterThan(ids(withHiddenBetween).indexOf("readouts"));
  });
  it("shows a hidden tile after the last shown one", () => {
    const l = showTile([...DEFAULT_LAYOUT], "sealed");
    expect(ids(l).indexOf("sealed")).toBe(ids(l).indexOf("inbox") + 1);
    expect(l.find((t) => t.id === "sealed")!.visible).toBe(true);
    expect(showTile([...DEFAULT_LAYOUT], "nope" as never)).toEqual([...DEFAULT_LAYOUT]);
  });
});

describe("drawn spans (no hole in the grid)", () => {
  const shown = (l: TileState[]) => l.filter((t) => t.visible);
  it("leaves an even number of narrow tiles alone", () => {
    const s = drawnSpans(shown([...DEFAULT_LAYOUT]));
    expect([...s.values()]).toEqual([2, 2, 1, 1, 1, 1]);
  });
  it("draws the last narrow tile wide when their number is odd", () => {
    const s = drawnSpans(shown(showTile([...DEFAULT_LAYOUT], "sealed")));
    expect(s.get("sealed")).toBe(2);
    expect(s.get("inbox")).toBe(1);
    const one = drawnSpans(shown(patchTile(patchTile(patchTile([...DEFAULT_LAYOUT], "recent", { visible: false }), "costs", { visible: false }), "inbox", { visible: false })));
    expect(one.get("low")).toBe(2);
  });
  it("is empty for no tiles", () => {
    expect(drawnSpans([]).size).toBe(0);
  });
});

const spool = (id: string, code: string, status: Spool["status"], remaining: number, filamentId = 1, material = "PLA", net = 1000) =>
  ({ id, code, status, remaining, filament: { id: filamentId, material, netWeight: net } }) as unknown as Spool;

describe("running low", () => {
  it("follows grams and 15 % of the net weight", () => {
    expect(isLowSpool(149, 1000, 150)).toBe(true);
    expect(isLowSpool(150, 1000, 150)).toBe(false);
    expect(isLowSpool(200, 1000, 100)).toBe(false);
    expect(isLowSpool(140, 1000, 100)).toBe(true); // below 150 g = 15 %
    expect(isLowSpool(900, 1000, 1000)).toBe(true);
  });
  it("lists active spools, emptiest first, and says whether a sealed one of the same filament waits", () => {
    const list = [
      spool("a", "F-0001", "open", 80, 1),
      spool("b", "F-0002", "sealed", 1000, 1),
      spool("c", "F-0003", "open", 20, 2),
      spool("d", "F-0004", "empty", 0, 2),
      spool("e", "F-0005", "archived", 10, 3),
      spool("f", "F-0006", "sealed", 1000, 4),
    ];
    const rows = lowRows(list, 150);
    expect(rows.map((r) => [r.spool.code, r.replacement])).toEqual([["F-0003", false], ["F-0001", true]]);
  });
  it("a sealed spool is its own replacement of nothing", () => {
    expect(lowRows([spool("a", "F-0001", "sealed", 100, 1)], 150)).toEqual([{ spool: expect.anything(), replacement: false }]);
  });
});

describe("tiles from spools", () => {
  const list = [spool("a", "F-0003", "sealed", 1000, 1, "PETG"), spool("b", "F-0001", "open", 400, 2, "PLA"), spool("c", "F-0002", "open", 300, 3, "PLA"), spool("d", "F-0004", "empty", 0, 4, "ABS")];
  it("sums grams per material over active spools, most first", () => {
    expect(materialTotals(list)).toEqual([{ material: "PETG", grams: 1000 }, { material: "PLA", grams: 700 }]);
  });
  it("lists sealed spools by code", () => {
    expect(sealedSpools([...list, spool("e", "F-0000", "sealed", 1000)]).map((s) => s.code)).toEqual(["F-0000", "F-0003"]);
  });
});
