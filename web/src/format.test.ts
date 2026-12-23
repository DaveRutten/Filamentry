import { describe, expect, it } from "vitest";
import { fmtDuration, fmtNumber, hexColor, swatchBackground } from "./format";

describe("format", () => {
  it("formats numbers in the given locale", () => {
    expect(fmtNumber(1234.5, {}, "en")).toBe("1,234.5");
    expect(fmtNumber(1234.5, {}, "nl")).toBe("1.234,5");
    expect(fmtNumber(null)).toBe("–");
  });
  it("formats durations", () => {
    expect(fmtDuration(3900, "en")).toBe("1 h 05 min");
    expect(fmtDuration(600, "en")).toBe("10 min");
  });
  it("turns tray colours into css", () => {
    expect(hexColor("FF8800FF")).toBe("#ff8800");
    expect(hexColor("nope")).toBeNull();
    expect(swatchBackground("FF0000FF", [])).toBe("#ff0000");
    expect(swatchBackground(null, ["FF0000FF", "0000FFFF"])).toBe("linear-gradient(90deg, #ff0000 0% 50%, #0000ff 50% 100%)");
    expect(swatchBackground(null, [])).toBeUndefined();
  });
});
