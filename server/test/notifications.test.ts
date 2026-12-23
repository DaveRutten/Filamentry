import path from "node:path";
import { describe, expect, it } from "vitest";
import { BambuService } from "../src/bambu/service.js";
import { CatalogService } from "../src/catalog/service.js";
import { loadConfig } from "../src/config.js";
import { buildApp, createBambuCloud } from "../src/http/app.js";
import { ImportService } from "../src/imports/service.js";
import { InventoryService } from "../src/inventory/service.js";
import { createLogger } from "../src/logger.js";
import { PrinterWatch } from "../src/notifications/printers.js";
import { NotificationService } from "../src/notifications/service.js";
import { PrefsService } from "../src/prefs/service.js";
import { PrinterService } from "../src/printers/service.js";
import type { PrinterSnapshot } from "../src/printers/runtime.js";
import { EventEmitter } from "node:events";
import { makeEnv, signIn } from "./helpers.js";

const H = { "x-filamentry": "1" };
const CSV = "manufacturer,material,color,quantity\nBambu Lab,PLA,Red,2\n";

function boot() {
  const env = makeEnv();
  env.keys.init();
  const logger = createLogger("silent");
  const config = { ...loadConfig({ DATA_DIR: env.dir, KEY_DIR: env.keyDir }), webDir: path.join(env.dir, "none") };
  const printers = new PrinterService(env.repo, env.keys);
  const bambu = new BambuService(env.repo, env.keys, createBambuCloud(logger), printers);
  const inv = new InventoryService(env.repo, printers);
  const prefs = new PrefsService(env.repo);
  let clock = 1_800_000_000_000;
  const notes = new NotificationService(env.repo, prefs, () => clock);
  const catalog = new CatalogService(null);
  const imports = new ImportService(env.repo, inv, catalog, undefined, undefined, notes);
  const app = buildApp({ config, logger, keys: env.keys, repo: env.repo, db: env.handle, printers, bambu, inventory: inv, catalog, imports, notifications: notes, prefs });
  signIn(app, env.repo);
  return { env, app, inv, imports, notes, prefs, printers, tick: (ms: number) => (clock += ms) };
}

const PLA = (colorName: string, color = "#ff0000") => ({ manufacturerName: "Bambu Lab", line: "PLA Basic", material: "PLA", colorName, colors: [color] });

describe("preferences", () => {
  it("has defaults, takes partial updates and keeps the rest", async () => {
    const { app } = boot();
    const d = (await app.inject({ method: "GET", url: "/api/prefs" })).json();
    expect(d).toMatchObject({ theme: "system", grain: true, gradient: true, startPage: "overview", currency: "EUR", lowStockGrams: 150, overviewLayout: null, notifications: { print: true, stock: true, import: true, printer: true } });
    const r = await app.inject({ method: "PUT", url: "/api/prefs", headers: H, payload: { theme: "dark", currency: "usd", notifications: { stock: false }, overviewLayout: { tiles: ["a"] } } });
    expect(r.statusCode).toBe(200);
    const after = (await app.inject({ method: "GET", url: "/api/prefs" })).json();
    expect(after).toMatchObject({ theme: "dark", grain: true, startPage: "overview", currency: "USD", overviewLayout: { tiles: ["a"] }, notifications: { print: true, stock: false } });
  });

  it("rejects bad values", async () => {
    const { app } = boot();
    for (const payload of [{ theme: "pink" }, { currency: "EURO" }, { currency: "XXQ" }, { lowStockGrams: -1 }, { nope: 1 }, { notifications: { x: true } }]) {
      expect((await app.inject({ method: "PUT", url: "/api/prefs", headers: H, payload })).statusCode).toBe(400);
    }
  });

  it("the running-low count follows the user's threshold", async () => {
    const { app, inv } = boot();
    inv.createSpools({ filament: PLA("Red"), remaining: 200 });
    expect((await app.inject({ url: "/api/inventory/summary" })).json().lowStock).toBe(0);
    await app.inject({ method: "PUT", url: "/api/prefs", headers: H, payload: { lowStockGrams: 250 } });
    expect((await app.inject({ url: "/api/inventory/summary" })).json().lowStock).toBe(1);
  });
});

