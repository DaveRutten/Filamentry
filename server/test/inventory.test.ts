import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { BambuService } from "../src/bambu/service.js";
import { parseSummary } from "../src/bambu/parser.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { Repo } from "../src/db/repo.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { amsCandidates, slotLabel, toHex } from "../src/inventory/ams.js";
import { defaultDensity } from "../src/inventory/materials.js";
import { InventoryService } from "../src/inventory/service.js";
import { SlotService } from "../src/usage/slots.js";
import { computeRemaining, isLow, percentOf } from "../src/inventory/weights.js";
import { createLogger } from "../src/logger.js";
import { PrinterService } from "../src/printers/service.js";
import type { PrinterSnapshot } from "../src/printers/runtime.js";
import { makeEnv, signIn, tmpDir } from "./helpers.js";

const H = { "x-filamentry": "1" };
const fixture = (n: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8")) as Record<string, unknown>;

function snapshotOf(id: string, withData = true): PrinterSnapshot {
  return { id, status: "connected", lastError: null, lastMessageAt: withData ? 1 : null, summary: parseSummary(fixture("x1c-pushall.json")) };
}

function boot() {
  const env = makeEnv();
  env.keys.init();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu });
  signIn(app, env.repo);
  const printer = printers.create({ name: "X1C workshop", host: "10.0.0.5", serial: "01S00A000000000", accessCode: "87654321", connection: "lan" });
  // Replace the live state with the fixture, without a real MQTT connection.
  printers.snapshot = (id: string) => snapshotOf(id);
  const inv = new InventoryService(env.repo, printers);
  return { env, app, printers, printer, inv };
}

const PLA = { manufacturerName: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName: "Red", colors: ["#ff0000"] };

describe("weights", () => {
  it("clamps the remaining to 0 and flags needsWeighing", () => {
    expect(computeRemaining(1000, -250)).toEqual({ raw: 750, remaining: 750, needsWeighing: false });
    expect(computeRemaining(100, -130)).toEqual({ raw: -30, remaining: 0, needsWeighing: true });
    expect(computeRemaining(100, -100)).toEqual({ raw: 0, remaining: 0, needsWeighing: false });
  });
  it("computes percentages and low stock", () => {
    expect(percentOf(250, 1000)).toBe(25);
    expect(percentOf(2000, 1000)).toBe(100);
    expect(percentOf(10, 0)).toBe(0);
    expect(isLow(140, 1000)).toBe(true); // under 150 g
    expect(isLow(149, 250)).toBe(true); // under 150 g
    expect(isLow(200, 1000)).toBe(false);
    expect(isLow(200, 2000)).toBe(true); // under 15 %
  });
  it("knows approximate densities by base material", () => {
    expect(defaultDensity("PLA Matte")).toBe(1.24);
    expect(defaultDensity("PETG-CF")).toBe(1.27);
    expect(defaultDensity("Mystery")).toBeNull();
  });
});

