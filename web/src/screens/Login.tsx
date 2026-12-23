import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { LANDING_KEY, reducedMotion } from "../auth/Landing";
import { LoginSpool } from "../auth/LoginSpool";
import { ResetPassword } from "../auth/ResetPassword";
import { offerToSave } from "../auth/savePassword";
import { t, type Key } from "../i18n";
import type { AuthState, AuthUser } from "../types";
import { LogoLockup } from "../shell/Logo";

const LEAVE_MS = 1000;

/** Error code from the provider round trip, read once from ?auth_error= and removed from the address bar. */
function takeCallbackError(): string | null {
  const q = new URLSearchParams(location.search);
  const code = q.get("auth_error");
  if (code === null) return null;
  history.replaceState(null, "", location.pathname + location.hash);
  const key = `login.err.${code}` as Key;
  return t(key) === key ? t("login.err.generic") : t(key);
}

export function LoginScreen({ auth, onSignedIn, notice }: { auth: AuthState; onSignedIn: (u: AuthUser) => void; notice?: string }) {
  const { oidc, passwordLogin } = auth;
  const passwordOk = passwordLogin.allowed;
  const [showPw, setShowPw] = useState(!oidc.enabled);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(takeCallbackError);
  const [resetting, setResetting] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const user = useRef<HTMLInputElement>(null);
  const finish = useRef<(() => void) | null>(null);

  useEffect(() => { if (showPw && passwordOk) user.current?.focus(); }, [showPw, passwordOk]);

  const leave = (u: AuthUser) => {
    if (reducedMotion()) return onSignedIn(u);
    setLeaving(true);
    let called = false;
    const go = () => {
      if (called) return;
      called = true;
      onSignedIn(u);
    };
    finish.current = go;
    setTimeout(go, LEAVE_MS);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ user: AuthUser }>("/api/auth/login", { username, password });
      await offerToSave(r.user.username, password, r.user.displayName);
      setPassword("");
      leave(r.user);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 429) setError(t("login.rateLimited", { s: err.retryAfter ?? 5 }));
      else if (err instanceof ApiError && err.status === 401) setError(t("login.failed"));
      else setError(err instanceof ApiError && err.status === 403 ? (err.code === "password_login_off" ? t("login.passwordOff") : t("login.passwordLan")) : (err as Error).message);
    }
  };

  const startOidc = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ url: string }>("/api/auth/oidc/login");
      sessionStorage.setItem(LANDING_KEY, "1");
      location.href = r.url;
    } catch (err) {
      setBusy(false);
      const key = `login.err.${err instanceof ApiError ? err.code : ""}` as Key;
      setError(t(key) !== key ? t(key) : (err as Error).message);
    }
  };

  const passwordNote =
    passwordOk ? null : passwordLogin.reason === "off" ? (oidc.enabled ? t("login.passwordOff") : t("login.passwordOffNoOidc")) : t("login.passwordLan");

  return (
    <div className={`login${leaving ? " is-leaving" : ""}`} onClick={() => finish.current?.()}>
      <div className="login-spool"><LoginSpool /></div>
      {resetting ? (
        <div className="card login-card">
          <div className="brand"><LogoLockup size={26} /></div>
          <ResetPassword
            onBack={() => setResetting(false)}
            onDone={(name) => { setUsername(name); setPassword(""); setShowPw(true); setError(null); setInfo(t("reset.done", { name })); setResetting(false); }}
          />
        </div>
      ) : (
      <form className="card login-card" onSubmit={submit} method="post" action="#" aria-labelledby="login-title">
        <div className="brand"><LogoLockup size={26} /></div>
        <h1 id="login-title" className="login-title">{t("login.title")}</h1>
        {notice ? <div className="notice" role="status">{notice}</div> : null}
        {info ? <div className="notice" role="status">{info}</div> : null}
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
        {oidc.enabled ? (
          <button type="button" className="btn login-oidc" disabled={busy} onClick={() => void startOidc()}>
            {t("login.oidc", { name: oidc.label })}
          </button>
        ) : null}
        {passwordNote ? <p className="small muted login-note">{passwordNote}</p> : null}
        {passwordOk && oidc.enabled && !showPw ? (
          <button type="button" className="btn quiet login-alt" onClick={() => setShowPw(true)}>{t("login.usePassword")}</button>
        ) : null}
        {passwordOk && showPw ? (
          <>
            {oidc.enabled ? <div className="login-or small muted"><span>{t("login.or")}</span></div> : null}
            <label className="field">
              <span>{t("login.username")}</span>
              <input ref={user} className="input" id="login-username" name="username" value={username} autoComplete="username" autoCapitalize="none" spellCheck={false} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className="field">
              <span>{t("login.password")}</span>
              <input className="input" type="password" id="login-password" name="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button type="submit" className={`btn${oidc.enabled ? " ghost" : ""}`} disabled={busy || !username.trim() || !password}>
              {busy ? t("login.busy") : t("login.submit")}
            </button>
            <button type="button" className="btn quiet login-alt" onClick={() => { setInfo(null); setResetting(true); }}>{t("login.forgot")}</button>
          </>
        ) : null}
      </form>
      )}
      {leaving ? <div className="login-skip small">{t("login.skip")}</div> : null}
    </div>
  );
}
