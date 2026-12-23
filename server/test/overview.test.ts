import path from "node:path";
import { describe, expect, it } from "vitest";
import { BambuService } from "../src/bambu/service.js";
import { CatalogService } from "../src/catalog/service.js";
import { loadConfig } from "../src/config.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { InventoryService } from "../src/inventory/service.js";
import { createLogger } from "../src/logger.js";
import { OverviewService, centsPerGram, monthKey, monthRange, printCostCents } from "../src/overview/service.js";
import { PrefsService } from "../src/prefs/service.js";
import { PrinterService } from "../src/printers/service.js";
import { makeEnv, signIn } from "./helpers.js";

const NOW = new Date(2026, 11, 23, 12, 0).getTime();
const at = (m: number, d: number, h = 12) => new Date(2026, m, d, h).getTime();

function boot() {
  const env = makeEnv();
  env.keys.init();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const inv = new InventoryService(env.repo, printers);
  const overview = new OverviewService(env.repo, () => NOW);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu, inventory: inv, catalog: new CatalogService(null), prefs: new PrefsService(env.repo), overview });
  signIn(app, env.repo);
  return { env, app, inv };
}

const FIL = (colorName: string, color = "#ff0000", netWeight = 1000) => ({ manufacturerName: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName, colors: [color], netWeight });

let n = 0;
function job(repo: ReturnType<typeof boot>["env"]["repo"], startedAt: number, state: "finished" | "running" | "failed" = "finished", extra: Partial<{ totalGrams: number | null; title: string }> = {}) {
  const id = `j${++n}`;
  repo.insertJob({ id, printerId: null, printerName: "X1C", title: extra.title ?? `Print ${id}`, startedAt, endedAt: startedAt + 3600_000, state, percent: 100, layer: null, totalLayers: null, lastSeenAt: startedAt, source: "live", usageStatus: "booked", totalGrams: extra.totalGrams ?? null, costTime: null, dedupeKey: null, cloudStatus: null, slotsSeen: [] });
  return id;
}
function use(repo: ReturnType<typeof boot>["env"]["repo"], jobId: string, spoolId: string | null, grams: number | null, booked = true) {
  repo.insertUsage({ jobId, spoolId, amsId: 0, slotId: 0, grams, method: "slicer", material: "PLA", color: "00ff00ff", booked });
}

describe("overview helpers", () => {
  it("finds the month and its bounds in local time", () => {
    expect(monthKey(NOW)).toBe("2026-12");
    expect(monthKey(at(0, 1, 0))).toBe("2026-01");
    expect(monthRange(NOW)).toEqual({ from: at(11, 1, 0), to: new Date(2027, 0, 1).getTime() });
  });
  it("prices a gram from the net weight and needs a price", () => {
    expect(centsPerGram(2500, 1000)).toBe(2.5);
    expect(centsPerGram(null, 1000)).toBeNull();
    expect(centsPerGram(2500, 0)).toBeNull();
  });
  it("costs a print only when every slot that used filament has a price", () => {
    expect(printCostCents([{ grams: 100, perGram: 2.5 }, { grams: 20, perGram: 1 }])).toBe(270);
    expect(printCostCents([{ grams: 100, perGram: 2.5 }, { grams: 20, perGram: null }])).toBeNull();
    expect(printCostCents([{ grams: 0, perGram: null }, { grams: null, perGram: null }])).toBeNull();
    expect(printCostCents([])).toBeNull();
    expect(printCostCents([{ grams: 33.3, perGram: 1.999 }])).toBe(67);
  });
});