describe("spools", () => {
  it("creates spools with consecutive codes that are never reused", () => {
    const { inv } = boot();
    const a = inv.createSpools({ filament: PLA, count: 3 });
    expect(a.map((s) => s.code)).toEqual(["F-0001", "F-0002", "F-0003"]);
    expect(a[0]!.status).toBe("sealed");
    expect(a[0]!.remaining).toBe(1000);
    inv.deleteSpool(a[2]!.id);
    const b = inv.createSpools({ filament: PLA });
    expect(b[0]!.code).toBe("F-0004");
    expect(inv.listFilaments()).toHaveLength(1); // identical inline filament is reused
  });

  it("registers an already opened spool as open with a created event", () => {
    const { inv } = boot();
    const [s] = inv.createSpools({ filament: PLA, remaining: 400 });
    expect(s!.status).toBe("open");
    expect(s!.remaining).toBe(400);
    expect(s!.percent).toBe(40);
    const full = inv.getSpool(s!.id);
    expect(full.events.map((e) => e.kind)).toEqual(["created"]);
    expect(full.events[0]!.deltaGrams).toBe(0);
  });

  it("weighs with the filament spool weight, then the manufacturer's, then 250", () => {
    const { inv } = boot();
    const [plain] = inv.createSpools({ filament: PLA });
    expect(plain!.tareGrams).toBe(250);
    const w1 = inv.weigh(plain!.id, 850);
    expect(w1.remaining).toBe(600);
    expect(inv.getSpool(plain!.id).events[0]).toMatchObject({ kind: "weighed", deltaGrams: -400, grossMeasured: 850 });

    const m = inv.listManufacturers()[0]!;
    inv.updateManufacturer(m.id, { emptySpoolWeight: 200 });
    expect(inv.getSpool(plain!.id).tareGrams).toBe(200);
    expect(inv.weigh(plain!.id, 700).remaining).toBe(500);

    const [own] = inv.createSpools({ filament: { ...PLA, colorName: "Own", spoolWeight: 180 } });
    expect(own!.tareGrams).toBe(180);
    expect(inv.weigh(own!.id, 680).remaining).toBe(500);
  });

  it("adjusts by delta or to a given remaining", () => {
    const { inv } = boot();
    const [s] = inv.createSpools({ filament: PLA });
    expect(inv.adjust(s!.id, { deltaGrams: -120, note: "purge" }).remaining).toBe(880);
    expect(inv.adjust(s!.id, { setRemaining: 300 }).remaining).toBe(300);
    expect(() => inv.adjust(s!.id, {})).toThrow();
    const ev = inv.getSpool(s!.id).events;
    expect(ev[0]).toMatchObject({ kind: "adjusted", deltaGrams: -580 });
    expect(ev[1]).toMatchObject({ kind: "adjusted", deltaGrams: -120, note: "purge" });
  });

  it("shows 0 and asks to weigh when the calculation goes below zero", () => {
    const { inv } = boot();
    const [s] = inv.createSpools({ filament: PLA, remaining: 100 });
    const after = inv.adjust(s!.id, { deltaGrams: -130 });
    expect(after.remaining).toBe(0);
    expect(after.needsWeighing).toBe(true);
    expect(inv.summary().totalRemainingGrams).toBe(0);
    const weighed = inv.weigh(s!.id, 300); // 50 g really left
    expect(weighed.remaining).toBe(50);
    expect(weighed.needsWeighing).toBe(false);
  });

  it("empties and restores through events", () => {
    const { inv } = boot();
    const [s] = inv.createSpools({ filament: PLA, remaining: 300 });
    const e = inv.empty(s!.id);
    expect(e.status).toBe("empty");
    expect(e.remaining).toBe(0);
    expect(e.emptiedAt).not.toBeNull();
    expect(() => inv.empty(s!.id)).toThrow(/already empty/);
    expect(inv.getSpool(s!.id).events[0]).toMatchObject({ kind: "emptied", deltaGrams: -300 });
    const r = inv.restore(s!.id);
    expect(r.status).toBe("open");
    expect(r.emptiedAt).toBeNull();
    expect(inv.getSpool(s!.id).events[0]).toMatchObject({ kind: "restored", deltaGrams: 0 });
    expect(() => inv.restore(s!.id)).toThrow(/Only an empty/);
  });

  it("opens, dries, moves and archives", () => {
    const { inv } = boot();
    const shelf = inv.createLocation({ name: "Shelf 1" });
    const box = inv.createLocation({ name: "Drybox", kind: "drybox" });
    const [s] = inv.createSpools({ filament: PLA, locationId: shelf.id });
    expect(inv.markOpened(s!.id)).toMatchObject({ status: "open" });
    expect(inv.markDried(s!.id).driedAt).not.toBeNull();
    const moved = inv.updateSpool(s!.id, { locationId: box.id });
    expect(moved.location?.name).toBe("Drybox");
    expect(inv.getSpool(s!.id).events[0]).toMatchObject({ kind: "moved", note: "Shelf 1 → Drybox" });
    inv.archive(s!.id);
    expect(inv.listSpools()).toHaveLength(0);
    expect(inv.listSpools({ includeArchived: true })).toHaveLength(1);
    expect(inv.listSpools({ status: "archived" })).toHaveLength(1);
    expect(() => inv.weigh(s!.id, 900)).toThrow(/archived/);
    expect(inv.unarchive(s!.id).status).toBe("open");
  });

  it("deletes only spools without history", () => {
    const { inv } = boot();
    const [a, b] = inv.createSpools({ filament: PLA, count: 2 });
    inv.deleteSpool(a!.id);
    expect(() => inv.getSpool(a!.id)).toThrow(/not found/);
    inv.markDried(b!.id);
    expect(() => inv.deleteSpool(b!.id)).toThrow(/Archive it instead/);
  });

  it("filters and searches the list", () => {
    const { inv } = boot();
    const shelf = inv.createLocation({ name: "Shelf" });
    inv.createSpools({ filament: PLA, locationId: shelf.id });
    inv.createSpools({ filament: { manufacturerName: "Prusament", line: "PETG", material: "PETG", colorName: "Orange", colors: ["#ff8800"] }, remaining: 100 });
    expect(inv.listSpools({ q: "orange" })).toHaveLength(1);
    expect(inv.listSpools({ q: "bambu basic" })).toHaveLength(1);
    expect(inv.listSpools({ q: "f-0002" })).toHaveLength(1);
    expect(inv.listSpools({ material: "petg" })).toHaveLength(1);
    expect(inv.listSpools({ status: "open" })).toHaveLength(1);
    expect(inv.listSpools({ locationId: shelf.id })).toHaveLength(1);
    expect(inv.listSpools({ locationId: "none" })).toHaveLength(1);
    expect(inv.summary()).toMatchObject({ activeSpools: 2, lowStock: 1, totalRemainingGrams: 1100, totalRemainingKg: 1.1, counts: { sealed: 1, open: 1, empty: 0, archived: 0 } });
  });

  it("rejects an RFID tag that is already taken and counts above one with a tag", () => {
    const { inv } = boot();
    inv.createSpools({ filament: PLA, rfidUuid: "ABC" });
    expect(() => inv.createSpools({ filament: PLA, rfidUuid: "ABC" })).toThrow(/already belongs/);
    expect(() => inv.createSpools({ filament: PLA, rfidUuid: "DEF", count: 2 })).toThrow(/one at a time/);
  });
});

