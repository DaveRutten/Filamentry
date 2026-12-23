import { describe, expect, it } from "vitest";
import { firmwareRows } from "./firmware";

describe("firmwareRows", () => {
  it("names the modules an X1C with an AMS 2 Pro reports, printer first", () => {
    const rows = firmwareRows([
      { name: "ap", swVer: "00.00.86.34", hwVer: "AP05" },
      { name: "n3f/0", swVer: "02.00.19.68", hwVer: "N3F05" },
      { name: "ota", swVer: "01.12.01.00", hwVer: "N/A" },
      { name: "mc-sub", swVer: "00.00.33.23", hwVer: "N/A" },
      { name: "th", swVer: "00.00.07.15", hwVer: "TH09" },
      { name: "mc", swVer: "00.00.33.23", hwVer: "MC07" },
    ]);
    expect(rows.map((r) => r.part)).toEqual(["printer", "ams", "toolhead", "motion", "motionSub", "board"]);
    expect(rows[0]).toMatchObject({ version: "01.12.01.00", hardware: null });
    expect(rows[1]).toMatchObject({ unit: "AMS 2 Pro A", hardware: "N3F05" });
  });

  it("keeps unknown modules under their own name and skips empty names", () => {
    const rows = firmwareRows([{ name: "xyz", swVer: "", hwVer: null }, { name: " ", swVer: "1", hwVer: null }, { name: "ams/1", swVer: "1", hwVer: null }]);
    expect(rows).toEqual([
      { part: "ams", unit: "AMS B", raw: "ams/1", version: "1", hardware: null },
      { part: "other", unit: null, raw: "xyz", version: null, hardware: null },
    ]);
  });
});
