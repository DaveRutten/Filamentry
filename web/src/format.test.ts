import { describe, expect, it } from "vitest";
import { fmtDate, fmtDuration, fmtNumber, hexColor, swatchBackground } from "./format";

describe("format", () => {
  it("formats numbers in the given locale", () => {
    expect(fmtNumber(1234.5, {}, "en")).toBe("1,234.5");
    expect(fmtNumber(1234.5, {}, "nl")).toBe("1.234,5");
    expect(fmtNumber(null)).toBe("–");
  });
  it("formats calendar dates without time zone shifts", () => {
    expect(fmtDate("2026-12-01", "en")).toBe("Dec 1, 2026");
    expect(fmtDate(null)).toBe("–");
    expect(fmtDate("soon")).toBe("soon");
  });
  it("formats durations", () => {
    expect(fmtDuration(3900, "en")).toBe("1 h 05 min");
    expect(fmtDuration(600, "en")).toBe("10 min");
  });
  it("turns tray colours into css", () => {
    expect(hexColor("FF8800FF")).toBe("#ff8800");
    expect(hexColor("nope")).toBeNull();
    expect(swatchBackground("FF0000FF", [])).toBe("#ff0000");
    expect(swatchBackground(null, ["FF0000FF", "0000FFFF"])).toBe("linear-gradient(135deg, #ff0000, #0000ff)");
    expect(swatchBackground(null, [])).toBeUndefined();
  });
});