describe("filaments and locations", () => {
  it("blocks deleting a filament that spools use", () => {
    const { inv } = boot();
    const [s] = inv.createSpools({ filament: PLA });
    const fid = s!.filament.id;
    expect(() => inv.deleteFilament(fid)).toThrow(/still use/);
    inv.deleteSpool(s!.id);
    inv.deleteFilament(fid);
    expect(inv.listFilaments()).toHaveLength(0);
  });

  it("fills a default density and keeps manufacturers case-insensitively unique", () => {
    const { inv } = boot();
    const f = inv.createFilament({ ...PLA, material: "PETG HF" });
    expect(f.density).toBe(1.27);
    expect(inv.createFilament({ ...PLA, manufacturerName: "bambu lab" }).manufacturer.id).toBe(f.manufacturer.id);
    expect(() => inv.createManufacturer({ name: "BAMBU LAB" })).toThrow(/already exists/);
  });

  it("moves spools out of a deleted location and records it", () => {
    const { inv } = boot();
    const loc = inv.createLocation({ name: "Cabinet" });
    expect(() => inv.createLocation({ name: "cabinet" })).toThrow(/already exists/);
    const spools = inv.createSpools({ filament: PLA, count: 2, locationId: loc.id });
    expect(inv.deleteLocation(loc.id)).toEqual({ movedSpools: 2 });
    for (const s of spools) {
      const full = inv.getSpool(s.id);
      expect(full.location).toBeNull();
      expect(full.events[0]).toMatchObject({ kind: "moved", note: "Cabinet → –" });
    }
    expect(inv.listLocations()).toHaveLength(0);
  });
});

