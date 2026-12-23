import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePhone } from "./usePhone";
import { api } from "../api";
import { Icon, type IconName } from "../components/Icon";
import { fmtAge, fmtDateTime } from "../format";
import { t, type Key } from "../i18n";
import type { NotifKind } from "../prefs";
import { dayGroup, groupByDay, notifAction, useNotificationList, useUnreadCount, type AppNotification, type NotifFilter } from "./notifications";

const KIND_ICON: Record<NotifKind, IconName> = { print: "layers", stock: "spool", import: "inbox", printer: "printer" };
const TABS: NotifFilter[] = ["unread", "all", "archived"];

function when(n: AppNotification): string {
  const age = Date.now() - n.createdAt;
  return age < 86_400_000 && dayGroup(n.createdAt) === "today" ? fmtAge(n.createdAt) : fmtDateTime(n.createdAt);
}

function Item({ n, onRead, onArchive, onGo }: { n: AppNotification; onRead: () => void; onArchive: () => void; onGo: (hash: string) => void }) {
  const action = notifAction(n);
  const unread = n.readAt === null && n.archivedAt === null;
  return (
    <li className={`notif${unread ? " is-unread" : ""}`}>
      <span className={`notif-ic lvl-${n.level}`} title={t(`notif.level.${n.level}` as Key)}><Icon name={KIND_ICON[n.kind]} /></span>
      <div className="notif-body">
        <div className="notif-title" title={t(n.titleKey as Key, n.params)}>{t(n.titleKey as Key, n.params)}</div>
        {n.bodyKey ? <div className="notif-text small muted" title={t(n.bodyKey as Key, n.params)}>{t(n.bodyKey as Key, n.params)}</div> : null}
        <div className="notif-meta small muted">
          <span className={`notif-lvl lvl-${n.level}`}>{t(`notif.level.${n.level}` as Key)}</span>
          <span>{t(`notif.kind.${n.kind}` as Key)}</span>
          <span className="nowrap">{when(n)}</span>
        </div>
        {action ? <button type="button" className="btn ghost notif-action" onClick={() => onGo(action.hash)}>{t(action.label)}</button> : null}
      </div>
      <div className="notif-tools">
        {unread ? <button type="button" title={t("notif.markRead")} aria-label={t("notif.markRead")} onClick={onRead}><Icon name="check" /></button> : null}
        {n.archivedAt === null ? <button type="button" title={t("notif.archive")} aria-label={t("notif.archive")} onClick={onArchive}><Icon name="archive" /></button> : null}
      </div>
    </li>
  );
}

/** Bell button with the unread badge, and the panel it opens: tabs, "mark all as read", grouped by day. */
export function Bell() {
  const unread = useUnreadCount();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotifFilter>("unread");
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Outside click and Escape. On a phone the panel sits in <body> (the top bar would otherwise be its frame), so it is checked on its own.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node;
      if (!root.current?.contains(el) && !panel.current?.contains(el)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  const list = useNotificationList(tab, open, unread);
  // Opening on the tab that has something to show; closing with the route (a notification's action) is handled by go().
  useEffect(() => { if (open) setTab(unread > 0 ? "unread" : "all"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);

  const go = (id: string, hash: string) => {
    void api.post(`/api/notifications/${id}/read`).catch(() => undefined);
    setOpen(false);
    location.hash = hash;
  };
  const read = (id: string) => { list.patch(id, { readAt: Date.now() }); void api.post(`/api/notifications/${id}/read`).catch(() => list.reload()); };
  const archive = (id: string) => { list.patch(id, tab === "archived" ? { archivedAt: Date.now() } : null); void api.post(`/api/notifications/${id}/archive`).catch(() => list.reload()); };
  const readAll = async () => { await api.post("/api/notifications/read-all").catch(() => undefined); void list.reload(); };
  const wrap = (node: React.ReactElement) => (phone ? createPortal(node, document.body) : node);
  const groups = groupByDay(list.items);
  const label = unread > 0 ? t("notif.bell.unread", { n: unread }) : t("notif.bell");

  return (
    <div className="bell" ref={root}>
      <button ref={button} type="button" className="iconbtn" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((v) => !v)}>
        <Icon name="bell" />
        {unread > 0 ? <span className="bell-badge num">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? wrap(
        <div className="notifs" ref={panel} role="dialog" aria-label={t("notif.title")}>
          <div className="notifs-head">
            <div className="notifs-title">
              <h2>{t("notif.title")}</h2>
              <span className="small muted">{unread > 0 ? t("notif.unreadCount", { n: unread }) : t("notif.allRead")}</span>
            </div>
            <button type="button" className="btn ghost small-btn" disabled={unread === 0} onClick={() => void readAll()}>{t("notif.markAll")}</button>
          </div>
          <div className="notifs-tabs" role="tablist" aria-label={t("notif.title")}>
            {TABS.map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{t(`notif.tab.${id}` as Key)}</button>)}
          </div>
          <div className="notifs-list">
            {list.error ? <p className="notifs-empty">{t("notif.loadFailed")}</p> : null}
            {!list.error && list.loaded && groups.length === 0 ? <p className="notifs-empty">{t(`notif.empty.${tab}` as Key)}</p> : null}
            {groups.map((g) => (
              <section key={g.group}>
                <h3 className="notifs-day">{t(`notif.day.${g.group}` as Key)}</h3>
                <ul>{g.items.map((n) => <Item key={n.id} n={n} onRead={() => read(n.id)} onArchive={() => archive(n.id)} onGo={(h) => go(n.id, h)} />)}</ul>
              </section>
            ))}
            {list.items.length < list.total ? <button type="button" className="btn ghost notifs-more" onClick={() => void list.more()}>{t("notif.more")}</button> : null}
          </div>
          <div className="notifs-foot">
            <a className="small" href="#/profile/notifications" onClick={() => setOpen(false)}>{t("notif.settings")}</a>
          </div>
        </div>,
      ) : null}
    </div>
  );
}
