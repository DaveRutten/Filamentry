import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { Icon, type IconName } from "./components/Icon";
import { ToastProvider } from "./components/Toast";
import { t, type Key } from "./i18n";
import { AboutScreen } from "./screens/About";
import { BambuScreen } from "./screens/Bambu";
import { ImportScreen } from "./screens/Import";
import { InventoryScreen } from "./screens/Inventory";
import { PrintersScreen } from "./screens/Printers";
import { PrintsScreen } from "./screens/Prints";
import { SetupScreen, UnlockScreen } from "./screens/Setup";
import { useAccount, usePrinters } from "./store";
import type { ConnStatus, SetupState } from "./types";

type Route = "inventory" | "import" | "printers" | "prints" | "bambu" | "about";
const ROUTES: { id: Route; label: Key; icon: IconName }[] = [
  { id: "inventory", label: "nav.inventory", icon: "box" },
  { id: "import", label: "nav.import", icon: "inbox" },
  { id: "printers", label: "nav.printers", icon: "printer" },
  { id: "prints", label: "nav.prints", icon: "layers" },
  { id: "bambu", label: "nav.bambu", icon: "cloud" },
  { id: "about", label: "nav.about", icon: "info" },
];

function routeFromHash(): Route {
  const h = location.hash.replace(/^#\/?/, "").split("/")[0] ?? "";
  return h === "import" || h === "printers" || h === "prints" || h === "bambu" || h === "about" ? h : "inventory";
}

function useTheme() {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem("filamentry.theme") ?? "system");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("filamentry.theme", theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

const statusLabel: Record<ConnStatus, Key> = {
  connected: "status.connected",
  connecting: "status.connecting",
  disconnected: "status.disconnected",
  error: "status.error",
};

export function App() {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [down, setDown] = useState(false);

  const loadSetup = useCallback(async () => {
    try {
      setSetup(await api.get<SetupState>("/api/setup/state"));
      setDown(false);
    } catch {
      setDown(true);
    }
  }, []);

  useEffect(() => { void loadSetup(); }, [loadSetup]);
  useEffect(() => {
    if (!down) return;
    const id = setInterval(() => void loadSetup(), 3000);
    return () => clearInterval(id);
  }, [down, loadSetup]);

  let body;
  if (!setup) {
    body = <div className="fullscreen"><p className="muted" role="status">{down ? t("app.serverDown") : t("app.loading")}</p></div>;
  } else if (setup.state === "locked") {
    body = <UnlockScreen onDone={loadSetup} />;
  } else if (setup.recoveryPending) {
    body = <SetupScreen onDone={loadSetup} />;
  } else {
    body = <Shell />;
  }
  return <ToastProvider>{body}</ToastProvider>;
}

function Shell() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [theme, setTheme] = useTheme();
  const { printers, loaded, error, reload } = usePrinters(true);
  const { account, setAccount } = useAccount(true);

  useEffect(() => {
    const on = () => setRoute(routeFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><b>F</b>{t("app.name")}</div>
        <nav className="nav" aria-label={t("nav.sections")}>
          {ROUTES.map((r) => (
            <a key={r.id} href={`#/${r.id}`} className={route === r.id ? "is-on" : undefined} aria-current={route === r.id ? "page" : undefined}>
              <span className="nav-label"><Icon name={r.icon} />{t(r.label)}</span>
            </a>
          ))}
        </nav>
        <div className="ctrl">
          <span>{t("theme.label")}</span>
          <div className="seg" role="group" aria-label={t("theme.label")}>
            {(["light", "dark", "system"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={theme === v} onClick={() => setTheme(v)}>{t(`theme.${v}`)}</button>
            ))}
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="banner"><Icon name="lock" /><span>{t("banner.test")}</span></div>
        <div className="topbar">
          <div className="pills" aria-label={t("nav.printers")}>
            {printers.length === 0 && loaded ? <span className="chip">{t("status.noPrinters")}</span> : null}
            {printers.map((p) => {
              const s = p.snapshot.status;
              const cls = s === "connected" ? "ok live" : s === "error" ? "warn" : "";
              return <span key={p.id} className={`chip ${cls}`}><span className="dot" />{p.name} · {t(statusLabel[s])}</span>;
            })}
          </div>
          <a className={`chip account-pill ${account?.linked && !account.needsLogin ? "ok" : account?.needsLogin ? "warn" : ""}`} href="#/bambu">
            <span className="dot" />
            {account?.needsLogin ? t("status.accountNeedsLogin") : account?.linked ? t("status.accountLinked") : t("status.accountNone")}
          </a>
        </div>
        <div className="screen">
          {route === "inventory" ? <InventoryScreen /> : null}
          {route === "import" ? <ImportScreen /> : null}
          {route === "printers" ? <PrintersScreen printers={printers} loaded={loaded} error={error} reload={reload} /> : null}
          {route === "prints" ? <PrintsScreen /> : null}
          {route === "bambu" ? <BambuScreen account={account} setAccount={setAccount} reloadPrinters={reload} /> : null}
          {route === "about" ? <AboutScreen /> : null}
        </div>
      </main>
    </div>
  );
}
