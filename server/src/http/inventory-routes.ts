import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import { z } from "zod";
import { FINISHES, LOCATION_KINDS, SPOOL_STATUSES } from "../db/schema.js";
import { MATERIAL_SUGGESTIONS } from "../inventory/materials.js";
import type { InventoryService } from "../inventory/service.js";
import { LOW_STOCK } from "../inventory/weights.js";
import type { PrefsService } from "../prefs/service.js";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colour must look like #RRGGBB");
const colors = z.array(hex).min(1).max(4);
const grams = z.number().min(0).max(100_000);
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).nullable();
const id = z.coerce.number().int().positive();

const filamentFields = {
  line: text(80).optional(),
  material: text(40).min(1),
  colorName: text(80).min(1),
  colors,
  finish: z.enum(FINISHES).nullable().optional(),
  diameter: z.number().min(1).max(4).optional(),
  density: z.number().min(0.5).max(5).nullable().optional(),
  netWeight: z.number().min(1).max(100_000).optional(),
  spoolWeight: grams.nullable().optional(),
  bambuIdx: optText(32).optional(),
};
const inlineFilament = z.object({ manufacturerName: text(80).min(1), ...filamentFields });
const createFilament = z.object({ manufacturerName: text(80).min(1).optional(), manufacturerId: id.optional(), ...filamentFields }).refine((v) => (v.manufacturerName === undefined) !== (v.manufacturerId === undefined), "Give either manufacturerName or manufacturerId");
const patchFilament = z.object({ manufacturerId: id.optional(), ...filamentFields }).partial();

const purchase = {
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must look like 2026-12-23").nullable().optional(),
  priceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "Currency must be a 3-letter code").transform((s) => s.toUpperCase()).optional(),
  shop: optText(120).optional(),
  orderNo: optText(80).optional(),
};
const createSpool = z.object({
  filamentId: id.optional(),
  filament: inlineFilament.optional(),
  count: z.number().int().min(1).max(50).optional(),
  remaining: grams.optional(),
  status: z.enum(["sealed", "open"]).optional(),
  locationId: z.number().int().positive().nullable().optional(),
  rfidUuid: optText(64).optional(),
  tagUid: optText(64).optional(),
  notes: optText(2000).optional(),
  ...purchase,
});
const patchSpool = z.object({
  status: z.enum(["sealed", "open"]).optional(),
  locationId: z.number().int().positive().nullable().optional(),
  rfidUuid: optText(64).optional(),
  tagUid: optText(64).optional(),
  notes: optText(2000).optional(),
  ...purchase,
});
const listQuery = z.object({
  q: z.string().max(100).optional(),
  material: z.string().max(40).optional(),
  status: z.enum(SPOOL_STATUSES).optional(),
  locationId: z.union([z.literal("none"), id]).optional(),
  includeArchived: z.enum(["1", "true", "0", "false"]).optional(),
});

