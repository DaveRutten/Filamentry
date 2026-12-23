import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BambuService } from "../src/bambu/service.js";
import { CatalogService } from "../src/catalog/service.js";
import { loadConfig } from "../src/config.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { detectDelimiter, EXAMPLE_CSV, parseCsv } from "../src/imports/csv.js";
import { brandMatchers, parseInvoiceLine, parseInvoiceText } from "../src/imports/invoice.js";
import { parseNumber, parsePriceCents } from "../src/imports/numbers.js";
import { ImportService } from "../src/imports/service.js";
import { fetchSpoolman, ImportSourceError, mapSpoolman } from "../src/imports/spoolman.js";
import { InventoryService } from "../src/inventory/service.js";
import { createLogger } from "../src/logger.js";
import { PrinterService } from "../src/printers/service.js";
import { makeEnv, signIn } from "./helpers.js";

const H = { "x-filamentry": "1" };
const catalog = new CatalogService(null);
const BRANDS = catalog.brands().map((b) => b.name);

function boot() {
  const env = makeEnv();
  env.keys.init();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const inv = new InventoryService(env.repo, printers);
  const imports = new ImportService(env.repo, inv, catalog);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu, inventory: inv, catalog, imports });
  signIn(app, env.repo);
  return { env, app, inv, imports };
}

describe("numbers", () => {
  it("reads decimal commas, dots and thousands separators", () => {
    expect(parseNumber("19,99")).toBe(19.99);
    expect(parseNumber("19.99")).toBe(19.99);
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("1,234.56")).toBe(1234.56);
    expect(parseNumber("1.24")).toBe(1.24);
    expect(parseNumber("1000")).toBe(1000);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("")).toBeNull();
    expect(parsePriceCents("€ 19,99")).toBe(1999);
    expect(parsePriceCents("-3")).toBeNull();
  });
});

describe("CSV", () => {
  it("the example file parses without a single problem", () => {
    const lines = parseCsv(EXAMPLE_CSV);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.issues.length === 0 && l.confident)).toBe(true);
    expect(lines[0]!.data).toMatchObject({
      manufacturer: "Bambu Lab",
      line: "PLA Basic",
      material: "PLA",
      colorName: "Jade White",
      colors: ["#e8eae6"],
      quantity: 2,
      remaining: 1000,
      priceCents: 1999,
      locationName: "Shelf A",
      purchaseDate: "2026-12-01",
      orderNo: "BL-12345",
    });
    expect(lines[0]!.data.notes).toBe("Bought with the Black Friday deal");
  });

  it("detects the semicolon separator and reads decimal commas", () => {
    const csv = "Brand;Material;Colour name;Colour hex;Net weight;Price;Quantity\nPrusament;PETG;Prusa Orange;#ff6a13;1000;29,99;3\n";
    expect(detectDelimiter(csv)).toBe(";");
    const [l] = parseCsv(csv);
    expect(l!.data).toMatchObject({ manufacturer: "Prusament", material: "PETG", colors: ["#ff6a13"], netWeight: 1000, priceCents: 2999, quantity: 3 });
    expect(l!.issues).toEqual([]);
  });

  it("handles quotes, a BOM and a line break inside a field", () => {
    const csv = '\uFEFFbrand,material,color_name,notes\r\n"Acme, Inc",PLA,"Red ""Fire""","line one\nline two"\r\n';
    const [l] = parseCsv(csv);
    expect(l!.data).toMatchObject({ manufacturer: "Acme, Inc", colorName: 'Red "Fire"', notes: "line one\nline two" });
  });

  it("keeps bad rows as lines with their problems, and skips blank rows", () => {
    const csv = ["brand,material,color_name,color_hex,net_weight,price,quantity,purchase_date", "Acme,PLA,Red,#zzz,abc,cheap,99,yesterday", ",,,,,,,", "Acme,,Blue,#0000ff,1000,10,1,"].join("\n");
    const lines = parseCsv(csv);
    expect(lines).toHaveLength(2);
    const bad = lines[0]!;
    expect(bad.confident).toBe(false);
    const all = bad.issues.join("|");
    expect(all).toMatch(/Colour "#zzz"/);
    expect(all).toMatch(/Net weight "abc"/);
    expect(all).toMatch(/Price "cheap"/);
    expect(all).toMatch(/Quantity "99"/);
    expect(all).toMatch(/Date "yesterday"/);
    expect(bad.raw).toContain("Acme");
    expect(lines[1]!.issues).toEqual(["Material is missing"]);
  });

  it("explains a missing required column, an empty file and an open quote", () => {
    expect(() => parseCsv("brand,color\nA,B\n")).toThrow(/material/);
    expect(() => parseCsv("")).toThrow(/empty/);
    expect(() => parseCsv('brand,material,color_name\n"A,PLA,Red\n')).toThrow(/quote/);
  });
});