describe("GET /api/overview/costs", () => {
  it("needs a session", async () => {
    const { app } = boot();
    const res = await app.inject({ url: "/api/overview/costs", headers: { cookie: "" } });
    expect(res.statusCode).toBe(401);
  });

  it("is all zeros without data", async () => {
    const { app } = boot();
    expect((await app.inject({ url: "/api/overview/costs" })).json()).toEqual({ month: "2026-12", spentCents: 0, spentSpools: 0, valueCents: 0, usedGrams: 0, costedPrints: 0, avgPrintCents: null, spoolsWithoutPrice: 0 });
  });

  it("counts this month's purchases, the value left, and spools without a price", async () => {
    const { app, inv } = boot();
    // Bought this month, 2 × 25.00 and one without a price.
    inv.createSpools({ filament: FIL("Red"), count: 2, priceCents: 2500, purchaseDate: "2026-12-05" });
    inv.createSpools({ filament: FIL("Blue", "#0000ff"), priceCents: null, purchaseDate: "2026-12-05" });
    // Bought last month: no spend now, but still a value. Half used.
    const [old] = inv.createSpools({ filament: FIL("Green", "#00ff00"), priceCents: 3001, purchaseDate: "2026-11-30", remaining: 500 });
    // Priced but without a purchase date: value only.
    inv.createSpools({ filament: FIL("Grey", "#888888"), priceCents: 1000 });
    // Empty and archived spools do not count in value or in "without a price".
    const [gone] = inv.createSpools({ filament: FIL("Gone"), priceCents: 999, purchaseDate: "2026-12-01" });
    inv.empty(gone!.id);
    expect(old).toBeDefined();

    const c = (await app.inject({ url: "/api/overview/costs" })).json();
    // Spent includes the emptied spool: it was bought this month.
    expect(c.spentCents).toBe(2500 * 2 + 999);
    expect(c.spentSpools).toBe(3);
    // 2 × 2500 (full) + 3001 × 0.5 (1500.5) + 1000 = 7500.5 → 7501 (rounded once at the end); the emptied spool has weight 0 but is not active.
    expect(c.valueCents).toBe(7501);
    expect(c.spoolsWithoutPrice).toBe(1);
  });

  it("sums booked usage this month and averages the cost of the prints that can be priced", async () => {
    const { app, inv, env } = boot();
    const [a] = inv.createSpools({ filament: FIL("Red"), priceCents: 2000 }); // 2 cents per gram
    const [b] = inv.createSpools({ filament: FIL("Blue"), priceCents: null });
    const j1 = job(env.repo, at(11, 3));
    use(env.repo, j1, a!.id, 100); // 200
    const j2 = job(env.repo, at(11, 10));
    use(env.repo, j2, a!.id, 25.5); // 51
    use(env.repo, j2, a!.id, 10); // 20 → 71 for the print
    const j3 = job(env.repo, at(11, 12));
    use(env.repo, j3, a!.id, 50);
    use(env.repo, j3, b!.id, 50); // a spool without a price: the print is not costed, its grams still count
    const j4 = job(env.repo, at(11, 14));
    use(env.repo, j4, a!.id, 40, false); // not booked: not counted
    const last = job(env.repo, at(10, 28));
    use(env.repo, last, a!.id, 500); // last month
    const running = job(env.repo, at(11, 22), "running");
    use(env.repo, running, a!.id, 5); // booked rows only exist after the job ended, but a running job's usage is not special

    const c = (await app.inject({ url: "/api/overview/costs" })).json();
    expect(c.usedGrams).toBe(100 + 35.5 + 100 + 5);
    expect(c.costedPrints).toBe(3);
    expect(c.avgPrintCents).toBe(Math.round((200 + 71 + 10) / 3));
    expect(c.spoolsWithoutPrice).toBe(1);
  });

  it("does not depend on the currency of a spool", async () => {
    const { app, inv } = boot();
    inv.createSpools({ filament: FIL("Red"), priceCents: 1999, currency: "USD", purchaseDate: "2026-12-02" });
    expect((await app.inject({ url: "/api/overview/costs" })).json().spentCents).toBe(1999);
  });
});

describe("GET /api/overview/recent-prints", () => {
  it("lists finished prints newest first with grams, cost and colours, and leaves out running ones", async () => {
    const { app, inv, env } = boot();
    const [a] = inv.createSpools({ filament: FIL("Red", "#ff0000"), priceCents: 2000 });
    const [b] = inv.createSpools({ filament: FIL("Blue", "#0000ff") });
    const j1 = job(env.repo, at(11, 3), "finished", { title: "Benchy" });
    use(env.repo, j1, a!.id, 100);
    const j2 = job(env.repo, at(11, 10), "failed", { title: "Box" });
    use(env.repo, j2, a!.id, 10);
    use(env.repo, j2, b!.id, 5);
    const j3 = job(env.repo, at(11, 12), "finished", { title: "Cloud only", totalGrams: 42.04 });
    job(env.repo, at(11, 20), "running", { title: "Now" });
    void j3;

    const r = (await app.inject({ url: "/api/overview/recent-prints?limit=5" })).json().prints;
    expect(r.map((p: { title: string }) => p.title)).toEqual(["Cloud only", "Box", "Benchy"]);
    expect(r[0]).toMatchObject({ grams: 42, costCents: null, swatches: [] });
    expect(r[1]).toMatchObject({ grams: 15, costCents: null, swatches: [["#ff0000"], ["#0000ff"]] });
    expect(r[2]).toMatchObject({ grams: 100, costCents: 200, swatches: [["#ff0000"]] });
    expect(r[0].slots).toEqual([]);
    expect(r[1].slots.map((x: { name: string; grams: number }) => [x.name, x.grams])).toEqual([["Red", 10], ["Blue", 5]]);
    expect(r[1].slots[0].spoolCode).toMatch(/^F-/);
    expect((await app.inject({ url: "/api/overview/recent-prints?limit=1" })).json().prints).toHaveLength(1);
    expect((await app.inject({ url: "/api/overview/recent-prints?limit=abc" })).json().prints).toHaveLength(3);
  });
});
