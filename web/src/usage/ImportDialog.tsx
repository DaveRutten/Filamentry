import { useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Select } from "../components/Select";
import { t } from "../i18n";
import type { ImportResult } from "./types";

/** Past prints from the Bambu cloud. They are added without touching any spool; booking is a choice per print. */
export function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> | void }) {
  const [days, setDays] = useState("30");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<ImportResult>("/api/jobs/import", { days: Number(days) }));
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("prints.import.title")}
      onClose={onClose}
      onSubmit={result ? onClose : () => void run()}
      foot={result
        ? <button type="submit" className="btn">{t("common.close")}</button>
        : <><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="btn" disabled={busy}>{busy ? t("common.working") : t("prints.import.run")}</button></>}
    >
      <div className="stack">
        <p className="muted measure">{t("prints.import.lede")}</p>
        {result ? (
          <>
            <ul className="import-result">
              <li>{t("prints.import.imported", { n: result.imported })}</li>
              <li>{t("prints.import.skipped", { n: result.skipped })}</li>
              {result.resolved > 0 ? <li>{t("prints.import.resolved", { n: result.resolved })}</li> : null}
            </ul>
            {result.imported > 0 ? <p className="small muted measure">{t("prints.import.next")}</p> : null}
          </>
        ) : (
          <div className="field narrow"><span>{t("prints.import.days")}</span>
            <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label={t("prints.import.days")}>
              {[7, 30, 90, 180].map((d) => <option key={d} value={String(d)}>{t("prints.import.lastDays", { n: d })}</option>)}
            </Select>
          </div>
        )}
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
      </div>
    </Dialog>
  );
}
