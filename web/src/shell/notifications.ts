import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { subscribe } from "../events";
import type { Key } from "../i18n";
import type { NotifKind } from "../prefs";

export type NotifLevel = "info" | "good" | "warning" | "error";
export type NotifFilter = "unread" | "all" | "archived";
export type NotifLinkType = "spool" | "job" | "import" | "printer" | "prints";

export interface AppNotification {
  id: string;
  kind: NotifKind;
  level: NotifLevel;
  titleKey: string;
  bodyKey: string | null;
  params: Record<string, string | number>;
  link: { type: NotifLinkType; id: string | null } | null;
  createdAt: number;
  readAt: number | null;
  archivedAt: number | null;
}

export type DayGroup = "today" | "yesterday" | "earlier";

const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function dayGroup(at: number, now: number = Date.now()): DayGroup {
  const today = startOfDay(now);
  if (at >= today) return "today";
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  return at >= yesterday.getTime() ? "yesterday" : "earlier";
}

/** Items (already newest first) in the groups Today, Yesterday and Earlier; empty groups are left out. */
export function groupByDay<T extends { createdAt: number }>(items: T[], now: number = Date.now()): { group: DayGroup; items: T[] }[] {
  const out: { group: DayGroup; items: T[] }[] = [];
  for (const g of ["today", "yesterday", "earlier"] as const) {
    const list = items.filter((n) => dayGroup(n.createdAt, now) === g);
    if (list.length) out.push({ group: g, items: list });
  }
  return out;
}

/** Where a notification's action goes, and what the button says. Null when there is nothing to open. */
export function notifAction(n: Pick<AppNotification, "link" | "params">): { label: Key; hash: string } | null {
  const l = n.link;
  if (!l) return null;
  switch (l.type) {
    case "spool": {
      const code = typeof n.params.code === "string" ? n.params.code : null;
      return { label: "notif.action.spool", hash: code ? `#/s/${encodeURIComponent(code)}` : "#/inventory" };
    }
    case "job":
      return { label: "notif.action.job", hash: l.id ? `#/prints/${encodeURIComponent(l.id)}` : "#/prints" };
    case "prints":
      return { label: "notif.action.prints", hash: "#/prints" };
    case "import":
      return { label: "notif.action.import", hash: l.id ? `#/import/${encodeURIComponent(l.id)}` : "#/import" };
    case "printer":
      return { label: "notif.action.printer", hash: "#/printers" };
  }
}

/** The unread count, live: loaded once, then pushed by the server over the event stream. */
export function useUnreadCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    api.get<{ unread: number }>("/api/notifications/unread-count").then((r) => { if (alive) setN(r.unread); }, () => undefined);
    const off = subscribe("notifications", (d) => setN((d as { unread: number }).unread));
    return () => { alive = false; off(); };
  }, []);
  return n;
}

const PAGE = 30;

/** One page-by-page list of notifications for a filter. Reloads when the unread count changes (something new, or read elsewhere). */
export function useNotificationList(filter: NotifFilter, active: boolean, unread: number) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async (count: number) => {
    try {
      const r = await api.get<{ notifications: AppNotification[]; total: number }>(`/api/notifications?filter=${filter}&limit=${count}&offset=0`);
      setItems(r.notifications);
      setTotal(r.total);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
    }
  }, [filter]);

  useEffect(() => {
    if (!active) return;
    setLoaded(false);
    void load(PAGE);
  }, [active, filter, load]);
  // A change of the unread count while the panel is open: show it.
  useEffect(() => {
    if (active) void load(Math.max(PAGE, items.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  const more = () => load(items.length + PAGE);
  const patch = (id: string, next: Partial<AppNotification> | null) =>
    setItems((l) => (next === null ? l.filter((x) => x.id !== id) : l.map((x) => (x.id === id ? { ...x, ...next } : x))));
  return { items, total, loaded, error, more, patch, reload: () => load(Math.max(PAGE, items.length)) };
}