describe("Spoolman mapping", () => {
  const vendors = [{ id: 1, name: "Prusament" }];
  const filament = { id: 7, name: "Prusa Orange", material: "PETG", color_hex: "FF6A13", density: 1.27, diameter: 1.75, weight: 1000, spool_weight: 201, vendor: vendors[0] };
  const spools = [
    { id: 1, filament, remaining_weight: 640.25, location: "Shelf A", lot_nr: "L42", comment: "half used", archived: false, price: 29.99, first_used: "2026-01-02T10:00:00Z" },
    { id: 2, filament: { ...filament, id: 8, name: "Duo", color_hex: undefined, multi_color_hexes: "FF0000,00FF00" }, used_weight: 100, archived: true },
    { id: 3, filament: { id: 9, name: "", material: "PLA" } },
  ];
  const fetchOk = (async (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/api/v1/vendor") return Response.json(vendors);
    if (u.pathname === "/api/v1/filament") return Response.json([filament, { ...filament, id: 99, name: "Unused" }]);
    if (u.pathname === "/api/v1/spool") return Response.json(spools);
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;

  it("maps spools to draft lines with the remaining weight", async () => {
    const { data } = await fetchSpoolman("http://192.168.1.20:7912/api/v1/", fetchOk);
    const { lines, filamentsWithoutSpool } = mapSpoolman(data);
    expect(lines).toHaveLength(3);
    expect(filamentsWithoutSpool).toBe(1);
    expect(lines[0]!.data).toMatchObject({
      manufacturer: "Prusament",
      material: "PETG",
      colorName: "Prusa Orange",
      colors: ["#ff6a13"],
      density: 1.27,
      netWeight: 1000,
      spoolWeight: 201,
      remaining: 640.3,
      priceCents: 2999,
      locationName: "Shelf A",
      archived: false,
    });
    expect(lines[0]!.data.notes).toBe("Lot L42 · First used 2026-01-02 · half used");
    expect(lines[0]!.confident).toBe(true);
    expect(lines[1]!.data).toMatchObject({ colors: ["#ff0000", "#00ff00"], remaining: 900, archived: true });
    expect(lines[2]!.confident).toBe(false);
    expect(lines[2]!.issues.join()).toMatch(/no vendor/);
  });

  it("reports an unreachable or wrong address, and refuses odd URLs", async () => {
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(fetchSpoolman("http://10.0.0.9:7912", down)).rejects.toBeInstanceOf(ImportSourceError);
    const html = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await expect(fetchSpoolman("http://10.0.0.9:7912", html)).rejects.toThrow(/JSON/);
    await expect(fetchSpoolman("ftp://10.0.0.9", fetchOk)).rejects.toThrow(/http/);
    await expect(fetchSpoolman("http://user:pw@10.0.0.9", fetchOk)).rejects.toThrow(/user name/);
    await expect(fetchSpoolman("nonsense", fetchOk)).rejects.toThrow(/valid address/);
  });
});

describe("invoice text", () => {
  const brands = brandMatchers(BRANDS);
  const one = (s: string) => parseInvoiceLine(s, brands);

  it("reads Bambu Lab order lines in several shapes", () => {
    const a = one("PLA Basic - Jade White (10100) / 1 kg / With spool   x2   €19,99   € 39,98");
    expect(a.data).toMatchObject({ manufacturer: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName: "Jade White", netWeight: 1000, quantity: 2, priceCents: 1999, currency: "EUR" });
    expect(a.confident).toBe(true);
    const b = one("Bambu Lab PETG HF, Black, 1kg, Refill  Qty: 3  19,99 EUR");
    expect(b.data).toMatchObject({ manufacturer: "Bambu Lab", line: "PETG HF", material: "PETG", colorName: "Black", netWeight: 1000, quantity: 3, priceCents: 1999 });
    expect(b.data.notes).toBe("Refill (no spool)");
    const c = one("Bambu PLA Matte Ivory White 1kg $ 17.99 x 1");
    expect(c.data).toMatchObject({ manufacturer: "Bambu Lab", line: "PLA Matte", colorName: "Ivory White", currency: "USD", priceCents: 1799, quantity: 1 });
  });

  it("recognises a Bambu-only product name without the brand", () => {
    const l = one("PLA Basic Jade White 1000g");
    expect(l.data).toMatchObject({ manufacturer: "Bambu Lab", line: "PLA Basic", colorName: "Jade White", netWeight: 1000 });
  });

  it("reads Dutch lines, other brands and the general fallback", () => {
    const a = one("2 x eSun PLA+ Zwart 1kg € 15,50");
    expect(a.data).toMatchObject({ manufacturer: "eSun", material: "PLA+", colorName: "Zwart", netWeight: 1000, quantity: 2, priceCents: 1550 });
    const b = one("Prusament PETG Prusa Orange 1 kg - Aantal: 3 - € 1.029,90");
    expect(b.data).toMatchObject({ manufacturer: "Prusament", material: "PETG", colorName: "Prusa Orange", quantity: 3, priceCents: 102990 });
    const c = one("Polymaker PolyTerra PLA Charcoal Black 750g 2 stuks 18,95 EUR");
    expect(c.data).toMatchObject({ manufacturer: "Polymaker", material: "PLA", netWeight: 750, quantity: 2, priceCents: 1895 });
    const d = one("PET-G transparant 1.75mm 0,5kg 12,00€");
    expect(d.data).toMatchObject({ material: "PETG", diameter: 1.75, netWeight: 500, priceCents: 1200, colorName: "transparant" });
    expect(d.confident).toBe(false); // no brand
    expect(d.issues).toContain("No brand found");
  });

  it("takes the unit price when the line also has a total", () => {
    expect(one("Bambu Lab PLA Basic Red 1kg x3 € 19,99 € 59,97").data.priceCents).toBe(1999);
    expect(one("Bambu Lab PLA Basic Red 1kg x3 € 59,97 € 19,99").data.priceCents).toBe(1999);
  });

  it("merges a product that is spread over several lines", () => {
    const { lines } = parseInvoiceText("PLA Matte\nIvory White\nQty: 2\n€ 17,99", BRANDS);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.data).toMatchObject({ line: "PLA Matte", colorName: "Ivory White", quantity: 2, priceCents: 1799 });
    expect(lines[0]!.raw).toBe("PLA Matte\nIvory White\nQty: 2\n€ 17,99");
  });

  it("keeps unrecognised lines that have order data, and leaves out totals, contact lines and plain text", () => {
    const text = [
      "Order #12345",
      "Bambu Lab PLA Basic Jade White 1kg x2 €19,99",
      "Mystery spool deluxe 1kg € 9,99",
      "Verzendkosten € 4,95",
      "Totaal € 49,93",
      "Jan Jansen",
      "Straat 12, 1234 AB Utrecht",
      "jan@example.com",
      "-----",
    ].join("\n");
    const { lines, ignored } = parseInvoiceText(text, BRANDS);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.confident).toBe(true);
    const mystery = lines[1]!;
    expect(mystery.confident).toBe(false);
    expect(mystery.raw).toBe("Mystery spool deluxe 1kg € 9,99");
    expect(mystery.data).toMatchObject({ netWeight: 1000, priceCents: 999 });
    expect(mystery.issues).toContain("No material found");
    expect(ignored).toBe(6);
    // No personal data survives in what is kept.
    expect(JSON.stringify(lines)).not.toMatch(/Jansen|Utrecht|example\.com/);
  });

  it("returns nothing for text without order lines", () => {
    expect(parseInvoiceText("Thank you for your order\nJan Jansen", BRANDS).lines).toEqual([]);
  });
});

