import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { StrengthMeter } from "../screens/CreateAdmin";
import { t } from "../i18n";
import { PASSWORD_MIN } from "./strength";
import { offerToSave } from "./savePassword";

/** Forgotten password: the 12 recovery words set a new one. Lives inside the sign-in card. */
export function ResetPassword({ onBack, onDone }: { onBack: () => void; onDone: (username: string) => void }) {
  const [words, setWords] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLTextAreaElement>(null);

  useEffect(() => first.current?.focus(), []);

  const count = words.trim() ? words.trim().split(/\s+/).length : 0;
  const mismatch = repeat !== "" && repeat !== password;
  const ready = count === 12 && password.length >= PASSWORD_MIN && password === repeat;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ username: string }>("/api/auth/reset-password", { words, password });
      await offerToSave(r.username, password);
      setWords("");
      setPassword("");
      setRepeat("");
      onDone(r.username);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 429) setError(t("login.rateLimited", { s: err.retryAfter ?? 5 }));
      else if (err instanceof ApiError && err.code === "recovery_wrong") setError(t("reset.wrong"));
      else setError((err as Error).message);
    }
  };

  return (
    <form className="login-reset" onSubmit={submit} method="post" action="#" aria-labelledby="reset-title">
      <h1 id="reset-title" className="login-title">{t("reset.title")}</h1>
      <p className="small muted login-note">{t("reset.intro")}</p>
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      <label className="field">
        <span>{t("reset.words")}</span>
        <textarea ref={first} className="input mono reset-words" name="recovery-words" rows={3} value={words} autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={(e) => setWords(e.target.value)} />
        <span className="small muted">{t("reset.count", { n: count })}</span>
      </label>
      <label className="field">
        <span>{t("reset.password")}</span>
        <input className="input" type="password" id="reset-new-password" name="new-password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
      </label>
      <StrengthMeter password={password} />
      <label className="field">
        <span>{t("reset.repeat")}</span>
        <input className="input" type="password" id="reset-repeat-password" name="repeat-password" value={repeat} autoComplete="new-password" aria-invalid={mismatch} onChange={(e) => setRepeat(e.target.value)} />
        {mismatch ? <span className="small warn-text" role="alert">{t("admin.mismatch")}</span> : null}
      </label>
      <button type="submit" className="btn" disabled={!ready || busy}>{busy ? t("reset.busy") : t("reset.submit")}</button>
      <button type="button" className="btn quiet login-alt" onClick={onBack}>{t("reset.back")}</button>
    </form>
  );
}
