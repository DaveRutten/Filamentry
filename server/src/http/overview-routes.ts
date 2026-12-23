import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import { z } from "zod";
import type { OverviewService } from "../overview/service.js";

const recentQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).catch(6) });

/** Figures for the overview page. Guards (host, CSRF header, session) are the app's onRequest hook. */
export function registerOverviewRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, overview: OverviewService): void {
  app.get("/api/overview/costs", async () => overview.costs());
  app.get("/api/overview/recent-prints", async (req) => ({ prints: overview.recentPrints(recentQuery.parse(req.query).limit) }));
}
