import { useCallback, useEffect, useRef, useState } from "react";
import { api, UNAUTH_EVENT } from "./api";
import { LANDING_KEY, Landing } from "./auth/Landing";
import { UserChip } from "./auth/UserChip";
import { Icon, type IconName } from "./components/Icon";
import { ToastProvider } from "./components/Toast";
import { t, type Key } from "./i18n";
import { AboutScreen } from "./screens/About";
import { BambuScreen } from "./screens/Bambu";
import { ImportScreen } from "./screens/Import";
import { CreateAdminScreen } from "./screens/CreateAdmin";
import { InventoryScreen } from "./screens/Inventory";
import { LoginScreen } from "./screens/Login";
import { PrintersScreen } from "./screens/Printers";
import { PrintsScreen } from "./screens/Prints";
import { parseProfileTab, ProfileScreen, type ProfileTab } from "./screens/Profile";
import { SetupScreen, UnlockScreen } from "./screens/Setup";
import { useAccount, usePrinters } from "./store";
import type { AuthState, AuthUser, ConnStatus, SetupState } from "./types";

type Route = "inventory" | "import" | "printers" | "prints" | "bambu" | "about" | "profile";
const ROUTES: { id: Exclude<Route, "profile">; label: Key; icon: IconName }[] = [
  { id: "inventory", label: "nav.inventory", icon: "box" },
  { id: "import", label: "nav.import", icon: "inbox" },
  { id: "printers", label: "nav.printers", icon: "printer" },
  { id: "prints", label: "nav.prints", icon: "layers" },
  { id: "bambu", label: "nav.bambu", icon: "cloud" },
  { id: "about", label: "nav.about", icon: "info" },
];

interface Where { route: Route; profileTab: ProfileTab }

function routeFromHash(): Where {
  const [path = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [head, sub] = path.split("/");
  if (head === "profile") return { route: "profile", profileTab: parseProfileTab(sub) };
  return { route: head === "import" || head === "printers" || head === "prints" || head === "bambu" || head === "about" ? head : "inventory", profileTab: "account" };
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
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [down, setDown] = useState(false);
  const [landing, setLanding] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const signedIn = useRef(false);
  const first = useRef(true);

  const load = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([api.get<SetupState>("/api/setup/state"), api.get<AuthState>("/api/auth/state")]);
      if (a.user && first.current && sessionStorage.getItem(LANDING_KEY)) setLanding(a.user.displayName);
      sessionStorage.removeItem(LANDING_KEY);
      first.current = false;
      if (signedIn.current && !a.user) setLost(true);
      signedIn.current = !!a.user;
      setSetup(s);
      setAuth(a);
      setDown(false);
    } catch {
      setDown(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!down) return;
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [down, load]);
  // The server ended our session (signed out elsewhere, revoked, expired): show the sign-in page.
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(UNAUTH_EVENT, on);
    return () => window.removeEventListener(UNAUTH_EVENT, on);
  }, [load]);

  const signedInWith = async (u: AuthUser, withLanding: boolean) => {
    setLost(false);
    if (withLanding) setLanding(u.displayName);
    await load();
  };
  const signOut = async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      /* the session may be gone already */
    }
    signedIn.current = false;
    setLanding(null);
    location.hash = "";
    await load();
  };

  let body;
  if (!setup || !auth) {
    body = <div className="fullscreen"><p className="muted" role="status">{down ? t("app.serverDown") : t("app.loading")}</p></div>;
  } else if (!auth.hasUser) {
    // Nobody can sign in yet: keys first (unlock or recovery words), then the admin account.
    if (setup.state === "locked") body = <UnlockScreen onDone={load} />;
    else if (setup.recoveryPending) body = <SetupScreen onDone={load} />;
    else body = <CreateAdminScreen creatable={auth.adminCreatable} onDone={(u) => void signedInWith(u, false)} />;
  } else if (!auth.user) {
    body = <LoginScreen auth={auth} onSignedIn={(u) => void signedInWith(u, true)} notice={lost ? t("login.signedOut") : undefined} />;
  } else if (setup.state === "locked") {
    body = <UnlockScreen onDone={load} />;
  } else {
    body = (
      <>
        <Shell auth={auth} user={auth.user} onUser={() => void load()} onSignOut={() => void signOut()} />
        {landing ? <Landing name={landing} onDone={() => setLanding(null)} /> : null}
      </>
    );
  }
  return <ToastProvider>{body}</ToastProvider>;
}

function Shell({ auth, user, onUser, onSignOut }: { auth: AuthState; user: AuthUser; onUser: (u: AuthUser) => void; onSignOut: () => void }) {
  const [where, setWhere] = useState<Where>(routeFromHash);
  const { route } = where;
  const [theme, setTheme] = useTheme();
  const { printers, loaded, error, reload } = usePrinters(true);
  const { account, setAccount } = useAccount(true);

  useEffect(() => {
    const on = () => setWhere(routeFromHash());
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
        {auth.passwordLogin.mode === "always" && !auth.secure ? <div className="banner"><Icon name="lock" /><span>{t("banner.lan")}</span></div> : null}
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
          <UserChip user={user} onSignOut={onSignOut} />
        </div>
        <div className="screen">
          {route === "inventory" ? <InventoryScreen /> : null}
          {route === "import" ? <ImportScreen /> : null}
          {route === "printers" ? <PrintersScreen printers={printers} loaded={loaded} error={error} reload={reload} /> : null}
          {route === "prints" ? <PrintsScreen /> : null}
          {route === "bambu" ? <BambuScreen account={account} setAccount={setAccount} reloadPrinters={reload} /> : null}
          {route === "about" ? <AboutScreen /> : null}
          {route === "profile" ? <ProfileScreen tab={where.profileTab} user={user} onUser={onUser} /> : null}
        </div>
      </main>
    </div>
  );
}
