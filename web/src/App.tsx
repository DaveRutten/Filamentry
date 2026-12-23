import { useCallback, useEffect, useRef, useState } from "react";
import { api, UNAUTH_EVENT } from "./api";
import { LANDING_KEY, Landing } from "./auth/Landing";
import { Icon } from "./components/Icon";
import { ToastProvider } from "./components/Toast";
import { t } from "./i18n";
import { ImportScreen } from "./screens/Import";
import { CreateAdminScreen } from "./screens/CreateAdmin";
import { InventoryScreen } from "./screens/Inventory";
import { OverviewScreen } from "./screens/Overview";
import { LoginScreen } from "./screens/Login";
import { PrintersScreen } from "./screens/Printers";
import { PrintsScreen } from "./screens/Prints";
import { parseProfileTab, ProfileScreen, type ProfileTab } from "./screens/Profile";
import { SetupScreen, UnlockScreen } from "./screens/Setup";
import { PrefsProvider, usePrefs } from "./prefs";
import { useAccount, usePrinters } from "./store";
import { AddSpoolHost } from "./shell/AddSpoolHost";
import { MobileNav } from "./shell/MobileNav";
import { Sidebar } from "./shell/Sidebar";
import { TopBar } from "./shell/TopBar";
import { useResolvedTheme } from "./shell/appearance";
import { useImportPending, useVersion } from "./shell/data";
import { NAV, type Route } from "./shell/routes";
import type { AuthState, AuthUser, SetupState } from "./types";

interface Where { route: Route; profileTab: ProfileTab }

function routeFromHash(): Where {
  const [path = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [head, sub] = path.split("/");
  // The Bambu account and About moved under the profile; the old addresses keep working.
  if (head === "bambu" || head === "about") {
    const tab: ProfileTab = head === "bambu" ? "connections" : "about";
    history.replaceState(null, "", `#/profile/${tab}`);
    return { route: "profile", profileTab: tab };
  }
  if (head === "profile") return { route: "profile", profileTab: parseProfileTab(sub) };
  const bare = path === "";
  const route: Route = head === "overview" || head === "import" || head === "printers" || head === "prints" ? head : bare ? "overview" : "inventory";
  return { route, profileTab: "account" };
}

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
        <PrefsProvider>
          <Shell auth={auth} user={auth.user} onUser={() => void load()} onSignOut={() => void signOut()} />
        </PrefsProvider>
        {landing ? <Landing name={landing} onDone={() => setLanding(null)} /> : null}
      </>
    );
  }
  return <ToastProvider>{body}</ToastProvider>;
}

function Shell({ auth, user, onUser, onSignOut }: { auth: AuthState; user: AuthUser; onUser: (u: AuthUser) => void; onSignOut: () => void }) {
  const [where, setWhere] = useState<Where>(routeFromHash);
  const { route } = where;
  const { prefs, loaded: prefsLoaded } = usePrefs();
  useResolvedTheme(prefs.theme);
  const { printers, loaded, error, reload } = usePrinters(true);
  const { account, setAccount } = useAccount(true);
  const pending = useImportPending();
  const version = useVersion();

  useEffect(() => {
    const on = () => setWhere(routeFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  // Opening the app without a page in the address goes to the start page of the user.
  const startDone = useRef(false);
  useEffect(() => {
    if (!prefsLoaded || startDone.current) return;
    startDone.current = true;
    const bare = location.hash === "" || location.hash === "#" || location.hash === "#/";
    const known = (NAV as { id: string }[]).some((n) => n.id === prefs.startPage);
    if (bare && known) location.replace(`#/${prefs.startPage}`);
  }, [prefsLoaded, prefs.startPage]);
  // A new page starts at the top, so the sticky bar never sits over a half-scrolled screen.
  useEffect(() => { scrollTo(0, 0); }, [route]);
  // A bare address waits for the start page of the user, so the wrong page never flashes.
  const waiting = !prefsLoaded && (location.hash === "" || location.hash === "#" || location.hash === "#/");

  return (
    <div className="shell">
      <Sidebar route={route} pending={pending} printers={printers} loaded={loaded} account={account} version={version} />

      <main className="main">
        {auth.passwordLogin.mode === "always" && !auth.secure ? <div className="banner"><Icon name="lock" /><span>{t("banner.lan")}</span></div> : null}
        <TopBar printers={printers} loaded={loaded} pending={pending} user={user} onSignOut={onSignOut} />
        <div className="screen">
          {waiting ? null : (
            <>
              {route === "overview" ? <OverviewScreen printers={printers} printersLoaded={loaded} /> : null}
              {route === "inventory" ? <InventoryScreen /> : null}
              {route === "import" ? <ImportScreen /> : null}
              {route === "printers" ? <PrintersScreen printers={printers} loaded={loaded} error={error} reload={reload} /> : null}
              {route === "prints" ? <PrintsScreen /> : null}
              {route === "profile" ? <ProfileScreen tab={where.profileTab} user={user} onUser={onUser} account={account} setAccount={setAccount} reloadPrinters={reload} /> : null}
            </>
          )}
        </div>
      </main>
      <MobileNav route={route} pending={pending} onSignOut={onSignOut} />
      <AddSpoolHost />
    </div>
  );
}
