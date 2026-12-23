import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { StrengthMeter } from "./CreateAdmin";
import { describeAgent, PASSWORD_MIN } from "../auth/strength";
import { copyText } from "../clipboard";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { fmtAge, fmtDateTime } from "../format";
import { t, type Key } from "../i18n";
import type { AuthSettings, AuthUser, BambuAccount, PasswordMode, SessionInfo } from "../types";
import { AboutTab, AppearanceTab, ConnectionsTab, LabelsTab, NotificationsTab } from "./ProfileSettings";

export type ProfileTab = "account" | "sessions" | "signin" | "appearance" | "notifications" | "connections" | "labels" | "about";
const TABS: ProfileTab[] = ["account", "sessions", "signin", "appearance", "notifications", "connections", "labels", "about"];

export function parseProfileTab(segment: string | undefined): ProfileTab {
  return TABS.includes(segment as ProfileTab) ? (segment as ProfileTab) : "account";
}

interface ProfileProps {
  tab: ProfileTab;
  user: AuthUser;
  onUser: (u: AuthUser) => void;
  account: BambuAccount | null;
  setAccount: (a: BambuAccount) => void;
  reloadPrinters: () => Promise<void>;
}

export function ProfileScreen({ tab, user, onUser, account, setAccount, reloadPrinters }: ProfileProps) {
  return (
    <>
      <header>
        <h1 className="page-title">{t("profile.title")}</h1>
        <p className="lede">{t("profile.lede")}</p>
      </header>
      <div className="tabs" role="tablist" aria-label={t("profile.tabs")}>
        {TABS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { location.hash = id === "account" ? "#/profile" : `#/profile/${id}`; }}>
            {t(`profile.tab.${id}` as Key)}
          </button>
        ))}
      </div>
      {tab === "account" ? <AccountTab user={user} onUser={onUser} /> : null}
      {tab === "sessions" ? <SessionsTab /> : null}
      {tab === "signin" ? <SignInTab /> : null}
      {tab === "appearance" ? <AppearanceTab /> : null}
      {tab === "notifications" ? <NotificationsTab /> : null}
      {tab === "connections" ? <ConnectionsTab account={account} setAccount={setAccount} reloadPrinters={reloadPrinters} /> : null}
      {tab === "labels" ? <LabelsTab /> : null}
      {tab === "about" ? <AboutTab /> : null}
    </>
  );
}

function message(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : String(e);
}

// ---------- account ----------

