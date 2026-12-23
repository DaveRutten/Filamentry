import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeReport, parseSummary } from "../src/bambu/parser.js";

const load = (n: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8")) as Record<string, unknown>;

describe("parseSummary", () => {
  const s = parseSummary(load("x1c-pushall.json"));

  it("reads the print fields and normalises numeric strings", () => {
    expect(s.gcodeState).toBe("RUNNING");
    expect(s.percent).toBe(42);
    expect(s.layer).toBe(57);
    expect(s.totalLayers).toBe(180);
    expect(s.remainingTime).toBe(95);
    expect(s.subtaskName).toBe("benchy");
    expect(s.printType).toBe("local");
    expect(s.trayNow).toBe(5);
    expect(s.trayNowKind).toBe("ams");
    expect(s.trayNowAms).toBe(1);
    expect(s.trayNowSlot).toBe(1);
  });

  it("parses AMS units and trays", () => {
    expect(s.ams).toHaveLength(2);
    const u = s.ams[0]!;
    expect(u.humidity).toBe(4);
    expect(u.humidityPct).toBe(28);
    expect(s.ams[1]!.humidityPct).toBeNull();
    expect(u.temp).toBe(27.5);
    const t0 = u.trays[0]!;
    expect(t0).toMatchObject({ id: 0, trayType: "PLA", color: "FF0000FF", rfid: true, weight: 1000, diameter: 1.75, remain: 80, subBrands: "PLA Basic" });
    const t1 = u.trays[1]!;
    expect(t1.cols).toEqual(["00FF00FF", "0000FFFF"]);
    expect(t1.rfid).toBe(false);
    expect(t1.trayUuid).toBeNull();
    expect(t1.subBrands).toBeNull();
    expect(u.trays[2]!.empty).toBe(true);
    expect(u.trays[3]!.remain).toBe(55);
  });

  it("reads the external spool and firmware without serial numbers", () => {
    expect(s.externalSpool?.trayType).toBe("TPU");
    expect(s.firmware).toEqual([
      { name: "ota", swVer: "01.09.00.00", hwVer: null },
      { name: "ams/0", swVer: "00.00.06.49", hwVer: "AMS08" },
    ]);
    expect(JSON.stringify(s)).not.toContain("SECRET-SERIAL");
  });

  it("maps tray_now special values", () => {
    expect(parseSummary({ print: { tray_now: "255" } }).trayNowKind).toBe("none");
    expect(parseSummary({ print: { tray_now: 254 } }).trayNowKind).toBe("external");
    expect(parseSummary({}).trayNowKind).toBeNull();
  });
});

describe("mergeReport", () => {
  it("merges P1 style deltas without losing earlier fields", () => {
    const full = mergeReport({}, load("x1c-pushall.json"));
    const merged = mergeReport(full, load("p1s-delta.json"));
    const s = parseSummary(merged);
    expect(s.percent).toBe(43);
    expect(s.layer).toBe(58);
    expect(s.totalLayers).toBe(180);
    expect(s.subtaskName).toBe("benchy");
    expect(s.ams).toHaveLength(2);
    expect(s.ams[0]!.trays[0]!.remain).toBe(79);
    expect(s.ams[0]!.trays[0]!.trayType).toBe("PLA");
    expect(s.ams[0]!.trays[3]!.trayType).toBe("PLA");
    expect(s.firmware).toHaveLength(2);
  });
});