describe("AMS candidates", () => {
  it("maps the printer snapshot without serial numbers", () => {
    const list = amsCandidates([{ name: "X1C", snapshot: snapshotOf("p1") }], () => null);
    expect(list.map((c) => c.label)).toEqual(["AMS A1", "AMS A2", "AMS A4", "Ext"]);
    const a1 = list[0]!;
    expect(a1).toMatchObject({ printerId: "p1", printerName: "X1C", amsId: 0, slotId: 0, trayType: "PLA", color: "#FF0000", colors: ["#FF0000"], subBrands: "PLA Basic", bambuIdx: "GFA00", netWeight: 1000, remainPercent: 80, rfid: true, trayUuid: "ABCDEF0123456789ABCDEF0123456789", external: false });
    const a2 = list[1]!;
    expect(a2.colors).toEqual(["#00FF00", "#0000FF"]);
    expect(a2).toMatchObject({ netWeight: null, remainPercent: null, rfid: false, trayUuid: null, subBrands: null });
    const ext = list[3]!;
    expect(ext).toMatchObject({ external: true, amsId: null, label: "Ext", trayType: "TPU", color: "#112233" });
    expect(JSON.stringify(list)).not.toContain("SECRET-SERIAL");
  });

  it("labels units A..D and slots 1..4", () => {
    expect(slotLabel(0, 0)).toBe("AMS A1");
    expect(slotLabel(3, 3)).toBe("AMS D4");
    expect(slotLabel(null, 0)).toBe("Ext");
    expect(toHex("12345678")).toBe("#123456");
    expect(toHex("nope")).toBeNull();
  });

  it("leaves out an empty external holder that only reports a colour", () => {
    const snap = snapshotOf("p1");
    snap.summary.externalSpool = { ...snap.summary.externalSpool!, trayType: null, color: "000000FF", cols: [], empty: false };
    const list = amsCandidates([{ name: "X1C", snapshot: snap }], () => null);
    expect(list.map((c) => c.label)).toEqual(["AMS A1", "AMS A2", "AMS A4"]);
  });

  it("skips printers that have not reported anything", () => {
    expect(amsCandidates([{ name: "X1C", snapshot: snapshotOf("p1", false) }], () => null)).toEqual([]);
  });

  it("matches trays to spools by RFID and marks the spool as in the printer", () => {
    const { inv, printer, env, printers } = boot();
    const [s] = inv.createSpools({ filament: PLA, rfidUuid: "ABCDEF0123456789ABCDEF0123456789" });
    const [other] = inv.createSpools({ filament: PLA, rfidUuid: "SOMETHINGELSE" });
    new SlotService(env.repo, printers, inv).sync(snapshotOf(printer.id)); // what the live printer messages trigger
    const cands = inv.amsCandidates();
    expect(cands.find((c) => c.label === "AMS A1")!.matchedSpoolId).toBe(s!.id);
    expect(cands.find((c) => c.label === "AMS A4")!.matchedSpoolId).toBeNull();
    const view = inv.listSpools().find((x) => x.id === s!.id)!;
    expect(view.inPrinter).toEqual({ printerId: printer.id, printerName: "X1C workshop", label: "AMS A1", amsId: 0, slotId: 0, source: "rfid" });
    expect(inv.listSpools().find((x) => x.id === other!.id)!.inPrinter).toBeNull();
    expect(inv.getSpool(s!.id).inPrinter?.label).toBe("AMS A1");
  });
});

