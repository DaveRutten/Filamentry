import { t, type Key } from "../i18n";
import type { PrinterEntry } from "../store";
import type { BambuAccount, ConnStatus } from "../types";
import { Heart } from "./Heart";
import { LogoLockup } from "./Logo";
import { NAV, type Route } from "./routes";

const GITHUB = "https://github.com/DaveRutten/Filamentry";

const statusLabel: Record<ConnStatus, Key> = {
  connected: "status.connected",
  connecting: "status.connecting",
  disconnected: "status.disconnected",
  error: "status.error",
};

function connection(printers: PrinterEntry[], loaded: boolean): { text: string; live: boolean; tone: "" | "warn" } | null {
  if (!loaded) return null;
  if (printers.length === 0) return { text: t("status.noPrinters"), live: false, tone: "" };
  const up = printers.filter((p) => p.snapshot.status === "connected").length;
  if (printers.length === 1) {
    const p = printers[0]!;
    return { text: `${p.name} · ${t(statusLabel[p.snapshot.status])}`, live: up === 1, tone: p.snapshot.status === "error" ? "warn" : "" };
  }
  return up === printers.length
    ? { text: t("shell.conn.all", { n: up }), live: true, tone: "" }
    : { text: t("shell.conn.some", { k: up, n: printers.length }), live: up > 0, tone: up === 0 ? "warn" : "" };
}

interface Props {
  route: Route;
  pending: number;
  printers: PrinterEntry[];
  loaded: boolean;
  account: BambuAccount | null;
  version: string | null;
}

export function Sidebar({ route, pending, printers, loaded, account, version }: Props) {
  const conn = connection(printers, loaded);
  const accountTone = account?.needsLogin ? "warn" : account?.linked ? "ok" : "";
  return (
    <aside className="side">
      <a className="brand" href="#/inventory" aria-label={t("app.name")}><LogoLockup size={26} /></a>
      <nav className="nav" aria-label={t("nav.sections")}>
        {NAV.map((r) => (
          <a key={r.id} href={`#/${r.id}`} className={route === r.id ? "is-on" : undefined} aria-current={route === r.id ? "page" : undefined}>
            <span className="nav-label">{t(r.label)}</span>
            {r.id === "import" && pending > 0 ? <span className="nav-badge num" title={t("shell.add.importSub", { n: pending })}>{pending}</span> : null}
          </a>
        ))}
      </nav>
      <div className="side-foot">
        {conn ? (
          <a className={`conn${conn.tone ? ` is-${conn.tone}` : ""}`} href="#/printers" title={conn.text}>
            <span className={`dot${conn.live ? " is-live" : ""}`} />
            <span className="conn-text">{conn.text}</span>
          </a>
        ) : null}
        <a className={`chip account-pill ${accountTone}`} href="#/profile/connections" title={t("status.account")}>
          <span className="dot" />
          <span className="conn-text">{account?.needsLogin ? t("status.accountNeedsLogin") : account?.linked ? t("status.accountLinked") : t("status.accountNone")}</span>
        </a>
        <div className="version">
          <a href={GITHUB} target="_blank" rel="noopener noreferrer" title={t("about.github")}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="currentColor">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
            </svg>
            <span className="num">{version ? `Filamentry ${version}` : "Filamentry"}</span>
          </a>
          <a className="support" href="#/profile/about" title={t("user.support")} aria-label={t("user.support")}><Heart size={16} /></a>
        </div>
      </div>
    </aside>
  );
}
