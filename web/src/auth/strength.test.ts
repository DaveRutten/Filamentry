import { describe, expect, it } from "vitest";
import { describeAgent, initials, passwordStrength } from "./strength";

describe("passwordStrength", () => {
  it("is 0 below the minimum length", () => {
    expect(passwordStrength("short")).toBe(0);
    expect(passwordStrength("123456789")).toBe(0);
  });
  it("treats repeats, common words and the user name as weak", () => {
    expect(passwordStrength("aaaaaaaaaaaa")).toBe(1);
    expect(passwordStrength("password12345")).toBe(1);
    expect(passwordStrength("dave-is-here-now", "dave")).toBe(1);
  });
  it("rewards length and variety", () => {
    expect(passwordStrength("quite long one")).toBeGreaterThanOrEqual(2);
    expect(passwordStrength("correct horse battery staple")).toBe(4);
    expect(passwordStrength("Tr0ub4dor&3xK!zQ9")).toBeGreaterThanOrEqual(3);
  });
});

describe("initials", () => {
  it("takes first and last name", () => {
    expect(initials("Dave Rutten")).toBe("DR");
    expect(initials("dave")).toBe("D");
    expect(initials("  Mary Ann van der Berg ")).toBe("MB");
    expect(initials("")).toBe("?");
  });
});

describe("describeAgent", () => {
  it("names browser and system", () => {
    expect(describeAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0")).toEqual({ browser: "Edge", os: "Windows" });
    expect(describeAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17 Mobile Safari/604")).toEqual({ browser: "Safari", os: "iOS" });
    expect(describeAgent("curl/8")).toEqual({ browser: "", os: "" });
  });
});