/** Inventory API. Guards (host, CSRF header, lock state) are the app's onRequest hook. */
export function registerInventoryRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, inv: InventoryService, prefs?: PrefsService): void {
  // "Running low" follows the signed-in user's threshold in grams.
  app.get("/api/inventory/summary", async (req) => {
    const userId = (req as { authCtx?: { user: { id: string } } | null }).authCtx?.user.id;
    return inv.summary(prefs && userId ? { fraction: LOW_STOCK.fraction, grams: prefs.get(userId).lowStockGrams } : undefined);
  });
  app.get("/api/inventory/ams-candidates", async () => ({ candidates: inv.amsCandidates() }));
  app.get("/api/inventory/materials", async () => ({ materials: MATERIAL_SUGGESTIONS, finishes: FINISHES }));

  app.get("/api/manufacturers", async () => ({ manufacturers: inv.listManufacturers() }));
  app.post("/api/manufacturers", async (req, reply) => {
    const b = z.object({ name: text(80).min(1), emptySpoolWeight: grams.nullable().optional() }).parse(req.body);
    return reply.code(201).send(inv.createManufacturer(b));
  });
  app.patch<{ Params: { id: string } }>("/api/manufacturers/:id", async (req) => {
    const b = z.object({ name: text(80).min(1), emptySpoolWeight: grams.nullable() }).partial().parse(req.body);
    return inv.updateManufacturer(id.parse(req.params.id), b);
  });

  app.get("/api/filaments", async () => ({ filaments: inv.listFilaments() }));
  app.post("/api/filaments", async (req, reply) => reply.code(201).send(inv.createFilament(createFilament.parse(req.body) as Parameters<InventoryService["createFilament"]>[0])));
  app.patch<{ Params: { id: string } }>("/api/filaments/:id", async (req) => inv.updateFilament(id.parse(req.params.id), patchFilament.parse(req.body)));
  app.delete<{ Params: { id: string } }>("/api/filaments/:id", async (req, reply) => {
    inv.deleteFilament(id.parse(req.params.id));
    return reply.code(204).send();
  });

  app.get("/api/locations", async () => ({ locations: inv.listLocations() }));
  app.post("/api/locations", async (req, reply) => {
    const b = z.object({ name: text(60).min(1), kind: z.enum(LOCATION_KINDS).optional(), sort: z.number().int().optional() }).parse(req.body);
    return reply.code(201).send(inv.createLocation(b));
  });
  app.patch<{ Params: { id: string } }>("/api/locations/:id", async (req) => {
    const b = z.object({ name: text(60).min(1), kind: z.enum(LOCATION_KINDS), sort: z.number().int() }).partial().parse(req.body);
    return inv.updateLocation(id.parse(req.params.id), b);
  });
  app.delete<{ Params: { id: string } }>("/api/locations/:id", async (req) => inv.deleteLocation(id.parse(req.params.id)));

  app.get("/api/spools", async (req) => {
    const q = listQuery.parse(req.query);
    return {
      spools: inv.listSpools({
        q: q.q,
        material: q.material,
        status: q.status,
        locationId: q.locationId,
        includeArchived: q.includeArchived === "1" || q.includeArchived === "true",
      }),
    };
  });
  app.post("/api/spools", async (req, reply) => reply.code(201).send({ spools: inv.createSpools(createSpool.parse(req.body)) }));
  app.get<{ Params: { id: string } }>("/api/spools/:id", async (req) => inv.getSpool(req.params.id));
  app.patch<{ Params: { id: string } }>("/api/spools/:id", async (req) => inv.updateSpool(req.params.id, patchSpool.parse(req.body)));
  app.delete<{ Params: { id: string } }>("/api/spools/:id", async (req, reply) => {
    inv.deleteSpool(req.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>("/api/spools/:id/weigh", async (req) => {
    const b = z.object({ grossGrams: z.number().min(0).max(100_000) }).parse(req.body);
    return inv.weigh(req.params.id, b.grossGrams);
  });
  app.post<{ Params: { id: string } }>("/api/spools/:id/adjust", async (req) => {
    const b = z.object({ deltaGrams: z.number().min(-100_000).max(100_000).optional(), setRemaining: grams.optional(), note: optText(500).optional() }).parse(req.body);
    return inv.adjust(req.params.id, b);
  });
  app.post<{ Params: { id: string } }>("/api/spools/:id/opened", async (req) => inv.markOpened(req.params.id));
  app.post<{ Params: { id: string } }>("/api/spools/:id/dried", async (req) => inv.markDried(req.params.id));
  app.post<{ Params: { id: string } }>("/api/spools/:id/empty", async (req) => inv.empty(req.params.id));
  app.post<{ Params: { id: string } }>("/api/spools/:id/restore", async (req) => inv.restore(req.params.id));
  app.post<{ Params: { id: string } }>("/api/spools/:id/archive", async (req) => inv.archive(req.params.id));
  app.post<{ Params: { id: string } }>("/api/spools/:id/unarchive", async (req) => inv.unarchive(req.params.id));
}
