import { useRef, useState, type CSSProperties } from "react";
import { UserChip } from "../auth/UserChip";
import { Icon, type IconName } from "../components/Icon";
import { fmtNumber } from "../format";
import { t } from "../i18n";
import type { PrinterEntry } from "../store";
import type { AuthUser } from "../types";
import { openAddSpool } from "./AddSpoolHost";
import { LogoMark } from "./Logo";
import type { Theme } from "./appearance";
import { useDismiss } from "./useDismiss";

const ACTIVE = new Set(["RUNNING", "PREPARE", "PAUSE"]);
const MAX_PILLS = 2;

function percentOf(p: PrinterEntry): number | null {
  const v = p.snapshot.summary.percent;
  return v === null || v === undefined ? null : Math.max(0, Math.min(100, v));
}
const isPrinting = (p: PrinterEntry) => p.snapshot.status === "connected" && ACTIVE.has(p.snapshot.summary.gcodeState ?? "");

function PrinterPill({ p }: { p: PrinterEntry }) {
  const { status, summary } = p.snapshot;
  const printing = isPrinting(p);
  const pct = percentOf(p);
  let state: string;
  let tone = "";
  if (status === "connected") {
    if (printing) {
      state = summary.gcodeState === "PAUSE" ? t("shell.pill.paused") : pct === null ? t("shell.pill.printing") : `${fmtNumber(pct, { maximumFractionDigits: 0 })}%`;
      tone = "is-live";
    } else {
      state = t("shell.pill.idle");
      tone = "is-ok";
    }
  } else if (status === "connecting") {
    state = t("shell.pill.connecting");
  } else {
    state = t("shell.pill.offline");
    tone = "is-off";
  }
  const job = printing ? summary.subtaskName ?? summary.gcodeFile : null;
  return (
    <a className={`pill ${tone}`} href="#/printers" title={`${p.name}: ${state}${job ? ` · ${job}` : ""}`}>
      <span className="pill-dot" />
      <span className="pill-name">{p.name}</span>
      <span className={`pill-state${/%$/.test(state) ? " num" : ""}`}>{state}</span>
    </a>
  );
}

function LivePills({ printers, loaded }: { printers: PrinterEntry[]; loaded: boolean }) {
  if (!loaded) return null;
  if (printers.length === 0) return <a className="pill pill-none" href="#/printers"><span className="pill-dot" /><span className="pill-name">{t("status.noPrinters")}</span></a>;
  const sorted = [...printers].sort((a, b) => Number(isPrinting(b)) - Number(isPrinting(a)));
  const shown = sorted.slice(0, MAX_PILLS);
  const extra = sorted.length - shown.length;
  return (
    <div className="pills" aria-label={t("nav.printers")}>
      {shown.map((p) => <PrinterPill key={p.id} p={p} />)}
      {extra > 0 ? <a className="pill pill-more" href="#/printers" title={t("shell.pill.more", { n: extra })}><span className="pill-name num">+{extra}</span></a> : null}
    </div>
  );
}

function MenuItem({ icon, title, sub, onClick, badge }: { icon: IconName; title: string; sub: string; onClick: () => void; badge?: number }) {
  return (
    <button type="button" role="menuitem" className="menu-item" onClick={onClick}>
      <span className="menu-item-ic"><Icon name={icon} /></span>
      <span className="menu-item-text">
        <b>{title}{badge ? <span className="badge inline num">{badge}</span> : null}</b>
        <span className="small muted">{sub}</span>
      </span>
    </button>
  );
}

/** One add button; adding from an AMS slot and importing are ways of adding a spool, so they live under the caret. */
function AddMenu({ pending }: { pending: number }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLButtonElement>(null);
  useDismiss(open, root, () => setOpen(false), caret);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div className="addmenu" ref={root}>
      <button type="button" className="addmenu-main" title={t("inv.add")} onClick={() => openAddSpool()}>
        <Icon name="plus" /><span className="addmenu-lbl">{t("inv.add")}</span>
      </button>
      <button ref={caret} type="button" className="addmenu-caret" aria-haspopup="menu" aria-expanded={open} aria-label={t("shell.add.more")} onClick={() => setOpen((v) => !v)}>
        <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M3.5 5.5 7 9l3.5-3.5" /></svg>
        {pending > 0 ? <span className="badge num" title={t("shell.add.importSub", { n: pending })}>{pending}</span> : null}
      </button>
      {open ? (
        <div className="menu menu-wide" role="menu">
          <MenuItem icon="plus" title={t("inv.add")} sub={t("shell.add.spoolSub")} onClick={pick(() => openAddSpool())} />
          <MenuItem icon="printer" title={t("shell.add.ams")} sub={t("shell.add.amsSub")} onClick={pick(() => openAddSpool("ams"))} />
          <MenuItem icon="inbox" title={t("nav.import")} sub={pending > 0 ? t("shell.add.importSub", { n: pending }) : t("shell.add.importIdle")} badge={pending} onClick={pick(() => { location.hash = "#/import"; })} />
        </div>
      ) : null}
    </div>
  );
}

interface Props {
  printers: PrinterEntry[];
  loaded: boolean;
  pending: number;
  user: AuthUser;
  theme: Theme;
  onTheme: (v: Theme) => void;
  onSignOut: () => void;
}

export function TopBar({ printers, loaded, pending, user, theme, onTheme, onSignOut }: Props) {
  // The bar itself shows the progress of the print that is furthest along.
  const running = printers.filter(isPrinting).map(percentOf).filter((v): v is number => v !== null);
  const prog = running.length ? Math.max(...running) : 0;
  return (
    <div className="topbar" style={{ "--prog": prog / 100 } as CSSProperties}>
      <a className="topbar-mark" href="#/inventory" aria-label={t("app.name")}><LogoMark size={26} /></a>
      {/* Left part: reserved for the search field (part B). */}
      <div className="topbar-grow" />
      <LivePills printers={printers} loaded={loaded} />
      <AddMenu pending={pending} />
      {/* Room for the notification bell (part B) sits here, before the avatar. */}
      <UserChip user={user} theme={theme} onTheme={onTheme} onSignOut={onSignOut} />
    </div>
  );
}