describe("inventory api", () => {
  it("creates, weighs and lists over HTTP", async () => {
    const { app } = boot();
    const created = await app.inject({ method: "POST", url: "/api/spools", headers: H, payload: { filament: PLA, count: 2, remaining: 900, priceCents: 2199, purchaseDate: "2026-12-01" } });
    expect(created.statusCode).toBe(201);
    const spools = created.json().spools;
    expect(spools.map((s: { code: string }) => s.code)).toEqual(["F-0001", "F-0002"]);
    const w = await app.inject({ method: "POST", url: `/api/spools/${spools[0].id}/weigh`, headers: H, payload: { grossGrams: 1000 } });
    expect(w.json()).toMatchObject({ remaining: 750, percent: 75, needsWeighing: false });
    const one = await app.inject(`/api/spools/${spools[0].id}`);
    expect(one.json().events.map((e: { kind: string }) => e.kind)).toEqual(["weighed", "created"]);
    const list = await app.inject("/api/spools?q=red&material=PLA");
    expect(list.json().spools).toHaveLength(2);
    expect((await app.inject("/api/inventory/summary")).json()).toMatchObject({ activeSpools: 2 });
    expect((await app.inject("/api/inventory/ams-candidates")).json().candidates).toHaveLength(4);
  });

  it("answers errors in the usual style", async () => {
    const { app } = boot();
    const bad = await app.inject({ method: "POST", url: "/api/spools", headers: H, payload: { filament: { ...PLA, colors: ["red"] } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain("Colour must look like");
    const none = await app.inject({ method: "POST", url: "/api/spools", headers: H, payload: {} });
    expect(none.statusCode).toBe(400);
    expect((await app.inject("/api/spools/nope")).statusCode).toBe(404);
    const [s] = (await app.inject({ method: "POST", url: "/api/spools", headers: H, payload: { filament: PLA } })).json().spools;
    await app.inject({ method: "POST", url: `/api/spools/${s.id}/dried`, headers: H });
    const del = await app.inject({ method: "DELETE", url: `/api/spools/${s.id}`, headers: H });
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toContain("Archive it instead");
    const fdel = await app.inject({ method: "DELETE", url: `/api/filaments/${s.filament.id}`, headers: H });
    expect(fdel.statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: `/api/spools/${s.id}/adjust`, headers: H, payload: {} })).statusCode).toBe(400);
  });

  it("requires the CSRF header on writes", async () => {
    const { app } = boot();
    expect((await app.inject({ method: "POST", url: "/api/spools", payload: { filament: PLA } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/locations", payload: { name: "X" } })).statusCode).toBe(403);
  });

  it("is locked together with the rest of the API", async () => {
    const env = makeEnv();
    env.keys.init();
    env.keys.acknowledgeRecovery();
    fs.rmSync(path.join(env.keyDir, "master.key"));
    const k2 = env.restart();
    k2.init();
    const logger = createLogger("silent");
    const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
    const printers = new PrinterService(env.repo, k2);
    const app = buildApp({ config, logger, keys: k2, repo: env.repo, db: env.handle, printers, bambu: new BambuService(env.repo, k2, createBambuCloud(logger), printers) });
    signIn(app, env.repo);
    for (const url of ["/api/spools", "/api/locations", "/api/inventory/summary", "/api/inventory/ams-candidates"]) {
      expect((await app.inject(url)).statusCode, url).toBe(423);
    }
    expect((await app.inject({ method: "POST", url: "/api/spools", headers: H, payload: { filament: PLA } })).statusCode).toBe(423);
  });

  it("manages locations over HTTP", async () => {
    const { app } = boot();
    const a = await app.inject({ method: "POST", url: "/api/locations", headers: H, payload: { name: "Shelf A" } });
    expect(a.statusCode).toBe(201);
    const b = await app.inject({ method: "POST", url: "/api/locations", headers: H, payload: { name: "Drybox", kind: "drybox" } });
    expect(b.json().sort).toBeGreaterThan(a.json().sort);
    expect((await app.inject({ method: "POST", url: "/api/locations", headers: H, payload: { name: "shelf a" } })).statusCode).toBe(409);
    const r = await app.inject({ method: "PATCH", url: `/api/locations/${a.json().id}`, headers: H, payload: { name: "Shelf 1" } });
    expect(r.json().name).toBe("Shelf 1");
    expect((await app.inject("/api/locations")).json().locations.map((l: { name: string }) => l.name)).toEqual(["Shelf 1", "Drybox"]);
    expect((await app.inject({ method: "DELETE", url: `/api/locations/${a.json().id}`, headers: H })).json()).toEqual({ movedSpools: 0 });
  });
});

describe("migration", () => {
  it("keeps printers created under migration 0000 when the inventory tables arrive", () => {
    const dir = tmpDir();
    const file = path.join(dir, "old.db");
    const db = new Database(file);
    const migrations = path.resolve(import.meta.dirname, "..", "drizzle");
    const first = fs.readFileSync(path.join(migrations, "0000_lush_kinsey_walden.sql"), "utf8");
    for (const stmt of first.split("--> statement-breakpoint")) db.exec(stmt);
    db.exec("CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)");
    const journal = JSON.parse(fs.readFileSync(path.join(migrations, "meta", "_journal.json"), "utf8")) as { entries: { when: number }[] };
    const hash = createHash("sha256").update(first).digest("hex");
    db.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(hash, journal.entries[0]!.when);
    db.prepare("INSERT INTO printers (id, name, host, serial, access_code, connection, created_at, updated_at) VALUES ('p1','Old','10.0.0.9','SER123456','enc:v1:x','lan',1,1)").run();
    db.prepare("INSERT INTO meta (key, value) VALUES ('recovery_acked', '1')").run();
    db.close();

    const handle = openDatabase(`sqlite:${file}`);
    const repo = new Repo(handle.db);
    expect(repo.listPrinters().map((p) => p.name)).toEqual(["Old"]);
    expect(repo.getMeta("recovery_acked")).toBe("1");
    const inv = new InventoryService(repo, { list: () => [], snapshot: () => snapshotOf("x") });
    expect(inv.createSpools({ filament: PLA })[0]!.code).toBe("F-0001");
    handle.close();
  });
});

