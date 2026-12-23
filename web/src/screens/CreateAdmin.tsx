import { useState } from "react";
import { api, ApiError } from "../api";
import { PASSWORD_MIN, passwordStrength } from "../auth/strength";
import { t, type Key } from "../i18n";
import type { AuthUser } from "../types";
import { offerToSave } from "../auth/savePassword";
import { LogoLockup } from "../shell/Logo";

export function StrengthMeter({ password, username }: { password: string; username?: string }) {
  const s = passwordStrength(password, username);
  return (
    <div className="strength" aria-live="polite">
      <span className={`meter${s <= 1 ? " is-warn" : ""}`} aria-hidden="true">
        {[1, 2, 3, 4].map((i) => <i key={i} className={i <= s && password ? "on" : undefined} />)}
      </span>
      <span className="small muted">{password ? t(`admin.strength.${s}` as Key) : "\u00a0"}</span>
    </div>
  );
}

/** The step after the recovery words: the one admin account. Also shown once on installs that have none yet. */
export function CreateAdminScreen({ creatable, onDone }: { creatable: boolean; onDone: (u: AuthUser) => void }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mismatch = repeat !== "" && repeat !== password;
  const ready = creatable && username.trim().length >= 3 && displayName.trim() !== "" && password.length >= PASSWORD_MIN && password === repeat;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ user: AuthUser }>("/api/setup/admin", { username, displayName, password });
      await offerToSave(r.user.username, password, r.user.displayName);
      setPassword("");
      setRepeat("");
      onDone(r.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fullscreen">
      <form className="card setup-card" onSubmit={submit} method="post" action="#">
        <div className="brand"><LogoLockup size={26} /></div>
        <h1 className="page-title">{t("admin.title")}</h1>
        <p className="lede">{t("admin.lede")}</p>
        {creatable ? <div className="notice" role="note">{t("admin.claim")}</div> : <div className="notice warn" role="alert">{t("admin.lanOnly")}</div>}
        <label className="field">
          <span>{t("admin.displayName")}</span>
          <input className="input" id="admin-name" name="name" value={displayName} maxLength={60} autoComplete="name" disabled={!creatable} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("admin.username")}</span>
          <input className="input" id="admin-username" name="username" value={username} maxLength={32} autoComplete="username" autoCapitalize="none" spellCheck={false} disabled={!creatable} onChange={(e) => setUsername(e.target.value)} />
          <span className="small muted">{t("admin.usernameHint")}</span>
        </label>
        <label className="field">
          <span>{t("admin.password")}</span>
          <input className="input" type="password" id="admin-password" name="new-password" value={password} autoComplete="new-password" disabled={!creatable} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <StrengthMeter password={password} username={username} />
        <p className="small muted measure">{t("admin.passwordHint")}</p>
        <label className="field">
          <span>{t("admin.password2")}</span>
          <input className="input" type="password" id="admin-repeat-password" name="repeat-password" value={repeat} autoComplete="new-password" disabled={!creatable} aria-invalid={mismatch} onChange={(e) => setRepeat(e.target.value)} />
          {mismatch ? <span className="small warn-text" role="alert">{t("admin.mismatch")}</span> : null}
        </label>
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
        <div className="row end">
          <button type="submit" className="btn" disabled={!ready || busy}>{t("admin.submit")}</button>
        </div>
      </form>
    </div>
  );
}
