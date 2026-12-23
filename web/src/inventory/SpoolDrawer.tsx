import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Drawer } from "../components/Drawer";
import { Icon, type IconName } from "../components/Icon";
import { Select } from "../components/Select";
import { SpoolArt } from "../components/SpoolArt";
import { Meter } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtDate, fmtDateTime, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { artFinish, fmtDelta, fmtGrams, fromCents, netFromGross, parseNumber, toCents } from "./helpers";
import { PlaceLine, StatusChip, spoolLabel } from "./SpoolCard";
import { LabelDialog } from "../labels/LabelDialog";
import type { EventKind, Location, SpoolDetail } from "./types";
import { EarlierDialog } from "../usage/EarlierDialog";
import type { AssignResult, EarlierUsage, SlotView } from "../usage/types";

type Mode = "weigh" | "adjust" | "move" | "slot" | "edit" | "delete" | null;

const EVENT_KEY: Record<EventKind, Key> = {
  created: "inv.event.created", weighed: "inv.event.weighed", adjusted: "inv.event.adjusted", used: "inv.event.used",
  emptied: "inv.event.emptied", restored: "inv.event.restored", moved: "inv.event.moved", opened: "inv.event.opened", dried: "inv.event.dried",
};

interface Props {
  id: string;
  locations: Location[];
  onClose: () => void;
  /** Called after every change so the list behind the drawer refreshes. */
  onChanged: () => Promise<void>;
  /** After the spool was deleted. */
  onDeleted: () => Promise<void>;
}

