import { useRef, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { t, type Key } from "../i18n";
import type { Location, LocationKind } from "./types";

const KINDS: LocationKind[] = ["shelf", "drybox", "other"];
const kindKey = (k: LocationKind) => `inv.loc.kind.${k}` as Key;

/** Add, rename, reorder and delete locations. Every change is saved at once. */
export function LocationsDialog({ locations, onClose, onChanged }: { locations: Location[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<LocationKind>("shelf");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);

  const run = async (call: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await call();
      await onChanged();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Focus goes back to the name field, so several locations can be typed in a row.
  const add = () => run(async () => {
    await api.post("/api/locations", { name: name.trim(), kind });
    setName("");
  }).then(() => requestAnimationFrame(() => nameRef.current?.focus()));

  const move = (index: number, dir: -1 | 1) => run(async () => {
    const order = locations.map((l) => l.id);
    const other = index + dir;
    if (other < 0 || other >= order.length) return;
    [order[index], order[other]] = [order[other]!, order[index]!];
    for (const [i, id] of order.entries()) {
      const cur = locations.find((l) => l.id === id)!;
      if (cur.sort !== i) await api.patch(`/api/locations/${id}`, { sort: i });
    }
  });

  return (
    <Dialog title={t("inv.loc.title")} onClose={onClose} onSubmit={name.trim() ? () => void add() : undefined}
      foot={<button type="button" className="btn ghost" onClick={onClose}>{t("common.close")}</button>}>
      <div className="stack">
        {locations.length === 0 ? <p className="muted small">{t("inv.loc.empty")}</p> : (
          <ul className="loc-list">
            {locations.map((l, i) => (
              <li key={l.id}>
                <div className="loc-row">
                  <input className="input" defaultValue={l.name} maxLength={60} aria-label={t("inv.loc.name")}
                    onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) void run(() => api.patch(`/api/locations/${l.id}`, { name: v })); else e.target.value = l.name; }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }} />
                  <Select value={l.kind} onChange={(e) => void run(() => api.patch(`/api/locations/${l.id}`, { kind: e.target.value }))} aria-label={t("inv.loc.kind")}>
                    {KINDS.map((k) => <option key={k} value={k}>{t(kindKey(k))}</option>)}
                  </Select>
                  <span className="muted small num loc-count" title={t("inv.loc.spools")}>{l.spoolCount}</span>
                  <button type="button" className="btn icon quiet" aria-label={t("inv.loc.up")} disabled={busy || i === 0} onClick={() => void move(i, -1)}><Icon name="arrowUp" /></button>
                  <button type="button" className="btn icon quiet" aria-label={t("inv.loc.down")} disabled={busy || i === locations.length - 1} onClick={() => void move(i, 1)}><Icon name="arrowDown" /></button>
                  <button type="button" className="btn icon quiet" aria-label={t("inv.loc.delete")} onClick={() => setConfirm(confirm === l.id ? null : l.id)}><Icon name="trash" /></button>
                </div>
                {confirm === l.id ? (
                  <div className="notice warn loc-confirm">
                    <span>{l.spoolCount > 0 ? t("inv.loc.deleteSome", { n: l.spoolCount, name: l.name }) : t("inv.loc.deleteNone", { name: l.name })}</span>
                    <span className="row">
                      <button type="button" className="btn ghost" onClick={() => setConfirm(null)}>{t("common.cancel")}</button>
                      <button type="button" className="btn attention" disabled={busy} onClick={() => void run(async () => { await api.del(`/api/locations/${l.id}`); setConfirm(null); })}>{t("inv.loc.delete")}</button>
                    </span>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div className="loc-add">
          <label className="field"><span>{t("inv.loc.new")}</span>
            <input ref={nameRef} className="input" value={name} maxLength={60} placeholder={t("inv.loc.namePh")} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="field"><span>{t("inv.loc.kind")}</span>
            <Select value={kind} onChange={(e) => setKind(e.target.value as LocationKind)} aria-label={t("inv.loc.kind")}>
              {KINDS.map((k) => <option key={k} value={k}>{t(kindKey(k))}</option>)}
            </Select>
          </div>
          <button type="submit" className="btn" disabled={busy || !name.trim()}><Icon name="plus" />{t("inv.loc.add")}</button>
        </div>
      </div>
    </Dialog>
  );
}