describe("notification service", () => {
  it("updates an unread notification of the same subject instead of adding one, and adds a new one after it was read", () => {
    const { notes, tick } = boot();
    const n = { kind: "print" as const, level: "good" as const, titleKey: "t", params: { a: 1 }, dedupeKey: "k" };
    notes.notify(n);
    tick(1000);
    notes.notify({ ...n, params: { a: 2 } });
    let l = notes.list("all", 10, 0);
    expect(l.notifications).toHaveLength(1);
    expect(l.notifications[0]!.params).toEqual({ a: 2 });
    notes.markRead(l.notifications[0]!.id);
    notes.notify(n);
    l = notes.list("all", 10, 0);
    expect(l.notifications).toHaveLength(2);
    expect(l.unread).toBe(1);
  });

  it("filters, pages, marks read, marks all read and archives", () => {
    const { notes, tick } = boot();
    for (let i = 0; i < 5; i++) {
      tick(1000);
      notes.notify({ kind: "stock", level: "info", titleKey: `t${i}` });
    }
    const all = notes.list("all", 2, 0);
    expect(all.notifications.map((x) => x.titleKey)).toEqual(["t4", "t3"]);
    expect(all.total).toBe(5);
    expect(notes.list("all", 2, 4).notifications.map((x) => x.titleKey)).toEqual(["t0"]);
    notes.markRead(all.notifications[0]!.id);
    expect(notes.list("unread", 10, 0).total).toBe(4);
    notes.archive(all.notifications[1]!.id);
    expect(notes.list("archived", 10, 0).notifications.map((x) => x.titleKey)).toEqual(["t3"]);
    expect(notes.list("all", 10, 0).total).toBe(4);
    expect(notes.markAllRead()).toBe(3);
    expect(notes.unreadCount()).toBe(0);
  });

  it("does not create a kind that is switched off", () => {
    const { notes, prefs, env } = boot();
    const u = env.repo.firstUser()!;
    prefs.update(u.id, { notifications: { printer: false } });
    notes.notify({ kind: "printer", level: "error", titleKey: "x" });
    expect(notes.unreadCount()).toBe(0);
    notes.notify({ kind: "import", level: "info", titleKey: "x" });
    expect(notes.unreadCount()).toBe(1);
  });

  it("emits the unread count on every change", async () => {
    const { notes } = boot();
    const seen: number[] = [];
    notes.on("change", (n: number) => seen.push(n));
    notes.notify({ kind: "stock", level: "info", titleKey: "x" });
    await new Promise((r) => setImmediate(r));
    notes.markAllRead();
    expect(seen).toEqual([1, 0]);
  });

  it("an import with lines waiting notifies once and links to it", () => {
    const { imports, notes } = boot();
    const s = imports.createFromCsv(CSV, "order.csv");
    const n = notes.list("all", 10, 0).notifications;
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "import", titleKey: "notif.import_waiting.title", params: { name: "order.csv", count: 1 }, link: { type: "import", id: s.id } });
  });
});

