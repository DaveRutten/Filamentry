import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import { z } from "zod";
import type { CatalogService } from "../catalog/service.js";
import { FINISHES } from "../db/schema.js";
import { CSV_COLUMNS, EXAMPLE_CSV } from "../imports/csv.js";
import type { ImportService } from "../imports/service.js";

const MAX_TEXT = 200_000;
const MAX_CSV = 900_000;
const text = (max: number) => z.string().trim().max(max);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colour must look like #RRGGBB");
const nullableNum = (min: number, max: number) => z.number().min(min).max(max).nullable();

const searchQuery = z.object({
  q: z.string().max(100).optional(),
  brand: z.string().max(80).optional(),
  material: z.string().max(40).optional(),
  color: z.string().max(80).optional(),
  hex: z.string().max(7).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const linePatch = z
  .object({
    data: z
      .object({
        manufacturer: text(80),
        line: text(80),
        material: text(40),
        colorName: text(80),
        colors: z.array(hex).max(4),
        finish: z.enum(FINISHES).nullable(),
        diameter: nullableNum(1, 4),
        density: nullableNum(0.5, 5),
        netWeight: nullableNum(1, 100_000),
        spoolWeight: nullableNum(0, 100_000),
        quantity: z.number().int().min(1).max(50),
        remaining: nullableNum(0, 100_000),
        priceCents: z.number().int().min(0).max(100_000_000).nullable(),
        currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((s) => s.toUpperCase()),
        locationName: text(60).nullable(),
        purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        shop: text(120).nullable(),
        orderNo: text(80).nullable(),
        notes: text(2000).nullable(),
      })
      .partial()
      .optional(),
    matchFilamentId: z.number().int().positive().nullable().optional(),
    locationId: z.number().int().positive().nullable().optional(),
    catalogId: z.number().int().min(0).optional(),
    discarded: z.boolean().optional(),
  })
  .strict();

const uuid = z.string().uuid();

/** Catalogue and import inbox API. Guards (host, CSRF header, lock state) are the app's onRequest hook. */
export function registerImportRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, catalog: CatalogService, imports: ImportService): void {
  app.get("/api/catalog/status", async () => catalog.status());
  app.get("/api/catalog/brands", async () => ({ brands: catalog.brands() }));
  app.get("/api/catalog/search", async (req) => ({ results: catalog.search(searchQuery.parse(req.query)) }));
  app.post("/api/catalog/update", async () => catalog.update());

  app.get("/api/imports", async () => ({ imports: imports.list() }));
  app.get("/api/imports/example.csv", async (_req, reply) => {
    reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="filamentry-import-example.csv"').header("Cache-Control", "no-store");
    return EXAMPLE_CSV;
  });
  app.get("/api/imports/columns", async () => ({ columns: CSV_COLUMNS }));
  app.post("/api/imports/text", async (req, reply) => {
    const b = z.object({ text: z.string().min(1).max(MAX_TEXT) }).parse(req.body);
    return reply.code(201).send(imports.createFromText(b.text));
  });
  app.post("/api/imports/csv", async (req, reply) => {
    const b = z.object({ csv: z.string().min(1).max(MAX_CSV), filename: text(120).optional() }).parse(req.body);
    return reply.code(201).send(imports.createFromCsv(b.csv, b.filename));
  });
  app.post("/api/imports/spoolman", async (req, reply) => {
    const b = z.object({ url: z.string().trim().min(1).max(300) }).parse(req.body);
    return reply.code(201).send(await imports.createFromSpoolman(b.url));
  });

  app.get<{ Params: { id: string } }>("/api/imports/:id", async (req) => imports.get(uuid.parse(req.params.id)));
  app.post<{ Params: { id: string } }>("/api/imports/:id/discard", async (req) => imports.discardImport(uuid.parse(req.params.id)));
  app.post<{ Params: { id: string } }>("/api/imports/:id/confirm", async (req) => {
    const b = z.object({ lineIds: z.array(uuid).max(500).optional(), locationId: z.number().int().positive().nullable().optional() }).parse(req.body ?? {});
    return imports.confirm(uuid.parse(req.params.id), b);
  });
  app.patch<{ Params: { id: string; lineId: string } }>("/api/imports/:id/lines/:lineId", async (req) =>
    imports.updateLine(uuid.parse(req.params.id), uuid.parse(req.params.lineId), linePatch.parse(req.body)),
  );
  app.get<{ Params: { id: string; lineId: string } }>("/api/imports/:id/lines/:lineId/matches", async (req) => imports.matches(uuid.parse(req.params.id), uuid.parse(req.params.lineId)));
}
