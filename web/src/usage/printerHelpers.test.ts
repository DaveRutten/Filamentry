import { describe, expect, it } from "vitest";
import type { RecentPrint } from "../overview/types";
import { basicColour, fmtMinutes, isActiveSlot, isPrintActive, lastPrintFor, maskSerial, printerModel, trayGrams } from "./printerHelpers";

describe("maskSerial", () => {
  it("keeps the first and last three characters", () => {
    expect(maskSerial("00M00A123456025")).toBe("00M•••••••••025");
    expect(maskSerial("00M00A123456025")).not.toContain("123456");
  });
  it("hides short serials completely", () => {
    expect(maskSerial("ABC123")).toBe("••••••");
    expect(maskSerial("")).toBe("•••");
  });
});

describe("printerModel", () => {
  it("reads the model from the serial prefix", () => {
    expect(printerModel("00M00A123456025")).toBe("Bambu Lab X1 Carbon");
    expect(printerModel("01P00A000000001")).toBe("Bambu Lab P1S");
  });
  it("gives null for an unknown prefix", () => {
    expect(printerModel("ZZZ0000")).toBeNull();
  });
});

describe("isActiveSlot", () => {
  const ams = { trayNowKind: "ams" as const, trayNowAms: 0, trayNowSlot: 2 };
  it("matches the tray in use", () => {
    expect(isActiveSlot(ams, 0, 2, true)).toBe(true);
    expect(isActiveSlot(ams, 0, 1, true)).toBe(false);
    expect(isActiveSlot(ams, 1, 2, true)).toBe(false);
    expect(isActiveSlot(ams, null, 0, true)).toBe(false);
  });
  it("handles the external holder and offline printers", () => {
    expect(isActiveSlot({ trayNowKind: "external", trayNowAms: null, trayNowSlot: null }, null, 0, true)).toBe(true);
    expect(isActiveSlot(ams, 0, 2, false)).toBe(false);
    expect(isActiveSlot({ trayNowKind: "none", trayNowAms: null, trayNowSlot: null }, 0, 0, true)).toBe(false);
  });
});

const p = (o: Partial<RecentPrint>): RecentPrint => ({ id: "x", title: "t", printerName: "X1C", state: "finished", startedAt: 1, endedAt: 2, grams: 10, costCents: null, swatches: [], ...o });

describe("lastPrintFor", () => {
  it("picks the newest finished print of that printer", () => {
    const r = lastPrintFor("X1C", [p({ id: "a", endedAt: 10 }), p({ id: "b", endedAt: 30 }), p({ id: "c", printerName: "P1S", endedAt: 99 }), p({ id: "d", state: "running", endedAt: null, startedAt: 100 })]);
    expect(r?.id).toBe("b");
  });
  it("returns null without prints", () => {
    expect(lastPrintFor("X1C", null)).toBeNull();
    expect(lastPrintFor("X1C", [])).toBeNull();
  });
});

describe("trayGrams", () => {
  it("scales the net weight by the percentage", () => {
    expect(trayGrams(1000, 46)).toBe(460);
  });
  it("is null when unknown", () => {
    expect(trayGrams(1000, -1)).toBeNull();
    expect(trayGrams(null, 50)).toBeNull();
  });
});

describe("fmtMinutes", () => {
  it("formats minutes and hours", () => {
    expect(fmtMinutes(60)).toBe("1 h 00 min");
    expect(fmtMinutes(45)).toBe("45 min");
    expect(fmtMinutes(125)).toBe("2 h 05 min");
  });
  it("is null when unknown", () => {
    expect(fmtMinutes(null)).toBeNull();
    expect(fmtMinutes(-1)).toBeNull();
  });
});

describe("isPrintActive", () => {
  it("counts running, preparing and paused", () => {
    expect(isPrintActive("RUNNING")).toBe(true);
    expect(isPrintActive("PAUSE")).toBe(true);
    expect(isPrintActive("FINISH")).toBe(false);
    expect(isPrintActive(null)).toBe(false);
  });
});

describe("basicColour", () => {
  it("names the plain colour of a tray hex", () => {
    expect(basicColour("FFFFFFFF")).toBe("white");
    expect(basicColour("#000000")).toBe("black");
    expect(basicColour("8E9089FF")).toBe("grey");
    expect(basicColour("F72323FF")).toBe("red");
    expect(basicColour("0A2CA5")).toBe("blue");
    expect(basicColour("FFE133")).toBe("yellow");
  });
  it("gives nothing for a missing or broken colour", () => {
    expect(basicColour(null)).toBeNull();
    expect(basicColour("zz")).toBeNull();
  });
});