describe("import inbox", () => {
  it("fills lines from the catalogue and marks sure and check lines", () => {
    const { imports } = boot();
    const s = imports.createFromText(["Bambu Lab PLA Basic Jade White 1kg x2 €19,99", "PLA Matte Ivory White € 17,99", "Mystery spool 1kg € 9,99"].join("\n"));
    expect(s).toMatchObject({ kind: "text", status: "open", counts: { draft: 3, confirmed: 0, discarded: 0 } });
    const { lines } = imports.get(s.id);
    expect(lines[0]).toMatchObject({ confidence: "sure", complete: true });
    expect(lines[0]!.data).toMatchObject({ manufacturer: "Bambu Lab", line: "PLA Basic", spoolWeight: 250, density: 1.24, quantity: 2, priceCents: 1999 });
    expect(lines[0]!.data.colors).toHaveLength(1);
    expect(lines[0]!.data.catalogLabel).toBe("Bambu Lab · PLA Basic · Jade White");
    expect(lines[1]).toMatchObject({ confidence: "check", complete: false });
    expect(lines[1]!.issues).toContain("Brand is missing");
    expect(lines[2]).toMatchObject({ confidence: "check", raw: "Mystery spool 1kg € 9,99" });
  });

  it("confirm adds spools with codes and import events, and is idempotent", () => {
    const { imports, inv, env } = boot();
    const s = imports.createFromText("Bambu Lab PLA Basic Jade White 1kg x2 €19,99\nBambu Lab PETG HF Black 1kg €21,50");
    const r = imports.confirm(s.id);
    expect(r.failed).toEqual([]);
    expect(r.created.map((x) => x.code)).toEqual(["F-0001", "F-0002", "F-0003"]);
    expect(r.created[0]).toMatchObject({ priceCents: 1999, status: "sealed", remaining: 1000 });
    expect(r.created[0]!.filament).toMatchObject({ line: "PLA Basic", spoolWeight: 250 });
    const detail = inv.getSpool(r.created[0]!.id);
    expect(detail.events.map((e) => [e.kind, e.source])).toEqual([["created", "import"]]);
    expect(imports.get(s.id).import).toMatchObject({ status: "done", counts: { draft: 0, confirmed: 2, discarded: 0 } });
    // Again: nothing new.
    const again = imports.confirm(s.id);
    expect(again.created).toEqual([]);
    expect(again.skipped).toBe(2);
    expect(inv.listSpools()).toHaveLength(3);
    expect(env.repo.getMeta("spool_seq")).toBe("3");
  });

  it("confirms only the chosen lines, reports incomplete ones, and keeps the rest as drafts", () => {
    const { imports, inv } = boot();
    const s = imports.createFromText("Bambu Lab PLA Basic Jade White 1kg €19,99\nMystery spool 1kg € 9,99");
    const [a, b] = imports.get(s.id).lines;
    const r = imports.confirm(s.id, { lineIds: [a!.id, b!.id] });
    expect(r.created).toHaveLength(1);
    expect(r.failed).toEqual([{ lineId: b!.id, error: "Brand is missing, Material is missing, Colour is missing" }]);
    expect(imports.get(s.id).import.status).toBe("open");
    // Fix it by hand, then confirm.
    const fixed = imports.updateLine(s.id, b!.id, { data: { manufacturer: "Acme", material: "PLA", colorName: "Pink", colors: ["#ff69b4"], remaining: 400 } });
    expect(fixed).toMatchObject({ confidence: "sure", complete: true });
    const r2 = imports.confirm(s.id);
    expect(r2.created[0]).toMatchObject({ code: "F-0002", remaining: 400, status: "open" });
    expect(inv.listSpools()).toHaveLength(2);
    expect(imports.get(s.id).import.status).toBe("done");
  });

  it("matches an existing filament automatically and lets you switch it", () => {
    const { imports, inv } = boot();
    const f = inv.createFilament({ manufacturerName: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName: "Jade White", colors: ["#a1d8c4"] });
    const s = imports.createFromText("Bambu Lab PLA Basic Jade White 1kg x2 €19,99");
    const [l] = imports.get(s.id).lines;
    expect(l).toMatchObject({ matchFilamentId: f.id, confidence: "sure" });
    const m = imports.matches(s.id, l!.id);
    expect(m.filaments[0]!.filament.id).toBe(f.id);
    expect(m.catalog[0]!.entry.colorName).toBe("Jade White");
    // Use the catalogue entry instead: a new filament, filled from the catalogue.
    const switched = imports.updateLine(s.id, l!.id, { catalogId: m.catalog[0]!.catalogId });
    expect(switched.matchFilamentId).toBeNull();
    expect(switched.data.colors).toEqual(m.catalog[0]!.entry.colors);
    // Back to the existing filament, then "new filament" from it keeps its values to edit.
    const back = imports.updateLine(s.id, l!.id, { matchFilamentId: f.id });
    const unmatched = imports.updateLine(s.id, l!.id, { matchFilamentId: null });
    expect(back.matchFilamentId).toBe(f.id);
    expect(unmatched.data).toMatchObject({ manufacturer: "Bambu Lab", colors: ["#a1d8c4"] });
    expect(imports.confirm(s.id).created).toHaveLength(2);
  });

  it("uses locations from the source, creating them when needed, and reuses identical filaments", () => {
    const { imports, inv } = boot();
    const csv = "brand,material,color_name,color_hex,location\nAcme,PLA,Red,#ff0000,Shelf A\nAcme,PLA,Red,#ff0000,\n";
    const s = imports.createFromCsv(csv, "mine.csv");
    expect(s.label).toBe("mine.csv");
    const [, second] = imports.get(s.id).lines;
    const loc = inv.createLocation({ name: "Dry box" });
    imports.updateLine(s.id, second!.id, { locationId: loc.id });
    const r = imports.confirm(s.id);
    expect(r.created.map((x) => x.location?.name)).toEqual(["Shelf A", "Dry box"]);
    expect(inv.listFilaments()).toHaveLength(1);
  });

  it("discarded lines and imports are never added", () => {
    const { imports, inv } = boot();
    const s = imports.createFromText("Bambu Lab PLA Basic Jade White 1kg €19,99\nBambu Lab PETG HF Black 1kg €21,50");
    const [a] = imports.get(s.id).lines;
    imports.updateLine(s.id, a!.id, { discarded: true });
    expect(imports.confirm(s.id).created).toHaveLength(1);
    expect(imports.get(s.id).import.counts).toEqual({ draft: 0, confirmed: 1, discarded: 1 });
    const t = imports.createFromText("Bambu Lab PLA Basic Jade White 1kg €19,99");
    imports.discardImport(t.id);
    expect(() => imports.confirm(t.id)).toThrow(/discarded/);
    expect(inv.listSpools()).toHaveLength(1);
  });

  it("imports a Spoolman instance as drafts and adds the remaining weight", async () => {
    const { env, inv } = boot();
    const fetchImpl = (async (url: string) => {
      const p = new URL(url).pathname;
      if (p === "/api/v1/vendor") return Response.json([{ id: 1, name: "Prusament" }]);
      if (p === "/api/v1/filament") return Response.json([]);
      return Response.json([{ id: 1, remaining_weight: 300, location: "Shelf A", archived: true, filament: { id: 7, name: "Prusa Orange", material: "PETG", color_hex: "FF6A13", weight: 1000, vendor: { id: 1 } } }]);
    }) as unknown as typeof fetch;
    const imports = new ImportService(env.repo, inv, catalog, fetchImpl);
    const s = await imports.createFromSpoolman("http://spoolman.lan:7912/");
    expect(s).toMatchObject({ kind: "spoolman", label: "spoolman.lan:7912" });
    const [l] = imports.get(s.id).lines;
    expect(l).toMatchObject({ confidence: "sure", complete: true });
    expect(l!.issues).toEqual(["Archived in Spoolman: it will be archived here too"]);
    const r = imports.confirm(s.id);
    expect(r.created[0]).toMatchObject({ status: "archived", remaining: 300 });
    expect(inv.getSpool(r.created[0]!.id).events.at(-1)).toMatchObject({ kind: "created", source: "import" });
  });
});