describe("notification api", () => {
  it("lists, counts, reads, archives and rejects unknown ids", async () => {
    const { app, notes } = boot();
    notes.notify({ kind: "stock", level: "warning", titleKey: "a", link: { type: "spool", id: "s1" } });
    notes.notify({ kind: "print", level: "good", titleKey: "b" });
    expect((await app.inject({ url: "/api/notifications/unread-count" })).json()).toEqual({ unread: 2 });
    const list = (await app.inject({ url: "/api/notifications?filter=unread&limit=1" })).json();
    expect(list.notifications).toHaveLength(1);
    expect(list.total).toBe(2);
    const id = list.notifications[0].id;
    expect((await app.inject({ method: "POST", url: `/api/notifications/${id}/read`, headers: H })).json().readAt).not.toBeNull();
    expect((await app.inject({ url: "/api/notifications/unread-count" })).json()).toEqual({ unread: 1 });
    expect((await app.inject({ method: "POST", url: `/api/notifications/${id}/archive`, headers: H })).json().archivedAt).not.toBeNull();
    expect((await app.inject({ url: "/api/notifications?filter=archived" })).json().total).toBe(1);
    expect((await app.inject({ method: "POST", url: "/api/notifications/nope/read", headers: H })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all", headers: H })).json().unread).toBe(0);
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all" })).statusCode).toBe(403);
  });

  it("is closed without a session", async () => {
    const b = boot();
    const anon = buildApp({ config: { ...loadConfig({ DATA_DIR: b.env.dir, KEY_DIR: b.env.keyDir }), webDir: "x" }, logger: createLogger("silent"), keys: b.env.keys, repo: b.env.repo, db: b.env.handle, printers: b.printers, bambu: undefined as never });
    for (const url of ["/api/notifications", "/api/prefs", "/api/search?q=a"]) expect((await anon.inject({ url })).statusCode).toBe(401);
  });
});

describe("search", () => {
  it("finds spools, filaments, prints and imports, and nothing for an empty query", async () => {
    const { app, inv, env, imports } = boot();
    inv.createSpools({ filament: PLA("Jade White", "#ffffff"), remaining: 500 });
    inv.createSpools({ filament: { ...PLA("Black", "#000000"), material: "PETG", line: "PETG HF" } });
    env.repo.insertJob({ id: "j1", printerId: null, printerName: "X1C", title: "Benchy boat", startedAt: 1, endedAt: 2, state: "finished", percent: 100, layer: null, totalLayers: null, lastSeenAt: 2, source: "live", usageStatus: "booked", totalGrams: null, costTime: null, dedupeKey: null, cloudStatus: null, slotsSeen: [] });
    imports.createFromCsv("manufacturer,material,color,quantity,order_no\nBambu Lab,PLA,Red,1,NL-4412\n", "bambu-order.csv");
    const get = async (q: string) => (await app.inject({ url: `/api/search?q=${encodeURIComponent(q)}` })).json();
    expect((await get("")).spools).toEqual([]);
    const jade = await get("jade white");
    expect(jade.spools).toHaveLength(1);
    expect(jade.spools[0]).toMatchObject({ code: "F-0001", colorName: "Jade White" });
    expect(jade.filaments).toHaveLength(1);
    expect((await get("petg")).spools).toHaveLength(1);
    expect((await get("f-0002")).spools[0].colorName).toBe("Black");
    expect((await get("benchy")).prints[0]).toMatchObject({ id: "j1", title: "Benchy boat" });
    expect((await get("nl-4412")).imports[0]).toMatchObject({ name: "bambu-order.csv", orderNo: "NL-4412" });
    expect((await get("bambu lab")).spools).toHaveLength(2);
    expect((await get("zzzz")).spools).toEqual([]);
    expect((await app.inject({ url: "/api/search?q=bambu&limit=1" })).json().spools).toHaveLength(1);
  });
});

class FakePrinters extends EventEmitter {}
const snap = (id: string, status: PrinterSnapshot["status"]): PrinterSnapshot => ({ id, status, lastError: null, lastMessageAt: 1, summary: {} as never });

describe("printer watch", () => {
  function setup(graceMs = 0) {
    const b = boot();
    const p = b.printers.create({ name: "X1C workshop", host: "10.0.0.5", serial: "01S00A000000000", accessCode: "87654321", connection: "lan" });
    b.env.repo.updatePrinter(p.id, { autoConnect: true });
    const fake = new FakePrinters();
    let now = 1_000_000;
    const watch = new PrinterWatch(fake as never, b.env.repo, b.notes, { graceMs, now: () => now });
    watch.start();
    return { ...b, p, fake, watch, advance: (ms: number) => (now += ms), push: (s: PrinterSnapshot["status"]) => fake.emit("change", snap(p.id, s)) };
  }

  it("says nothing on the first connect, then offline, then back online with how long it was away", () => {
    const t = setup();
    t.push("connecting");
    t.push("connected");
    expect(t.notes.unreadCount()).toBe(0);
    t.push("disconnected");
    t.push("connecting");
    t.advance(7 * 60_000);
    let n = t.notes.list("all", 10, 0).notifications;
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "printer", level: "error", titleKey: "notif.printer_offline.title", params: { printer: "X1C workshop" } });
    t.tick(1000);
    t.push("connected");
    n = t.notes.list("all", 10, 0).notifications;
    expect(n[0]).toMatchObject({ level: "good", titleKey: "notif.printer_online.title", params: { printer: "X1C workshop", minutes: 7 } });
    expect(JSON.stringify(n)).not.toMatch(/87654321|10\.0\.0\.5/);
    t.watch.stop();
  });

  it("a short blip within the grace time is silent, and a deliberate disconnect is not 'offline'", () => {
    const t = setup(60_000);
    t.push("connected");
    t.push("disconnected");
    t.push("connected");
    expect(t.notes.unreadCount()).toBe(0);
    const off = setup(0);
    off.push("connected");
    off.env.repo.updatePrinter(off.p.id, { autoConnect: false });
    off.push("disconnected");
    expect(off.notes.unreadCount()).toBe(0);
    t.watch.stop();
    off.watch.stop();
  });
});
