import { useEffect, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { t } from "../i18n";
import { AddSpoolDialog } from "../inventory/AddSpoolDialog";
import type { AmsCandidate, Location, Spool } from "../inventory/types";
import { EarlierDialog } from "./EarlierDialog";
import { SpoolChooser } from "./SpoolChooser";
import type { AssignResult, EarlierUsage, SlotView } from "./types";

interface Props {
  slot: SlotView;
  onClose: () => void;
  /** After the slot changed (assigned) so the panel can refresh. */
  onDone: () => Promise<void> | void;
}

/** "Which spool is this?": suggestions first with the single match preselected, search, or add as a new spool. */
export function SlotPicker({ slot, onClose, onDone }: Props) {
  const toast = useToast();
  const [spools, setSpools] = useState<Spool[] | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [value, setValue] = useState<string | null>(slot.exactMatchSpoolId);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<AmsCandidate | null>(null);
  const [earlier, setEarlier] = useState<{ spoolId: string; code: string; rows: EarlierUsage[] } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([api.get<{ spools: Spool[] }>("/api/spools"), api.get<{ locations: Location[] }>("/api/locations")]).then(
      ([s, l]) => { if (alive) { setSpools(s.spools); setLocations(l.locations); } },
      (e: Error) => { if (alive) { toast(e.message); setSpools([]); } },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const assign = async (spoolId: string, fromSuggestion: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<AssignResult>(`/api/printers/${slot.printerId}/slots/assign`, {
        amsId: slot.amsId, slotId: slot.slotId, spoolId, source: fromSuggestion ? "suggestion-confirmed" : "manual",
      });
      await onDone();
      const code = spools?.find((s) => s.id === spoolId)?.code ?? "";
      if (r.earlier.length > 0) setEarlier({ spoolId, code, rows: r.earlier });
      else onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addNew = async () => {
    try {
      const r = await api.get<{ candidates: AmsCandidate[] }>("/api/inventory/ams-candidates");
      const c = r.candidates.find((x) => x.printerId === slot.printerId && x.amsId === slot.amsId && x.slotId === slot.slotId);
      if (c) setAdding(c);
      else toast(t("slots.noTrayData"));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  if (earlier) {
    return <EarlierDialog spoolId={earlier.spoolId} code={earlier.code} rows={earlier.rows} onClose={onClose} onDone={onDone} />;
  }
  if (adding) {
    return (
      <AddSpoolDialog
        locations={locations}
        candidate={adding}
        onClose={() => setAdding(null)}
        onOpenSpool={() => undefined}
        onSaved={async (created) => {
          setAdding(null);
          if (created[0]) await assign(created[0].id, false);
        }}
      />
    );
  }

  const tray = slot.tray;
  const suggested = value !== null && value === slot.exactMatchSpoolId;
  return (
    <Dialog
      title={t("slots.pickTitle", { slot: slot.label })}
      onClose={onClose}
      onSubmit={() => { if (value && !busy) void assign(value, slot.suggestions.some((x) => x.spool.id === value)); }}
      foot={<>
        <button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button>
        <button type="submit" className="btn" disabled={busy || !value}>{t("slots.confirm")}</button>
      </>}
    >
      <div className="stack">
        <div className="well slot-tray-line">
          <Swatch color={tray?.color ?? null} cols={tray?.colors ?? []} />
          <span className="slot-tray-text">
            <b>{tray ? [tray.subBrands, tray.trayType].filter(Boolean).join(" · ") || "–" : "–"}</b>
            <span className="muted small">{slot.printerName} · {slot.label}</span>
          </span>
        </div>
        {suggested ? <p className="small slot-hint"><Icon name="check" />{t("slots.exactHint")}</p> : null}
        {spools === null ? <p className="muted" role="status">{t("app.loading")}</p> : (
          <SpoolChooser spools={spools} suggestions={slot.suggestions} value={value} onChange={setValue} />
        )}
        <button type="button" className="btn ghost" onClick={() => void addNew()}><Icon name="plus" />{t("slots.addNew")}</button>
      </div>
    </Dialog>
  );
}