describe("import API", () => {
  it("serves the example CSV, creates imports and confirms them over HTTP", async () => {
    const { app } = boot();
    const ex = await app.inject("/api/imports/example.csv");
    expect(ex.statusCode).toBe(200);
    expect(ex.headers["content-disposition"]).toContain("attachment");
    expect(ex.body.split("\n")[0]).toContain("color_name");

    const made = await app.inject({ method: "POST", url: "/api/imports/csv", headers: H, payload: { csv: ex.body, filename: "example.csv" } });
    expect(made.statusCode).toBe(201);
    const id = made.json().id as string;
    const detail = (await app.inject(`/api/imports/${id}`)).json();
    expect(detail.lines).toHaveLength(3);
    const patched = await app.inject({ method: "PATCH", url: `/api/imports/${id}/lines/${detail.lines[2].id}`, headers: H, payload: { data: { colors: ["#222222"], quantity: 2 } } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ complete: true, data: { quantity: 2 } });
    const done = await app.inject({ method: "POST", url: `/api/imports/${id}/confirm`, headers: H, payload: { lineIds: detail.lines.map((l: { id: string }) => l.id) } });
    expect(done.json().created).toHaveLength(5);
    const again = await app.inject({ method: "POST", url: `/api/imports/${id}/confirm`, headers: H, payload: {} });
    expect(again.json()).toMatchObject({ created: [], skipped: 3 });
    expect((await app.inject("/api/spools")).json().spools).toHaveLength(5);
    expect((await app.inject("/api/imports")).json().imports[0]).toMatchObject({ status: "done" });
  });

  it("answers bad input with 400 and unknown things with 404", async () => {
    const { app } = boot();
    expect((await app.inject({ method: "POST", url: "/api/imports/text", headers: H, payload: { text: "" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/imports/text", headers: H, payload: { text: "Thank you\nJan" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/imports/csv", headers: H, payload: { csv: "a,b\n1,2" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/imports/spoolman", headers: H, payload: { url: "file:///etc/passwd" } })).statusCode).toBe(400);
    expect((await app.inject("/api/imports/2f1c9b8e-0000-4000-8000-000000000000")).statusCode).toBe(404);
    expect((await app.inject("/api/imports/not-a-uuid")).statusCode).toBe(400);
  });

  it("searches the catalogue", async () => {
    const { app } = boot();
    const r = await app.inject("/api/catalog/search?q=bambu%20pla%20basic%20jade");
    expect(r.json().results[0]).toMatchObject({ manufacturer: "Bambu Lab", colorName: "Jade White" });
    expect((await app.inject("/api/catalog/status")).json().license).toBe("MIT");
    expect((await app.inject("/api/catalog/search?limit=1000")).statusCode).toBe(400);
  });

  it("keeps the guards on the new routes: header, host and origin", async () => {
    const { app } = boot();
    for (const url of ["/api/imports/text", "/api/imports/csv", "/api/imports/spoolman", "/api/catalog/update"]) {
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(403);
    }
    expect((await app.inject({ url: "/api/imports", headers: { host: "evil.example" } })).statusCode).toBe(421);
    expect((await app.inject({ url: "/api/catalog/search?q=pla", headers: { host: "evil.example" } })).statusCode).toBe(421);
    expect((await app.inject({ method: "POST", url: "/api/imports/text", headers: { "x-filamentry": "1", origin: "http://evil.example" }, payload: { text: "x" } })).statusCode).toBe(403);
  });

  it("is locked while the key is missing", async () => {
    const { env } = boot();
    env.keys.acknowledgeRecovery();
    fs.rmSync(path.join(env.keyDir, "master.key"));
    const k2 = env.restart();
    k2.init();
    const logger = createLogger("silent");
    const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
    const printers = new PrinterService(env.repo, k2);
    const app = buildApp({ config, logger, keys: k2, repo: env.repo, db: env.handle, printers, bambu: new BambuService(env.repo, k2, createBambuCloud(logger), printers) });
    signIn(app, env.repo);
    expect((await app.inject("/api/imports")).statusCode).toBe(423);
    expect((await app.inject({ method: "POST", url: "/api/imports/text", headers: H, payload: { text: "x" } })).statusCode).toBe(423);
    expect((await app.inject("/api/catalog/search?q=pla")).statusCode).toBe(423);
  });
});
