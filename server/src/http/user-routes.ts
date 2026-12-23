import type { IncomingMessage, ServerResponse } from "node:http";
import type { FastifyInstance, RawServerDefault } from "fastify";
import { z } from "zod";
import { AuthError, type AuthContext } from "../auth/service.js";
import type { NotificationService } from "../notifications/service.js";
import { prefsPatch, type PrefsService } from "../prefs/service.js";
import { DEFAULT_PER_GROUP, type SearchService } from "../search/service.js";

const listQuery = z.object({
  filter: z.enum(["unread", "all", "archived"]).catch("all"),
  limit: z.coerce.number().int().min(1).max(100).catch(30),
  offset: z.coerce.number().int().min(0).catch(0),
});
const idParams = z.object({ id: z.string().min(1).max(64) });
const searchQuery = z.object({
  q: z.string().max(100).catch(""),
  limit: z.coerce.number().int().min(1).max(20).catch(DEFAULT_PER_GROUP),
});

function must(req: { authCtx: AuthContext | null }): AuthContext {
  if (!req.authCtx) throw new AuthError("Sign in required", 401, "unauthenticated");
  return req.authCtx;
}

/** Preferences, notifications and search. Everything here needs a session (the app's onRequest hook checks it). */
export function registerUserRoutes(
  app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, any>,
  prefs: PrefsService,
  notifications: NotificationService,
  search: SearchService,
): void {
  app.get("/api/prefs", async (req) => prefs.get(must(req).user.id));
  app.put("/api/prefs", async (req) => prefs.update(must(req).user.id, prefsPatch.parse(req.body ?? {})));

  app.get("/api/notifications", async (req) => {
    const q = listQuery.parse(req.query);
    return notifications.list(q.filter, q.limit, q.offset);
  });
  app.get("/api/notifications/unread-count", async () => ({ unread: notifications.unreadCount() }));
  app.post("/api/notifications/read-all", async () => ({ marked: notifications.markAllRead(), unread: notifications.unreadCount() }));
  app.post("/api/notifications/:id/read", async (req, reply) => notifications.markRead(idParams.parse(req.params).id) ?? reply.code(404).send({ error: "Notification not found" }));
  app.post("/api/notifications/:id/archive", async (req, reply) => notifications.archive(idParams.parse(req.params).id) ?? reply.code(404).send({ error: "Notification not found" }));

  app.get("/api/search", async (req) => {
    const q = searchQuery.parse(req.query);
    return search.search(q.q, q.limit);
  });
}
