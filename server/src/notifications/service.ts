import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { NotificationRow, Repo, SpoolEventRow } from "../db/repo.js";
import type { NotificationKind, NotificationLevel, NotificationLink } from "../db/schema.js";
import { computeRemaining, inStock, isLow, LOW_STOCK } from "../inventory/weights.js";
import type { PrefsService } from "../prefs/service.js";

export type NotifyParams = Record<string, string | number>;

export interface NotifyInput {
  kind: NotificationKind;
  level: NotificationLevel;
  /** i18n keys, translated in the web app. Never put secrets (access codes, addresses, tokens) in params. */
  titleKey: string;
  bodyKey?: string;
  params?: NotifyParams;
  link?: { type: NotificationLink; id?: string } | null;
  /** Same key while unread: the existing notification is updated instead of adding another. */
  dedupeKey?: string;
}

/** What the services that raise notifications need. */
export interface Notifier {
  notify(input: NotifyInput): void;
}

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  level: NotificationLevel;
  titleKey: string;
  bodyKey: string | null;
  params: NotifyParams;
  link: { type: NotificationLink; id: string | null } | null;
  createdAt: number;
  readAt: number | null;
  archivedAt: number | null;
}

export type NotificationFilter = "unread" | "all" | "archived";
const KEEP = 500;

const view = (r: NotificationRow): NotificationView => ({
  id: r.id,
  kind: r.kind,
  level: r.level,
  titleKey: r.titleKey,
  bodyKey: r.bodyKey,
  params: r.params,
  link: r.linkType ? { type: r.linkType, id: r.linkId } : null,
  createdAt: r.createdAt,
  readAt: r.readAt,
  archivedAt: r.archivedAt,
});

/**
 * Creates and serves notifications. Emits "change" with the unread count after every change.
 * The per-kind switches of the owner's preferences decide whether a kind is created at all.
 */
export class NotificationService extends EventEmitter implements Notifier {
  private unsubscribe: () => void;

  constructor(
    private readonly repo: Repo,
    private readonly prefs: PrefsService,
    private readonly now: () => number = Date.now,
  ) {
    super();
    // one listener per open events stream (browser tab)
    this.setMaxListeners(0);
    this.unsubscribe = repo.onSpoolEvent((e) => this.onSpoolEvent(e));
  }

  close(): void {
    this.unsubscribe();
    this.removeAllListeners();
  }

  notify(input: NotifyInput): void {
    try {
      if (!this.prefs.owner().notifications[input.kind]) return;
      const at = this.now();
      const link = input.link ?? null;
      const existing = input.dedupeKey ? this.repo.findOpenNotification(input.dedupeKey) : null;
      const fields = {
        kind: input.kind,
        level: input.level,
        titleKey: input.titleKey,
        bodyKey: input.bodyKey ?? null,
        params: input.params ?? {},
        linkType: link?.type ?? null,
        linkId: link?.id ?? null,
        createdAt: at,
      };
      if (existing) this.repo.updateNotification(existing.id, fields);
      else {
        this.repo.insertNotification({ id: randomUUID(), userId: null, dedupeKey: input.dedupeKey ?? null, readAt: null, archivedAt: null, ...fields });
        this.repo.pruneNotifications(KEEP);
      }
      // notify() can run inside the caller's transaction: announce the count once that has settled
      setImmediate(() => this.emit("change", this.unreadCount()));
    } catch {
      // A notification must never break the action that raised it.
    }
  }

  unreadCount(): number {
    return this.repo.countNotifications("unread");
  }

  list(filter: NotificationFilter, limit: number, offset: number): { notifications: NotificationView[]; total: number; unread: number } {
    return {
      notifications: this.repo.listNotifications(filter, limit, offset).map(view),
      total: this.repo.countNotifications(filter),
      unread: this.unreadCount(),
    };
  }

  markRead(id: string): NotificationView | null {
    const r = this.repo.getNotification(id);
    if (!r) return null;
    if (r.readAt === null) this.repo.updateNotification(id, { readAt: this.now() });
    this.emit("change", this.unreadCount());
    return view(this.repo.getNotification(id)!);
  }

  markAllRead(): number {
    const n = this.repo.markAllNotificationsRead(this.now());
    this.emit("change", this.unreadCount());
    return n;
  }

  /** Archiving also marks it read. */
  archive(id: string): NotificationView | null {
    const r = this.repo.getNotification(id);
    if (!r) return null;
    this.repo.updateNotification(id, { archivedAt: r.archivedAt ?? this.now(), readAt: r.readAt ?? this.now() });
    this.emit("change", this.unreadCount());
    return view(this.repo.getNotification(id)!);
  }

  // ---- stock ----

  /** A spool that falls below the low-stock threshold because of this event. */
  private onSpoolEvent(e: Omit<SpoolEventRow, "id">): void {
    if (e.deltaGrams >= 0 || (e.kind !== "used" && e.kind !== "adjusted" && e.kind !== "weighed")) return;
    try {
      const j = this.repo.getSpool(e.spoolId);
      if (!j || !inStock(j.spool.status)) return;
      const limits = { fraction: LOW_STOCK.fraction, grams: this.prefs.owner().lowStockGrams };
      const now = computeRemaining(j.spool.initialWeight, j.deltaSum).remaining;
      const before = computeRemaining(j.spool.initialWeight, j.deltaSum - e.deltaGrams).remaining;
      if (!isLow(now, j.filament.netWeight, limits) || isLow(before, j.filament.netWeight, limits)) return;
      this.notify({
        kind: "stock",
        level: "warning",
        titleKey: "notif.low.title",
        bodyKey: "notif.low.body",
        params: { code: j.spool.code, brand: j.manufacturer.name, material: j.filament.material, color: j.filament.colorName, grams: Math.round(now) },
        link: { type: "spool", id: j.spool.id },
        dedupeKey: `low:${j.spool.id}`,
      });
    } catch {
      // see notify()
    }
  }
}
