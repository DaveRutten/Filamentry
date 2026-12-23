import { useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import type { ImportSummary } from "./types";

type Tab = "text" | "csv" | "spoolman";
const MAX_CSV_BYTES = 900_000;

/** Three ways in: pasted invoice text, a CSV file, a Spoolman address. Each ends in the inbox, never in the inventory. */
export function StartImport({ onCreated }: { onCreated: (s: ImportSummary) => void }) {
  const [tab, setTab] = useState<Tab>("text");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const run = async (go: () => Promise<ImportSummary>) => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await go());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_CSV_BYTES) return setError(t("imp.csv.tooBig"));
    const csv = await f.text();
    await run(() => api.post<ImportSummary>("/api/imports/csv", { csv, filename: f.name }));
    if (file.current) file.current.value = "";
  };

  return (
    <section className="card stack imp-start" aria-label={t("imp.start.title")}>
      <h2 className="panel-title">{t("imp.start.title")}</h2>
      <div className="tabs" role="tablist" aria-label={t("imp.start.title")}>
        {(["text", "csv", "spoolman"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setError(null); }}>{t(`imp.tab.${k}`)}</button>
        ))}
      </div>

      {tab === "text" ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run(() => api.post<ImportSummary>("/api/imports/text", { text })); }}>
          <label className="field"><span>{t("imp.text.label")}</span>
            <textarea className="textarea imp-paste" value={text} maxLength={200000} placeholder={t("imp.text.ph")} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="small muted measure">{t("imp.text.hint")}</p>
          <div><button type="submit" className="btn" disabled={busy || !text.trim()}>{busy ? t("imp.busy") : t("imp.text.submit")}</button></div>
        </form>
      ) : null}

      {tab === "csv" ? (
        <div className="stack">
          <p className="muted small measure">{t("imp.csv.hint")}</p>
          <div className="row">
            <input ref={file} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}><Icon name="file" />{busy ? t("imp.busy") : t("imp.csv.pick")}</button>
            <a className="btn ghost" href="/api/imports/example.csv" download="filamentry-import-example.csv"><Icon name="arrowDown" />{t("imp.csv.example")}</a>
          </div>
          <p className="small muted measure">{t("imp.csv.cols")}</p>
        </div>
      ) : null}

      {tab === "spoolman" ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void run(() => api.post<ImportSummary>("/api/imports/spoolman", { url })); }}>
          <label className="field"><span>{t("imp.sm.url")}</span>
            <input className="input mono" type="url" value={url} maxLength={300} placeholder="http://192.168.1.20:7912" autoComplete="off" onChange={(e) => setUrl(e.target.value)} />
          </label>
          <p className="small muted measure">{t("imp.sm.hint")}</p>
          <div><button type="submit" className="btn" disabled={busy || !url.trim()}>{busy ? t("imp.busy") : t("imp.sm.submit")}</button></div>
        </form>
      ) : null}

      {error ? <div className="notice warn" role="alert">{error}</div> : null}
    </section>
  );
}
