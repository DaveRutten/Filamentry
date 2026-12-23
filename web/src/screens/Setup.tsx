import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import { copyText } from "../clipboard";
import { LogoLockup } from "../shell/Logo";

export function SetupScreen({ onDone }: { onDone: () => void }) {
  const [words, setWords] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ words: string[] }>("/api/setup/recovery").then((r) => setWords(r.words), () => setFailed(true));
  }, []);

  const line = words ? words.join(" ") : "";
  const copy = async () => {
    if (!words) return;
    const ok = await copyText(line);
    setCopyFailed(!ok);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };
  const next = async () => {
    setBusy(true);
    try {
      await api.post("/api/setup/recovery/ack");
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fullscreen">
      <div className="card setup-card">
        <div className="brand"><LogoLockup size={26} /></div>
        <h1 className="page-title">{t("setup.title")}</h1>
        <p className="lede">{t("setup.lede")}</p>
        {failed ? (
          <div className="notice warn" role="alert">{t("setup.loadFailed")}</div>
        ) : (
          <ol className="words" aria-label={t("unlock.words")}>
            {(words ?? Array.from({ length: 12 }, () => "")).map((w, i) => (
              <li key={i}><span className="num muted">{String(i + 1).padStart(2, "0")}</span><span className="mono">{w || "····"}</span></li>
            ))}
          </ol>
        )}
        <div className="field">
          <span>{t("setup.oneLine")}</span>
          <div className="copyline">
            <input
              className="input mono"
              readOnly
              value={line}
              aria-label={t("setup.oneLine")}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
              spellCheck={false}
              autoComplete="off"
            />
            <button type="button" className="btn" onClick={copy} disabled={!words}>
              <Icon name={copied ? "check" : "copy"} />{copied ? t("setup.copied") : t("setup.copy")}
            </button>
          </div>
          {copyFailed ? <span className="small warn-text" role="alert">{t("setup.copyFailed")}</span> : null}
        </div>
        <p className="small muted">{t("setup.vaultHint")}</p>
        <label className="checkrow">
          <input type="checkbox" className="check" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>{t("setup.confirm")}</span>
        </label>
        <p className="small muted">{t("setup.keysHint")}</p>
        <div className="row end">
          <button type="button" className="btn" disabled={!confirmed || busy || failed} onClick={next}>{t("setup.continue")}</button>
        </div>
      </div>
    </div>
  );
}

export function UnlockScreen({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = text.trim().split(/[\s,]+/).filter(Boolean).length;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/setup/unlock", { words: text });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? t("unlock.failed") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fullscreen">
      <form className="card setup-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="brand"><LogoLockup size={26} /></div>
        <h1 className="page-title">{t("unlock.title")}</h1>
        <p className="lede">{t("unlock.lede")}</p>
        <label className="field">
          <span>{t("unlock.words")}</span>
          <textarea className="textarea mono" value={text} placeholder={t("unlock.placeholder")} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="small muted num" aria-live="polite">{t("unlock.count", { n: count })}</div>
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
        <div className="row end">
          <button type="submit" className="btn" disabled={count !== 12 || busy}>{t("unlock.submit")}</button>
        </div>
        <ResetSecrets onDone={onDone} />
      </form>
    </div>
  );
}

function ResetSecrets({ onDone }: { onDone: () => void }) {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/setup/reset-secrets", { confirm });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="reset-secrets">
      <summary>{t("reset.title")}</summary>
      <div className="stack tight">
        <p className="small">{t("reset.body")}</p>
        <label className="field narrow"><span>{t("reset.confirmLabel")}</span>
          <input className="input mono" value={confirm} autoComplete="off" spellCheck={false} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
        <div className="row end">
          <button type="button" className="btn attention" disabled={confirm !== "RESET" || busy} onClick={() => void reset()}>{t("reset.submit")}</button>
        </div>
      </div>
    </details>
  );
}
