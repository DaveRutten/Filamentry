import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import type { Repo } from "../db/repo.js";
import { labelSettingsPatch, readLabelSettings, writeLabelSettings } from "../settings/labels.js";

/** Settings API. Guards (host, CSRF header, lock state) are the app's onRequest hook. */
export function registerSettingsRoutes(app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>, repo: Repo): void {
  app.get("/api/settings/labels", async () => readLabelSettings(repo));
  app.put("/api/settings/labels", async (req) => writeLabelSettings(repo, labelSettingsPatch.parse(req.body ?? {})));
}
