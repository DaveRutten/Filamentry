import { useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { fmtDateTime } from "../format";
import { t } from "../i18n";
import { fmtGrams } from "../inventory/helpers";
import type { EarlierUsage } from "./types";

interface Props {
  spoolId: string;
  code: string;
  rows: EarlierUsage[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
}

/** After putting a spool in a slot: earlier prints from that slot had no spool. Confirm or skip each one. */
export function EarlierDialog({ spoolId, code, rows, onClose, onDone }: Props) {
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(rows.map((r) => r.usageId)));
  const [busy, setBusy] = useState(false);
  const toggle = (id: number) => setChosen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const book = async () => {
    setBusy(true);
    try {
      for (const r of rows) {
        if (chosen.has(r.usageId)) await api.patch(`/api/jobs/${r.jobId}/usage/${r.usageId}`, { spoolId });
      }
      await onDone();
      toast(t("slots.earlier.done", { n: chosen.size, code }));
      onClose();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("slots.earlier.title", { n: rows.length, code })}
      onClose={onClose}
      onSubmit={() => void book()}
      foot={<>
        <button type="button" className="btn ghost" onClick={onClose}>{t("slots.earlier.skipAll")}</button>
        <button type="submit" className="btn" disabled={busy || chosen.size === 0}>{t("slots.earlier.book", { n: chosen.size })}</button>
      </>}
    >
      <div className="stack">
        <p className="muted small measure">{t("slots.earlier.lede")}</p>
        <ul className="earlier-list">
          {rows.map((r) => (
            <li key={r.usageId}>
              <label className="checkrow">
                <input className="check" type="checkbox" checked={chosen.has(r.usageId)} onChange={() => toggle(r.usageId)} />
                <span className="earlier-text"><b>{r.title}</b><span className="muted small">{fmtDateTime(r.endedAt)}</span></span>
                <span className="num">{fmtGrams(r.grams)}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
