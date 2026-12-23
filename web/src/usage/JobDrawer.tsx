import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Drawer } from "../components/Drawer";
import { Select } from "../components/Select";
import { SpoolArt } from "../components/SpoolArt";
import { Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtDateTime, fmtDuration, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { artFinish, fmtGrams, parseNumber } from "../inventory/helpers";
import type { Spool } from "../inventory/types";
import { trayHex } from "./helpers";
import { SpoolChooser } from "./SpoolChooser";
import type { Job, SlotView, UsageRow } from "./types";

export const STATE_KEY: Record<Job["state"], Key> = {
  running: "prints.state.running", finished: "prints.state.finished", failed: "prints.state.failed", cancelled: "prints.state.cancelled", unknown: "prints.state.unknown",
};
export const stateChipClass = (s: Job["state"]) => (s === "finished" ? "chip ok" : s === "failed" || s === "cancelled" ? "chip warn" : s === "running" ? "chip live" : "chip");

interface Props {
  id: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  /** Start by choosing a spool for the first row without one. */
  linkFirst?: boolean;
}

type Edit = { row: UsageRow; kind: "spool" | "grams" } | null;

/** One print: usage per slot with its spool; link or change the spool, set grams, book or skip an imported print. */
export function JobDrawer({ id, onClose, onChanged, linkFirst }: Props) {
  const toast = useToast();
  const [job, setJob] = useState<Job | null>(null);
  const [spools, setSpools] = useState<Spool[]>([]);
  const [slots, setSlots] = useState<SlotView[]>([]);
  const [edit, setEdit] = useState<Edit>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bookPick, setBookPick] = useState<Record<number, string | null>>({});

  const load = useCallback(async () => {
    try {
      const [j, s, sl] = await Promise.all([api.get<Job>(`/api/jobs/${id}`), api.get<{ spools: Spool[] }>("/api/spools"), api.get<{ slots: SlotView[] }>("/api/slots")]);
      setJob(j);
      setSpools(s.spools);
      setSlots(sl.slots);
      return j;
    } catch (e) {
      toast((e as Error).message);
      onClose();
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    void load().then((j) => {
      if (j && linkFirst) {
        const row = j.usage.find((r) => r.spool === null);
        if (row) setEdit({ row, kind: "spool" });
      }
    });
  }, [load, linkFirst]);

  const run = async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await call();
      await load();
      await onChanged();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!job) return <Drawer title={t("prints.title")} onClose={onClose}><p className="muted" role="status">{t("app.loading")}</p></Drawer>;

  const notBooked = job.usageStatus === "not_booked" || job.usageStatus === "skipped";
  const editable = job.usageStatus === "booked" || job.usageStatus === "unknown" || notBooked;
  // Slots of this print's printer, to preselect the spool that sits there now when booking a past print.
  const sitting = (r: UsageRow) => slots.find((s) => s.printerId === job.printerId && s.amsId === r.amsId && s.slotId === r.slotId)?.spool?.id ?? null;
  const pick = (r: UsageRow): string | null => (r.id in bookPick ? (bookPick[r.id] ?? null) : (r.spool?.id ?? sitting(r)));

  const patch = (row: UsageRow, body: { spoolId?: string | null; grams?: number }) => run(() => api.patch(`/api/jobs/${job.id}/usage/${row.id}`, body));
  const book = () => {
    const map: Record<string, string | null> = {};
    for (const r of job.usage) map[String(r.id)] = pick(r);
    return run(() => api.post(`/api/jobs/${job.id}/book`, { spools: map }));
  };

  return (
    <Drawer title={job.title} onClose={onClose}>
      <div className="job-hero">
        <div className="row"><span className={stateChipClass(job.state)}>{t(STATE_KEY[job.state])}</span>{job.estimated ? <span className="chip new">{t("prints.estimated")}</span> : null}</div>
        <h2>{job.title}</h2>
        <div className="muted small">{job.printerName} · {fmtDateTime(job.startedAt)}{job.durationSeconds !== null ? ` · ${fmtDuration(job.durationSeconds)}` : ""}</div>
        <div className="drawer-g num">{job.totalGrams !== null ? fmtNumber(job.totalGrams, { maximumFractionDigits: 1 }) : "–"}<span> g</span></div>
        {job.percent !== null && job.state !== "finished" ? <div className="muted small">{t("prints.stoppedAt", { percent: fmtNumber(job.percent, { maximumFractionDigits: 0 }) })}</div> : null}
      </div>

      {job.usageStatus === "pending" ? <div className="notice"><span>{t("prints.pending")}</span></div> : null}
      {job.usageStatus === "unknown" ? (
        <div className="notice warn">
          <span>{t("prints.unknownBody")}</span>
          <span className="row">
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => api.post(`/api/jobs/${job.id}/refresh-usage`))}>{t("prints.lookAgain")}</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => api.post(`/api/jobs/${job.id}/skip`))}>{t("prints.skip")}</button>
          </span>
        </div>
      ) : null}
      {notBooked ? (
        <div className="notice">
          <span>{job.usageStatus === "skipped" ? t("prints.skippedBody") : t("prints.notBookedBody")}</span>
          <span className="row">
            <button type="button" className="btn" disabled={busy} onClick={() => void book()}>{t("prints.book")}</button>
            {job.usageStatus === "not_booked" ? <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => api.post(`/api/jobs/${job.id}/skip`))}>{t("prints.skip")}</button> : null}
          </span>
        </div>
      ) : null}
      {!notBooked && job.unassigned > 0 && editable ? <div className="notice warn"><span>{t("prints.unassignedBody", { n: job.unassigned })}</span></div> : null}

      <h3 className="eyebrow block-title">{t("prints.usageTitle")}</h3>
      {job.usage.length === 0 ? <p className="muted small">{t("prints.noUsage")}</p> : (
        <ul className="usage-list">
          {job.usage.map((r) => {
            const full = notBooked ? spools.find((s) => s.id === pick(r)) : undefined;
            const brief = full
              ? { colors: full.filament.colors, finish: artFinish(full.filament.finish, full.filament.material), fill: full.percent / 100, code: full.code, name: full.filament.colorName }
              : r.spool && !notBooked
                ? { colors: r.spool.colors, finish: artFinish(r.spool.finish, r.spool.material), fill: r.spool.percent / 100, code: r.spool.code, name: r.spool.colorName }
                : null;
            return (
              <li key={r.id} className={`usage-row${!notBooked && !r.spool ? " is-unassigned" : ""}`}>
                <div className="usage-top">
                  {brief ? <SpoolArt colors={brief.colors} finish={brief.finish} fill={brief.fill} size={36} label="" /> : <Swatch color={trayHex(r.color)} label={r.color ?? ""} />}
                  <span className="usage-who">
                    <b>{brief ? <><span className="code">{brief.code}</span> {brief.name}</> : t("prints.noSpool")}</b>
                    <span className="muted small">{r.label}{r.material ? ` · ${r.material}` : ""}</span>
                  </span>
                  <span className="usage-g">
                    <span className="num">{r.grams === null ? "?" : fmtGrams(r.grams)}</span>
                    <div className="small">{r.method === "slicer-scaled" ? <span className="chip new">{t("prints.estimated")}</span> : r.method === "manual" ? <span className="chip">{t("prints.byHand")}</span> : null}</div>
                  </span>
                </div>
                {editable ? (
                  <div className="usage-actions">
                    <button type="button" className={`btn ${r.spool || notBooked ? "ghost" : ""}`} disabled={busy} onClick={() => setEdit({ row: r, kind: "spool" })}>{r.spool || (notBooked && brief) ? t("prints.changeSpool") : t("prints.linkSpool")}</button>
                    {!notBooked ? <button type="button" className="btn ghost" disabled={busy} onClick={() => setEdit({ row: r, kind: "grams" })}>{t("prints.setGrams")}</button> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {editable && !notBooked ? <button type="button" className="btn ghost" onClick={() => setAdding(true)}>{t("prints.addSlot")}</button> : null}

      {edit?.kind === "spool" ? (
        <SpoolDialog
          spools={spools}
          row={edit.row}
          current={pick(edit.row)}
          suggestIds={slots.find((s) => s.printerId === job.printerId && s.amsId === edit.row.amsId && s.slotId === edit.row.slotId)?.suggestions ?? []}
          onClose={() => setEdit(null)}
          onPick={async (spoolId) => {
            if (notBooked) { setBookPick((m) => ({ ...m, [edit.row.id]: spoolId })); setEdit(null); return; }
            if (await patch(edit.row, { spoolId })) setEdit(null);
          }}
        />
      ) : null}
      {edit?.kind === "grams" ? <GramsDialog row={edit.row} busy={busy} onClose={() => setEdit(null)} onSave={async (g) => { if (await patch(edit.row, { grams: g })) setEdit(null); }} /> : null}
      {adding ? <AddSlotDialog busy={busy} onClose={() => setAdding(false)} onSave={async (b) => { if (await run(() => api.post(`/api/jobs/${job.id}/usage`, b))) setAdding(false); }} /> : null}
    </Drawer>
  );
}

function SpoolDialog({ spools, row, current, suggestIds, onClose, onPick }: { spools: Spool[]; row: UsageRow; current: string | null; suggestIds: SlotView["suggestions"]; onClose: () => void; onPick: (id: string) => void }) {
  const [value, setValue] = useState<string | null>(current);
  return (
    <Dialog title={t("prints.pickSpoolTitle", { slot: row.label })} onClose={onClose} onSubmit={() => { if (value) onPick(value); }}
      foot={<><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="btn" disabled={!value}>{t("common.save")}</button></>}>
      <div className="stack">
        {row.grams !== null ? <p className="muted small">{t("prints.pickSpoolBody", { g: fmtGrams(row.grams) })}</p> : null}
        <SpoolChooser spools={spools} suggestions={suggestIds} value={value} onChange={setValue} />
      </div>
    </Dialog>
  );
}

function GramsDialog({ row, busy, onClose, onSave }: { row: UsageRow; busy: boolean; onClose: () => void; onSave: (g: number) => void }) {
  const [text, setText] = useState(row.grams === null ? "" : String(row.grams).replace(".", ","));
  const g = parseNumber(text);
  return (
    <Dialog title={t("prints.gramsTitle", { slot: row.label })} onClose={onClose} onSubmit={() => { if (g !== null && g >= 0) onSave(g); }}
      foot={<><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="btn" disabled={busy || g === null || g < 0}>{t("common.save")}</button></>}>
      <div className="stack">
        <label className="field"><span>{t("prints.gramsLabel")}</span>
          <input className="input mono" inputMode="decimal" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="small muted measure">{t("prints.gramsHint")}</p>
      </div>
    </Dialog>
  );
}

function AddSlotDialog({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (b: { amsId: number | null; slotId: number; grams: number }) => void }) {
  const [unit, setUnit] = useState("0");
  const [slot, setSlot] = useState("0");
  const [text, setText] = useState("");
  const g = parseNumber(text);
  return (
    <Dialog title={t("prints.addSlot")} onClose={onClose} onSubmit={() => { if (g !== null && g >= 0) onSave({ amsId: unit === "ext" ? null : Number(unit), slotId: unit === "ext" ? 0 : Number(slot), grams: g }); }}
      foot={<><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="btn" disabled={busy || g === null || g < 0}>{t("common.save")}</button></>}>
      <div className="stack">
        <div className="form-grid">
          <div className="field"><span>{t("prints.unit")}</span>
            <Select value={unit} onChange={(e) => setUnit(e.target.value)} aria-label={t("prints.unit")}>
              {[0, 1, 2, 3].map((n) => <option key={n} value={String(n)}>{t("printers.ams.unit", { n: String.fromCharCode(65 + n) })}</option>)}
              <option value="ext">{t("printers.ams.external")}</option>
            </Select>
          </div>
          {unit !== "ext" ? (
            <div className="field"><span>{t("prints.slot")}</span>
              <Select value={slot} onChange={(e) => setSlot(e.target.value)} aria-label={t("prints.slot")}>
                {[0, 1, 2, 3].map((n) => <option key={n} value={String(n)}>{n + 1}</option>)}
              </Select>
            </div>
          ) : null}
        </div>
        <label className="field"><span>{t("prints.gramsLabel")}</span>
          <input className="input mono" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}
