import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CatalogError, CatalogService } from "../src/catalog/service.js";
import { deriveCatalog, deriveLine, normHex } from "../src/catalog/derive.js";
import { tmpDir } from "./helpers.js";

const catalog = new CatalogService(null);

describe("catalogue snapshot", () => {
  it("ships with the SpoolmanDB snapshot and its licence", () => {
    const s = catalog.status();
    expect(s.entries).toBeGreaterThan(5000);
    expect(s.manufacturers).toBeGreaterThan(50);
    expect(s.source).toBe("https://donkie.github.io/SpoolmanDB/filaments.json");
    expect(s.license).toBe("MIT");
    expect(s.refreshed).toBe(false);
    const dir = path.resolve(import.meta.dirname, "..", "catalog", "spoolmandb");
    expect(fs.readFileSync(path.join(dir, "LICENSE"), "utf8")).toContain("MIT License");
  });

  it("finds 'bambu pla basic jade' and returns everything the form needs", () => {
    const [first] = catalog.search({ q: "bambu pla basic jade" });
    expect(first).toMatchObject({ manufacturer: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName: "Jade White", diameter: 1.75, netWeight: 1000, spoolWeight: 250 });
    expect(first!.colors).toHaveLength(1);
    expect(first!.density).toBeCloseTo(1.24);
  });

  it("filters by brand, material and colour name, ignoring case and accents", () => {
    const r = catalog.search({ brand: "BAMBU", material: "petg", color: "black", limit: 50 });
    expect(r.length).toBeGreaterThan(0);
    for (const e of r) {
      expect(e.manufacturer).toBe("Bambu Lab");
      expect(e.material.toUpperCase().startsWith("PETG")).toBe(true);
      expect(e.colorName.toLowerCase()).toContain("black");
    }
  });

  it("returns nothing when a word matches nothing, and respects the limit", () => {
    expect(catalog.search({ q: "bambu zzzzqqq" })).toEqual([]);
    expect(catalog.search({ q: "pla", limit: 3 })).toHaveLength(3);
  });

  it("finds the nearest colours for a hex value", () => {
    const [near] = catalog.search({ hex: "#000000", brand: "bambu", material: "PLA", limit: 5 });
    expect(near!.colors[0]).toBe("#000000");
  });

  it("lists brands, most filaments first", () => {
    const brands = catalog.brands();
    expect(brands.length).toBe(catalog.status().manufacturers);
    expect(brands.some((b) => b.name === "Bambu Lab")).toBe(true);
    for (let i = 1; i < brands.length; i++) expect(brands[i - 1]!.count).toBeGreaterThanOrEqual(brands[i]!.count);
  });
});

describe("catalogue derivation", () => {
  it("normalises hex values and derives the Bambu line from the colour name", () => {
    expect(normHex("FF00aa")).toBe("#ff00aa");
    expect(normHex("#12345678")).toBe("#123456");
    expect(normHex("red")).toBeNull();
    expect(deriveLine("Bambu Lab", "PLA", "Jade White", null, null, false)).toBe("PLA Basic");
    expect(deriveLine("Bambu Lab", "PLA", "Matte Ivory White", "matte", null, false)).toBe("PLA Matte");
    expect(deriveLine("Prusament", "PLA", "Jade White", null, null, false)).toBe("");
  });

  it("keeps rows with a colour and drops the others", () => {
    const f = deriveCatalog([
      { manufacturer: "A", name: "Red", material: "PLA", color_hex: "FF0000", weight: 1000, diameter: 1.75 },
      { manufacturer: "A", name: "Nothing", material: "PLA", color_hex: null },
      { manufacturer: "B", name: "Duo", material: "PLA", color_hexes: ["FF0000", "00FF00"], translucent: true },
    ]);
    expect(f.manufacturers).toEqual(["A", "B"]);
    expect(f.rows).toHaveLength(2);
    expect(f.rows[1]![4]).toBe("#ff0000,#00ff00");
    expect(f.rows[1]![9]).toBe("translucent");
  });
});

function manyFilaments(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    manufacturer: `Brand ${i % 5}`,
    name: `Colour ${i}`,
    material: "PLA",
    color_hex: (0x100000 + i * 37).toString(16).slice(-6).padStart(6, "0"),
    weight: 1000,
    diameter: 1.75,
  }));
}

describe("catalogue update", () => {
  it("downloads, keeps the copy in the data folder and uses it", async () => {
    const dir = tmpDir();
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(manyFilaments(300)), { status: 200 });
    }) as unknown as typeof fetch;
    const svc = new CatalogService(dir, fetchImpl);
    expect(svc.status().refreshed).toBe(false);
    const s = await svc.update();
    expect(urls).toEqual(["https://donkie.github.io/SpoolmanDB/filaments.json"]);
    expect(s).toMatchObject({ entries: 300, refreshed: true });
    expect(fs.existsSync(path.join(dir, "catalog", "catalog.json"))).toBe(true);
    // A new service picks up the refreshed copy.
    expect(new CatalogService(dir, fetchImpl).status().entries).toBe(300);
  });

  it("keeps the old catalogue when the download fails or looks damaged", async () => {
    const dir = tmpDir();
    const bad = (async () => new Response("[]", { status: 200 })) as unknown as typeof fetch;
    const down = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
    const html = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    const before = new CatalogService(dir, bad).status().entries;
    for (const f of [bad, down, html]) {
      const svc = new CatalogService(dir, f);
      await expect(svc.update()).rejects.toBeInstanceOf(CatalogError);
      expect(svc.status().entries).toBe(before);
    }
    expect(fs.existsSync(path.join(dir, "catalog"))).toBe(false);
  });
});