export function SpoolDrawer({ id, locations, onClose, onChanged, onDeleted }: Props) {
  const toast = useToast();
  const [spool, setSpool] = useState<SpoolDetail | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [busy, setBusy] = useState(false);
  const [earlier, setEarlier] = useState<EarlierUsage[] | null>(null);
  const [labelOpen, setLabelOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setSpool(await api.get<SpoolDetail>(`/api/spools/${id}`));
    } catch (e) {
      toast((e as Error).message);
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => { setSpool(null); setMode(null); void load(); }, [load]);

  /** One call, then refresh the drawer and the list. Returns whether it worked. */
  const run = async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await call();
      await load();
      await onChanged();
      setMode(null);
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const post = (path: string, body?: unknown) => run(() => api.post(`/api/spools/${id}/${path}`, body));

  const remove = async () => {
    setBusy(true);
    try {
      await api.del(`/api/spools/${id}`);
      await onDeleted();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  if (!spool) {
    return <Drawer title={t("inv.drawer.title")} onClose={onClose}><p className="muted" role="status">{t("app.loading")}</p></Drawer>;
  }

  const f = spool.filament;
  const canDelete = spool.events.every((e) => e.kind === "created");
  const archived = spool.status === "archived";
  const done = spool.status === "empty";
  const tareIsDefault = f.spoolWeight === null && f.manufacturer.emptySpoolWeight === null;
  const btn = (icon: IconName, label: Key, m: Exclude<Mode, null>, cls = "ghost") => (
    <button type="button" className={`btn ${cls}`} aria-pressed={mode === m} onClick={() => setMode(mode === m ? null : m)}><Icon name={icon} />{t(label)}</button>
  );

  return (
    <Drawer title={`${t("inv.drawer.title")} ${spool.code}`} onClose={onClose} top={<span className="code is-big">{spool.code}</span>}>
      <div className="drawer-hero">
        <SpoolArt colors={f.colors} finish={artFinish(f.finish, f.material)} fill={spool.percent / 100} brand={f.manufacturer.name} size={160} label={spoolLabel(spool)} />
        <div className="drawer-hero-body">
          <span className="chip">{f.manufacturer.name}</span>
          <h2 className="drawer-name">{f.colorName}</h2>
          <div className="muted small">{[f.line, f.material, f.finish ? t(`inv.finish.${f.finish}` as Key) : null, `${fmtNumber(f.diameter, { maximumFractionDigits: 2 })} mm`].filter(Boolean).join(" · ")}</div>
          <div className="drawer-g num">{fmtNumber(spool.remaining, { maximumFractionDigits: 0 })}<span> / {fmtGrams(f.netWeight)}</span></div>
          <Meter value={spool.percent} warnBelow={15} label={t("inv.remaining")} />
          <div className="row drawer-chips">
            <StatusChip status={spool.status} />
            <span className="small"><PlaceLine spool={spool} /></span>
          </div>
        </div>
      </div>

      {spool.needsWeighing ? (
        <div className="notice warn">
          <span>{t("inv.needsWeighingBody")}</span>
          <button type="button" className="btn ghost" onClick={() => setMode("weigh")}>{t("inv.act.weigh")}</button>
        </div>
      ) : null}

      <div className="drawer-actions">
        {!archived ? btn("scale", "inv.act.weigh", "weigh", "") : null}
        {!archived ? btn("sliders", "inv.act.adjust", "adjust") : null}
        {spool.status === "sealed" ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void post("opened")}><Icon name="box" />{t("inv.act.opened")}</button> : null}
        {!archived ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void post("dried")}><Icon name="droplet" />{t("inv.act.dried")}</button> : null}
        {btn("pin", "inv.act.move", "move")}
        {!archived ? btn("printer", "slots.putIn", "slot") : null}
        {spool.inPrinter ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => api.post(`/api/spools/${id}/take-out`))}><Icon name="printer" />{t("slots.takeOut")}</button> : null}
        {btn("pencil", "inv.act.edit", "edit")}
        <button type="button" className="btn ghost" onClick={() => setLabelOpen(true)}><Icon name="qr" />{t("labels.open")}</button>
      </div>
      {labelOpen ? <LabelDialog spools={[spool]} onClose={() => setLabelOpen(false)} /> : null}

      {mode === "weigh" ? <WeighPanel spool={spool} tareIsDefault={tareIsDefault} busy={busy} onSave={(gross) => post("weigh", { grossGrams: gross })} onCancel={() => setMode(null)} /> : null}
      {mode === "adjust" ? <AdjustPanel busy={busy} current={spool.remaining} onSave={(body) => post("adjust", body)} onCancel={() => setMode(null)} /> : null}
      {mode === "move" ? <MovePanel spool={spool} locations={locations} busy={busy} onSave={(locationId) => run(() => api.patch(`/api/spools/${id}`, { locationId }))} onCancel={() => setMode(null)} /> : null}
      {mode === "slot" ? <SlotPanel spoolId={id} busy={busy} onSave={async (printerId, slot) => {
        const ok = await run(async () => {
          const r = await api.post<AssignResult>(`/api/spools/${id}/put-in`, { printerId, amsId: slot.amsId, slotId: slot.slotId });
          if (r.earlier.length > 0) setEarlier(r.earlier);
        });
        return ok;
      }} onCancel={() => setMode(null)} /> : null}
      {earlier ? <EarlierDialog spoolId={id} code={spool.code} rows={earlier} onClose={() => setEarlier(null)} onDone={async () => { await load(); await onChanged(); }} /> : null}
      {mode === "edit" ? <EditPanel spool={spool} busy={busy} onSave={(body) => run(() => api.patch(`/api/spools/${id}`, body))} onCancel={() => setMode(null)} /> : null}
      {mode === "delete" ? (
        <div className="panel-inline notice warn" role="alertdialog" aria-label={t("inv.act.delete")}>
          <span>{t("inv.delete.confirm", { code: spool.code })}</span>
          <span className="row">
            <button type="button" className="btn ghost" onClick={() => setMode(null)}>{t("common.cancel")}</button>
            <button type="button" className="btn attention" disabled={busy} onClick={() => void remove()}>{t("inv.act.delete")}</button>
          </span>
        </div>
      ) : null}

      <div className="drawer-actions is-secondary">
        {!done && !archived ? <button type="button" className="btn quiet" disabled={busy} onClick={() => void post("empty")}><Icon name="check" />{t("inv.act.empty")}</button> : null}
        {done ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void post("restore")}><Icon name="restore" />{t("inv.act.restore")}</button> : null}
        {archived
          ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void post("unarchive")}><Icon name="archive" />{t("inv.act.unarchive")}</button>
          : <button type="button" className="btn quiet" disabled={busy} onClick={() => void post("archive")}><Icon name="archive" />{t("inv.act.archive")}</button>}
        {canDelete
          ? <button type="button" className="btn quiet danger" aria-pressed={mode === "delete"} onClick={() => setMode(mode === "delete" ? null : "delete")}><Icon name="trash" />{t("inv.act.delete")}</button>
          : <span className="small muted">{t("inv.delete.history")}</span>}
      </div>

      <h3 className="eyebrow block-title">{t("inv.drawer.details")}</h3>
      <dl className="kv">
        <dt>{t("inv.d.location")}</dt><dd>{spool.location?.name ?? t("inv.noLocation")}</dd>
        <dt>{t("inv.d.bought")}</dt>
        <dd><Joined parts={[spool.purchaseDate ? fmtDate(spool.purchaseDate) : null, spool.priceCents !== null ? fromCents(spool.priceCents, spool.currency) : null, spool.shop, spool.orderNo]} /></dd>
        <dt>{t("inv.d.tare")}</dt>
        <dd><span className="num">{fmtGrams(spool.tareGrams)}</span>{tareIsDefault ? <> <span className="chip tare-est" title={t("inv.d.tareDefaultHint")}>{t("inv.d.tareDefault")}</span></> : null}</dd>
        <dt>{t("inv.d.opened")}</dt><dd>{fmtDateTime(spool.openedAt)}</dd>
        <dt>{t("inv.d.dried")}</dt><dd>{fmtDateTime(spool.driedAt)}</dd>
        <dt>{t("inv.d.rfid")}</dt><dd>{spool.rfidUuid ? <span className="mono small">{spool.rfidUuid}</span> : t("inv.d.none")}</dd>
        {f.bambuIdx ? <><dt>{t("inv.d.bambuIdx")}</dt><dd className="mono">{f.bambuIdx}</dd></> : null}
        {spool.notes ? <><dt>{t("inv.d.notes")}</dt><dd className="notes">{spool.notes}</dd></> : null}
      </dl>

      <h3 className="eyebrow block-title">{t("inv.drawer.history")}</h3>
      <ul className="history">
        {spool.events.map((e) => (
          <li key={e.id}>
            <div className="history-main">
              <span>{t(EVENT_KEY[e.kind])}</span>
              {e.note ? <span className="muted small">{e.note}</span> : null}
              {e.grossMeasured !== null ? <span className="muted small">{t("inv.event.gross", { g: fmtNumber(e.grossMeasured, { maximumFractionDigits: 0 }) })}</span> : null}
              <span className="muted small">{fmtDateTime(e.at)}</span>
            </div>
            {e.deltaGrams !== 0 ? <span className={`num${e.deltaGrams < 0 ? " warn-text" : ""}`}>{fmtDelta(e.deltaGrams)}</span> : null}
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

/** Non-empty parts joined with a middle dot; a dash when there are none. */
function Joined({ parts }: { parts: (string | null)[] }) {
  const list = parts.filter((p): p is string => Boolean(p));
  return <>{list.length ? list.join(" · ") : "–"}</>;
}

function Foot({ busy, disabled, onCancel }: { busy: boolean; disabled?: boolean; onCancel: () => void }) {
  return (
    <div className="row end">
      <button type="button" className="btn ghost" onClick={onCancel}>{t("common.cancel")}</button>
      <button type="submit" className="btn" disabled={busy || disabled}>{t("common.save")}</button>
    </div>
  );
}

function WeighPanel({ spool, tareIsDefault, busy, onSave, onCancel }: { spool: SpoolDetail; tareIsDefault: boolean; busy: boolean; onSave: (gross: number) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const gross = parseNumber(text);
  const net = gross === null ? null : netFromGross(gross, spool.tareGrams);
  return (
    <form className="panel-inline stack" onSubmit={(e) => { e.preventDefault(); if (gross !== null) onSave(gross); }}>
      <label className="field"><span>{t("inv.weigh.gross")}</span>
        <input className="input mono" inputMode="decimal" autoFocus value={text} placeholder="e.g. 850" onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="well small stack tight" aria-live="polite">
        <span>{t("inv.weigh.tare", { g: fmtNumber(spool.tareGrams, { maximumFractionDigits: 0 }) })}{tareIsDefault ? <> <span className="chip tare-est" title={t("inv.d.tareDefaultHint")}>{t("inv.d.tareDefault")}</span></> : null}</span>
        <span>{net === null ? t("inv.weigh.hint") : <>{t("inv.weigh.net")} <b className="num">{fmtGrams(net)}</b> · {t("inv.weigh.change")} <b className="num">{fmtDelta(net - spool.remaining)}</b></>}</span>
      </div>
      <Foot busy={busy} disabled={gross === null} onCancel={onCancel} />
    </form>
  );
}

function AdjustPanel({ current, busy, onSave, onCancel }: { current: number; busy: boolean; onSave: (b: { deltaGrams?: number; setRemaining?: number; note?: string }) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<"delta" | "set">("delta");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const n = parseNumber(text);
  const valid = n !== null && (kind === "delta" || n >= 0);
  return (
    <form className="panel-inline stack" onSubmit={(e) => { e.preventDefault(); if (n === null) return; onSave({ ...(kind === "delta" ? { deltaGrams: n } : { setRemaining: n }), ...(note.trim() ? { note: note.trim() } : {}) }); }}>
      <div className="seg" role="group" aria-label={t("inv.act.adjust")}>
        <button type="button" aria-pressed={kind === "delta"} onClick={() => setKind("delta")}>{t("inv.adjust.delta")}</button>
        <button type="button" aria-pressed={kind === "set"} onClick={() => setKind("set")}>{t("inv.adjust.set")}</button>
      </div>
      <label className="field"><span>{kind === "delta" ? t("inv.adjust.deltaLabel") : t("inv.adjust.setLabel", { g: fmtNumber(current, { maximumFractionDigits: 0 }) })}</span>
        <input className="input mono" inputMode="decimal" autoFocus value={text} placeholder={kind === "delta" ? "-25" : "300"} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="field"><span>{t("inv.adjust.note")}</span>
        <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      <Foot busy={busy} disabled={!valid} onCancel={onCancel} />
    </form>
  );
}

function MovePanel({ spool, locations, busy, onSave, onCancel }: { spool: SpoolDetail; locations: Location[]; busy: boolean; onSave: (locationId: number | null) => void; onCancel: () => void }) {
  const [value, setValue] = useState(String(spool.location?.id ?? ""));
  return (
    <form className="panel-inline stack" onSubmit={(e) => { e.preventDefault(); onSave(value === "" ? null : Number(value)); }}>
      <div className="field"><span>{t("inv.act.move")}</span>
        <Select value={value} onChange={(e) => setValue(e.target.value)} aria-label={t("inv.act.move")}>
          <option value="">{t("inv.noLocation")}</option>
          {locations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
        </Select>
      </div>
      <Foot busy={busy} disabled={value === String(spool.location?.id ?? "")} onCancel={onCancel} />
    </form>
  );
}

/** Choose a printer slot that holds a tray (any printer that reported its AMS). */
function SlotPanel({ busy, onSave, onCancel }: { spoolId: string; busy: boolean; onSave: (printerId: string, slot: { amsId: number | null; slotId: number }) => Promise<boolean>; onCancel: () => void }) {
  const [slots, setSlots] = useState<SlotView[] | null>(null);
  const [value, setValue] = useState("");
  useEffect(() => {
    let alive = true;
    api.get<{ slots: SlotView[] }>("/api/slots").then((r) => { if (alive) setSlots(r.slots.filter((s) => !s.empty)); }, () => { if (alive) setSlots([]); });
    return () => { alive = false; };
  }, []);
  const key = (s: SlotView) => `${s.printerId}|${s.amsId ?? "x"}|${s.slotId}`;
  const chosen = slots?.find((s) => key(s) === value);
  if (slots && slots.length === 0) return <div className="panel-inline small muted">{t("slots.noneToPick")}</div>;
  return (
    <form className="panel-inline stack" onSubmit={(e) => { e.preventDefault(); if (chosen) void onSave(chosen.printerId, { amsId: chosen.amsId, slotId: chosen.slotId }); }}>
      <div className="field"><span>{t("slots.putIn")}</span>
        <Select value={value} onChange={(e) => setValue(e.target.value)} aria-label={t("slots.putIn")}>
          <option value="">{t("slots.chooseSlot")}</option>
          {(slots ?? []).map((s) => (
            <option key={key(s)} value={key(s)}>{`${s.printerName} · ${s.label} · ${s.tray?.subBrands ?? s.tray?.trayType ?? "–"}${s.spool ? ` (${s.spool.code})` : ""}`}</option>
          ))}
        </Select>
      </div>
      {chosen?.spool ? <p className="small muted">{t("slots.replaces", { code: chosen.spool.code })}</p> : null}
      <Foot busy={busy} disabled={!chosen} onCancel={onCancel} />
    </form>
  );
}

function EditPanel({ spool, busy, onSave, onCancel }: { spool: SpoolDetail; busy: boolean; onSave: (b: Record<string, unknown>) => void; onCancel: () => void }) {
  const [date, setDate] = useState(spool.purchaseDate ?? "");
  const [price, setPrice] = useState(spool.priceCents === null ? "" : String(spool.priceCents / 100).replace(".", ","));
  const [shop, setShop] = useState(spool.shop ?? "");
  const [order, setOrder] = useState(spool.orderNo ?? "");
  const [notes, setNotes] = useState(spool.notes ?? "");
  const cents = toCents(price);
  const priceBad = price.trim() !== "" && cents === null;
  return (
    <form className="panel-inline stack" onSubmit={(e) => { e.preventDefault(); onSave({ purchaseDate: date || null, priceCents: cents, shop: shop.trim() || null, orderNo: order.trim() || null, notes: notes.trim() || null }); }}>
      <div className="form-grid">
        <label className="field"><span>{t("inv.f.purchaseDate")}</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="field"><span>{t("inv.f.price", { currency: spool.currency })}</span><input className="input mono" inputMode="decimal" value={price} aria-invalid={priceBad} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field"><span>{t("inv.f.shop")}</span><input className="input" value={shop} maxLength={120} onChange={(e) => setShop(e.target.value)} /></label>
        <label className="field"><span>{t("inv.f.orderNo")}</span><input className="input mono" value={order} maxLength={80} onChange={(e) => setOrder(e.target.value)} /></label>
      </div>
      <label className="field"><span>{t("inv.f.notes")}</span><textarea className="textarea" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></label>
      <Foot busy={busy} disabled={priceBad} onCancel={onCancel} />
    </form>
  );
}
