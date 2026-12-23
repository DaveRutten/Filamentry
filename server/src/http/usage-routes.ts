import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import { z } from "zod";
import type { UsageService } from "../usage/index.js";

const amsId = z.number().int().min(0).max(127).nullable();
const slotId = z.number().int().min(0).max(15);
const slotBody = z.object({ amsId, slotId });
const assignBody = slotBody.extend({ spoolId: z.string().min(1).max(64), source: z.enum(["manual", "suggestion-confirmed"]).optional() });
const putInBody = slotBody.extend({ printerId: z.string().min(1).max(64) });
const grams = z.number().min(0).max(100_000);
const uuid = z.string().min(1).max(64);
const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).catch(30),
  offset: z.coerce.number().int().min(0).catch(0),
  printerId: z.string().max(64).optional(),
  needsSpool: z.enum(["1", "true", "0", "false"]).optional(),
});

/** Slot and print-usage API. Guards (host, CSRF header, lock state) are the app's onRequest hook. */
export function registerUsageRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, usage: UsageService): void {
  // ---- slots ----
  app.get("/api/slots", async () => ({ slots: usage.slots.slots() }));
  app.get<{ Params: { id: string } }>("/api/printers/:id/slots", async (req) => ({ slots: usage.slots.slots(req.params.id) }));
  app.post<{ Params: { id: string } }>("/api/printers/:id/slots/assign", async (req) => {
    const b = assignBody.parse(req.body);
    return usage.slots.assign(req.params.id, { amsId: b.amsId, slotId: b.slotId }, b.spoolId, b.source);
  });
  app.post<{ Params: { id: string } }>("/api/printers/:id/slots/unassign", async (req) => {
    const b = slotBody.parse(req.body);
    return usage.slots.unassign(req.params.id, b);
  });
  app.post<{ Params: { id: string } }>("/api/spools/:id/put-in", async (req) => {
    const b = putInBody.parse(req.body);
    return usage.slots.putIn(req.params.id, b.printerId, { amsId: b.amsId, slotId: b.slotId });
  });
  app.post<{ Params: { id: string } }>("/api/spools/:id/take-out", async (req, reply) => {
    usage.slots.takeOut(req.params.id);
    return reply.code(204).send();
  });

  // ---- print jobs ----
  app.get("/api/jobs", async (req) => {
    const q = pageQuery.parse(req.query);
    return usage.jobs.listJobs({ limit: q.limit, offset: q.offset, printerId: q.printerId, needsSpool: q.needsSpool === "1" || q.needsSpool === "true" });
  });
  app.post("/api/jobs/import", async (req) => {
    const b = z.object({ days: z.number().int().min(1).max(365).optional(), printerId: z.string().min(1).max(64).optional() }).parse(req.body ?? {});
    return usage.jobs.importFromCloud({ days: b.days ?? 30, printerId: b.printerId });
  });
  app.get<{ Params: { id: string } }>("/api/jobs/:id", async (req) => usage.jobs.jobView(uuid.parse(req.params.id)));
  app.post<{ Params: { id: string } }>("/api/jobs/:id/usage", async (req) => {
    const b = z.object({ amsId, slotId, grams, spoolId: uuid.nullable().optional() }).parse(req.body);
    return usage.jobs.addUsage(req.params.id, b);
  });
  app.patch<{ Params: { id: string; usageId: string } }>("/api/jobs/:id/usage/:usageId", async (req) => {
    const b = z
      .object({ spoolId: uuid.nullable().optional(), grams: grams.optional() })
      .refine((v) => v.spoolId !== undefined || v.grams !== undefined, "Give spoolId, grams or both")
      .parse(req.body);
    return usage.jobs.updateUsage(req.params.id, z.coerce.number().int().positive().parse(req.params.usageId), b);
  });
  app.post<{ Params: { id: string } }>("/api/jobs/:id/book", async (req) => {
    const b = z.object({ spools: z.record(z.string().regex(/^\d+$/), uuid.nullable()).optional() }).parse(req.body ?? {});
    const map: Record<number, string | null> = {};
    for (const [k, v] of Object.entries(b.spools ?? {})) map[Number(k)] = v;
    return usage.jobs.bookJob(req.params.id, map);
  });
  app.post<{ Params: { id: string } }>("/api/jobs/:id/skip", async (req) => usage.jobs.skipJob(req.params.id));
  app.post<{ Params: { id: string } }>("/api/jobs/:id/refresh-usage", async (req) => usage.jobs.refreshUsage(req.params.id));
}