function AccountTab({ user, onUser }: { user: AuthUser; onUser: (u: AuthUser) => void }) {
  const toast = useToast();
  const [name, setName] = useState(user.displayName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameError(null);
    try {
      const r = await api.patch<{ user: AuthUser }>("/api/auth/profile", { displayName: name });
      onUser(r.user);
      toast(t("profile.saved"));
    } catch (err) {
      setNameError(message(err));
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setBusy(true);
    try {
      await api.post("/api/auth/password", { current, next });
      setCurrent("");
      setNext("");
      setRepeat("");
      toast(t("profile.passwordChanged"));
    } catch (err) {
      setPwError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const mismatch = repeat !== "" && repeat !== next;
  return (
    <div className="stack">
      <form className="card stack" onSubmit={saveName}>
        <h2 className="panel-title">{t("profile.account.title")}</h2>
        <div className="form-grid">
          <label className="field">
            <span>{t("profile.username")}</span>
            <input className="input mono" value={user.username} readOnly />
          </label>
          <label className="field">
            <span>{t("profile.displayName")}</span>
            <input className="input" value={name} maxLength={60} autoComplete="name" onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
        {nameError ? <div className="notice warn" role="alert">{nameError}</div> : null}
        <div className="row end">
          <button type="submit" className="btn" disabled={!name.trim() || name.trim() === user.displayName}>{t("common.save")}</button>
        </div>
      </form>

      <form className="card stack" onSubmit={changePassword}>
        <h2 className="panel-title">{t("profile.password.title")}</h2>
        <input type="text" name="username" value={user.username} autoComplete="username" readOnly hidden />
        <label className="field narrow-md">
          <span>{t("profile.current")}</span>
          <input className="input" type="password" value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label className="field narrow-md">
          <span>{t("profile.new")}</span>
          <input className="input" type="password" value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </label>
        <StrengthMeter password={next} username={user.username} />
        <p className="small muted measure">{t("admin.passwordHint")}</p>
        <label className="field narrow-md">
          <span>{t("profile.repeat")}</span>
          <input className="input" type="password" value={repeat} autoComplete="new-password" aria-invalid={mismatch} onChange={(e) => setRepeat(e.target.value)} />
          {mismatch ? <span className="small warn-text" role="alert">{t("admin.mismatch")}</span> : null}
        </label>
        {pwError ? <div className="notice warn" role="alert">{pwError}</div> : null}
        <div className="row end">
          <button type="submit" className="btn" disabled={busy || !current || next.length < PASSWORD_MIN || next !== repeat}>{t("profile.changePassword")}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- sessions ----------

function SessionsTab() {
  const toast = useToast();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions((await api.get<{ sessions: SessionInfo[] }>("/api/auth/sessions")).sessions);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const revoke = async (id: string) => {
    try {
      await api.del(`/api/auth/sessions/${id}`);
      toast(t("profile.sessions.ended"));
    } catch (e) {
      setError(message(e));
    }
    void load();
  };
  const revokeOthers = async () => {
    try {
      await api.post("/api/auth/sessions/revoke-others");
      toast(t("profile.sessions.othersEnded"));
    } catch (e) {
      setError(message(e));
    }
    void load();
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  return (
    <div className="card stack">
      <div className="head-row">
        <div>
          <h2 className="panel-title">{t("profile.sessions.title")}</h2>
          <p className="lede">{t("profile.sessions.lede")}</p>
        </div>
        <button type="button" className="btn ghost" disabled={others === 0} onClick={() => void revokeOthers()}>{t("profile.sessions.revokeOthers")}</button>
      </div>
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      <ul className="sessions">
        {(sessions ?? []).map((s) => {
          const a = describeAgent(s.userAgent);
          const device = [a.browser, a.os].filter(Boolean).join(" · ") || t("profile.sessions.unknownDevice");
          return (
            <li key={s.id} className="session">
              <div className="session-main">
                <div className="session-title">
                  <b>{device}</b>
                  {s.current ? <span className="chip ok"><span className="dot" />{t("profile.sessions.thisDevice")}</span> : null}
                </div>
                <div className="small muted session-meta">
                  <span className="mono">{s.ip || "–"}</span>
                  <span>{t(`profile.sessions.method.${s.method}` as Key)}</span>
                  <span title={fmtDateTime(s.lastSeenAt)}>{t("profile.sessions.lastActive", { when: fmtAge(s.lastSeenAt) })}</span>
                  <span title={fmtDateTime(s.createdAt)}>{t("profile.sessions.signedIn", { when: fmtAge(s.createdAt) })}</span>
                </div>
              </div>
              {s.current ? null : <button type="button" className="btn quiet" onClick={() => void revoke(s.id)}>{t("profile.sessions.revoke")}</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- sign-in settings ----------

const MODES: PasswordMode[] = ["always", "lan", "off"];

function SignInTab() {
  const toast = useToast();
  const [s, setS] = useState<AuthSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setS(await api.get<AuthSettings>("/api/auth/settings"));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Back from the provider after linking: tell the user once and clean the address.
  useEffect(() => {
    if (location.hash.includes("linked=1")) {
      history.replaceState(null, "", `${location.pathname}#/profile/signin`);
      void load().then(() => toast(t("profile.oidc.linkedOk")));
    }
  }, [load, toast]);

  if (!s) return error ? <div className="notice warn" role="alert">{error}</div> : <p className="muted" role="status">{t("app.loading")}</p>;
  return (
    <div className="stack">
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      <PasswordModeCard s={s} onChange={setS} setError={setError} />
      <OidcCard s={s} onChange={setS} reload={load} setError={setError} />
    </div>
  );
}

function PasswordModeCard({ s, onChange, setError }: { s: AuthSettings; onChange: (s: AuthSettings) => void; setError: (e: string | null) => void }) {
  const toast = useToast();
  const canOff = s.oidc.usable && s.oidc.linked && s.oidc.verifiedAt !== null;
  const pick = async (mode: PasswordMode) => {
    if (mode === s.passwordMode) return;
    setError(null);
    try {
      onChange(await api.put<AuthSettings>("/api/auth/settings", { passwordMode: mode }));
      toast(t("profile.signin.modeSaved"));
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <section className="card stack" aria-labelledby="pw-mode">
      <div>
        <h2 className="panel-title" id="pw-mode">{t("profile.signin.password.title")}</h2>
        <p className="lede">{t("profile.signin.password.lede")}</p>
      </div>
      <div className="choices" role="radiogroup" aria-label={t("profile.signin.mode")}>
        {MODES.map((m) => {
          const disabled = m === "off" && !canOff && s.passwordMode !== "off";
          return (
            <label key={m} className={`choice${s.passwordMode === m ? " is-on" : ""}${disabled ? " is-disabled" : ""}`}>
              <input type="radio" name="pw-mode" className="check" checked={s.passwordMode === m} disabled={disabled} onChange={() => void pick(m)} />
              <span>
                <b>{t(`profile.signin.mode.${m}` as Key)}</b>
                <span className="small muted">{t(`profile.signin.mode.${m}Hint` as Key)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {!canOff && s.passwordMode !== "off" ? <p className="small muted">{t("profile.signin.offNeeds")}</p> : null}
      {s.passwordForcedByEnv ? <div className="notice" role="note"><Icon name="lock" /><span>{t("profile.signin.forced")}</span></div> : null}
      {s.passwordMode === "always" && !s.secure ? <div className="notice warn" role="note"><Icon name="lock" /><span>{t("profile.signin.httpsWarn")}</span></div> : null}
      {s.passwordMode === "lan" && s.trustedProxies === 0 ? <p className="small muted">{t("profile.signin.proxyWarn")}</p> : null}
    </section>
  );
}

function OidcCard({ s, onChange, reload, setError }: { s: AuthSettings; onChange: (s: AuthSettings) => void; reload: () => Promise<void>; setError: (e: string | null) => void }) {
  const toast = useToast();
  const o = s.oidc;
  const [issuer, setIssuer] = useState(o.issuer);
  const [clientId, setClientId] = useState(o.clientId);
  const [secret, setSecret] = useState("");
  const [label, setLabel] = useState(o.label);
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [copied, setCopied] = useState(false);

  const dirty = issuer.trim() !== o.issuer || clientId.trim() !== o.clientId || label.trim() !== o.label || secret.trim() !== "";
  const complete = issuer.trim() !== "" && clientId.trim() !== "" && (secret.trim() !== "" || o.clientSecretHint !== null);
  const name = o.label || "Pocket ID";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setTestResult(null);
    try {
      const next = await api.put<AuthSettings>("/api/auth/settings", { oidc: { issuer, clientId, label, ...(secret.trim() ? { clientSecret: secret.trim() } : {}) } });
      setSecret("");
      onChange(next);
      toast(t("profile.oidc.saved"));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setTestResult(null);
    try {
      const r = await api.post<{ issuer: string }>("/api/auth/oidc/test");
      setTestResult({ ok: true, text: t("profile.oidc.testOk", { issuer: r.issuer }) });
    } catch (err) {
      setTestResult({ ok: false, text: message(err) });
    } finally {
      setBusy(false);
    }
  };

  const link = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ url: string }>("/api/auth/oidc/link");
      location.href = r.url;
    } catch (err) {
      setBusy(false);
      setError(message(err));
    }
  };

  const unlink = async () => {
    setError(null);
    try {
      await api.del("/api/auth/oidc/link");
      toast(t("profile.oidc.unlinked"));
      await reload();
    } catch (err) {
      setError(message(err));
    }
  };

  const remove = async () => {
    setError(null);
    try {
      onChange(await api.put<AuthSettings>("/api/auth/settings", { oidc: null }));
      setIssuer("");
      setClientId("");
      setSecret("");
      setConfirmRemove(false);
      setTestResult(null);
      toast(t("profile.oidc.removed"));
    } catch (err) {
      setError(message(err));
    }
  };

  const copy = async () => {
    if (await copyText(s.redirectUri)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <section className="card stack" aria-labelledby="oidc-title">
      <div className="head-row">
        <div>
          <h2 className="panel-title" id="oidc-title">{t("profile.oidc.title")}</h2>
          <p className="lede">{t("profile.oidc.lede")}</p>
        </div>
        {o.configured ? (
          <div className="row">
            <span className={`chip ${o.linked ? "ok" : ""}`}><span className="dot" />{o.linked ? t("profile.oidc.linked") : t("profile.oidc.notLinked")}</span>
            <span className={`chip ${o.verifiedAt ? "ok" : ""}`}><span className="dot" />{o.verifiedAt ? t("profile.oidc.verified") : t("profile.oidc.notVerified")}</span>
          </div>
        ) : null}
      </div>

      <div className="field">
        <span>{t("profile.oidc.redirect")}</span>
        <div className="copyline">
          <input className="input mono" readOnly value={s.redirectUri} aria-label={t("profile.oidc.redirect")} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
          <button type="button" className="btn" onClick={() => void copy()}><Icon name={copied ? "check" : "copy"} />{copied ? t("setup.copied") : t("setup.copy")}</button>
        </div>
        <span className="small muted">{t("profile.oidc.redirectHint")}</span>
      </div>

      <form className="stack" onSubmit={save}>
        <div className="form-grid">
          <label className="field">
            <span>{t("profile.oidc.issuer")}</span>
            <input className="input mono" value={issuer} placeholder="https://id.example.com" autoComplete="off" spellCheck={false} onChange={(e) => setIssuer(e.target.value)} />
            <span className="small muted">{t("profile.oidc.issuerHint")}</span>
          </label>
          <label className="field">
            <span>{t("profile.oidc.clientId")}</span>
            <input className="input mono" value={clientId} autoComplete="off" spellCheck={false} onChange={(e) => setClientId(e.target.value)} />
          </label>
          <label className="field">
            <span>{t("profile.oidc.clientSecret")}</span>
            <input className="input mono" type="password" value={secret} placeholder={o.clientSecretHint ?? ""} autoComplete="new-password" spellCheck={false} onChange={(e) => setSecret(e.target.value)} />
            {o.clientSecretHint ? <span className="small muted">{t("profile.oidc.secretKeep", { hint: o.clientSecretHint })}</span> : null}
          </label>
          <label className="field">
            <span>{t("profile.oidc.label")}</span>
            <input className="input" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />
          </label>
        </div>
        <div className="row end">
          {o.configured ? (
            confirmRemove ? (
              <>
                <button type="button" className="btn quiet" onClick={() => setConfirmRemove(false)}>{t("common.cancel")}</button>
                <button type="button" className="btn attention" onClick={() => void remove()}>{t("profile.oidc.remove")}</button>
              </>
            ) : (
              <button type="button" className="btn quiet" onClick={() => setConfirmRemove(true)}>{t("profile.oidc.remove")}</button>
            )
          ) : null}
          <button type="submit" className="btn" disabled={busy || !dirty || !complete}>{t("profile.oidc.save")}</button>
        </div>
      </form>

      {o.configured ? (
        <div className="stack tight oidc-actions">
          <div className="row">
            <button type="button" className="btn ghost" disabled={busy || dirty || !o.usable} onClick={() => void test()}>{t("profile.oidc.test")}</button>
            {o.linked ? (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => void unlink()}>{t("profile.oidc.unlink")}</button>
            ) : (
              <button type="button" className="btn" disabled={busy || dirty || !o.usable} onClick={() => void link()}>{t("profile.oidc.link", { name })}</button>
            )}
          </div>
          {dirty ? <p className="small muted">{t("profile.oidc.setupFirst")}</p> : null}
          {!o.usable ? <p className="small warn-text">{t("profile.oidc.locked")}</p> : null}
          {!o.linked && o.usable && !dirty ? <p className="small muted">{t("profile.oidc.linkHint")}</p> : null}
          {testResult ? <div className={`notice${testResult.ok ? "" : " warn"}`} role="status">{testResult.text}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
