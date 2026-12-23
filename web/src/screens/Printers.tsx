import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { fmtAge, fmtDateTime, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import type { RecentPrint } from "../overview/types";
import type { PrinterEntry } from "../store";
import type { ConnStatus, FtpsResult, RawMessage, Summary } from "../types";
import { AmsClimate, AmsPanel, unitLetter } from "../usage/AmsPanel";
import { amsFamilies, firmwareRows, type FwRow } from "../usage/firmware";
import { lastPrintFor, maskSerial, printerModel } from "../usage/printerHelpers";
import { PrintStatus } from "../usage/PrintStatus";

const statusLabel: Record<ConnStatus, Key> = {
  connected: "status.connected",
  connecting: "status.connecting",
  disconnected: "status.disconnected",
  error: "status.error",
};

interface Props { printers: PrinterEntry[]; loaded: boolean; error: string | null; reload: () => Promise<void> }

export function PrintersScreen({ printers, loaded, error, reload }: Props) {
  const [dialog, setDialog] = useState<null | "new" | PrinterEntry>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentPrint[] | null>(null);
  const stamp = printers.map((p) => `${p.id}:${p.snapshot.summary.gcodeState}`).join(",");

  // The history knows what the last print used; refresh when a printer changes state.
  useEffect(() => {
    let alive = true;
    api.get<{ prints: RecentPrint[] }>("/api/overview/recent-prints?limit=20").then((r) => { if (alive) setRecent(r.prints); }, () => undefined);
    return () => { alive = false; };
  }, [stamp]);

  const current = printers.find((p) => p.id === picked) ?? printers[0] ?? null;

  return (
    <>
      <header className="head-row">
        <div>
          <h1 className="page-title">{t("printers.title")}</h1>
          <p className="lede">{t("printers.lede")}</p>
        </div>
      </header>
      {error ? <div className="notice warn" role="alert">{t("printers.loadFailed")}: {error}</div> : null}
      {loaded && printers.length === 0 && !error ? (
        <div className="empty">
          <strong>{t("printers.empty.title")}</strong>
          <p className="measure">{t("printers.empty.body")}</p>
          <button type="button" className="btn" onClick={() => setDialog("new")}><Icon name="plus" />{t("printers.add")}</button>
        </div>
      ) : null}
      {printers.length > 0 ? (
        <nav className="pg-tabs" aria-label={t("printers.title")}>
          {printers.map((p) => {
            const model = printerModel(p.serial);
            const on = p.id === current?.id;
            return (
              <button key={p.id} type="button" className={`pg-tab${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => setPicked(p.id)}>
                <span className={`pg-dot is-${p.snapshot.status}`} aria-hidden="true" />
                <span className="pg-tab-text">
                  <strong>{p.name}</strong>
                  <span className="muted small">{[model, t(statusLabel[p.snapshot.status])].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            );
          })}
          <button type="button" className="pg-tab is-add" onClick={() => setDialog("new")}>
            <Icon name="plus" />
            <span className="pg-tab-text"><strong>{t("printers.add")}</strong></span>
          </button>
        </nav>
      ) : null}
      {current ? <PrinterView key={current.id} printer={current} recent={recent} onEdit={() => setDialog(current)} onChanged={reload} /> : null}
      {dialog ? <PrinterDialog existing={dialog === "new" ? null : dialog} onClose={() => setDialog(null)} onSaved={async () => { setDialog(null); await reload(); }} /> : null}
    </>
  );
}

function PrinterDialog({ existing, onClose, onSaved }: { existing: PrinterEntry | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [host, setHost] = useState(existing?.host ?? "");
  const [serial, setSerial] = useState(existing?.serial ?? "");
  const [code, setCode] = useState("");
  const [connection, setConnection] = useState<string>(existing?.connection ?? "lan");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    const body = { name, host: host.trim(), serial: serial.trim(), connection, ...(code ? { accessCode: code } : {}) };
    try {
      if (existing) await api.patch(`/api/printers/${existing.id}`, body);
      else await api.post("/api/printers", body);
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={existing ? t("printers.form.edit") : t("printers.form.add")}
      onClose={onClose}
      onSubmit={() => void save()}
      foot={<>
        <button type="button" className="btn ghost" onClick={onClose}>{t("printers.form.cancel")}</button>
        <button type="submit" className="btn" disabled={busy || !name.trim() || !serial.trim()}>{t("printers.form.save")}</button>
      </>}
    >
      <div className="stack">
        <label className="field"><span>{t("printers.form.name")}</span>
          <input className="input" value={name} placeholder={t("printers.form.namePh")} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field"><span id="conn-l">{t("printers.form.connection")}</span>
          <Select value={connection} onChange={(e) => setConnection(e.target.value)} aria-label={t("printers.form.connection")}>
            <option value="lan">{t("printers.form.lan")}</option>
            <option value="cloud">{t("printers.form.cloud")}</option>
          </Select>
        </div>
        <label className="field"><span>{t("printers.form.host")}</span>
          <input className="input mono" value={host} inputMode="decimal" placeholder={t("printers.form.hostPh")} onChange={(e) => setHost(e.target.value)} />
        </label>
        <label className="field"><span>{t("printers.form.serial")}</span>
          <input className="input mono" value={serial} placeholder={t("printers.form.serialPh")} autoComplete="off" onChange={(e) => setSerial(e.target.value)} />
        </label>
        <label className="field"><span>{t("printers.form.code")}</span>
          <input className="input mono" type="password" value={code} autoComplete="new-password" placeholder={existing?.accessCodeSet ? t("printers.form.codeKeep", { hint: existing.accessCodeHint ?? "••••" }) : t("printers.form.codePh")} onChange={(e) => setCode(e.target.value)} />
        </label>
        <p className="small muted">{t("printers.form.writeOnly")}</p>
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
      </div>
    </Dialog>
  );
}

function trayText(s: Summary): string | undefined {
  if (s.trayNowKind === "external") return t("printers.print.trayExternal");
  if (s.trayNowKind === "ams") return t("printers.print.trayAms", { ams: unitLetter(s.trayNowAms ?? 0), slot: (s.trayNowSlot ?? 0) + 1 });
  return undefined;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

function PrinterView({ printer, recent, onEdit, onChanged }: { printer: PrinterEntry; recent: RecentPrint[] | null; onEdit: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const snap = printer.snapshot;
  const s = snap.summary;
  const [ftps, setFtps] = useState<FtpsResult | null>(null);
  const [ftpsBusy, setFtpsBusy] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const act = async (path: "connect" | "disconnect") => {
    try {
      await api.post(`/api/printers/${printer.id}/${path}`);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const runFtps = async () => {
    setFtpsBusy(true);
    setFtps(null);
    try {
      setFtps(await api.post<FtpsResult>(`/api/printers/${printer.id}/ftps-test`));
    } catch (e) {
      setFtps({ ok: false, error: (e as Error).message, listings: {} });
    } finally {
      setFtpsBusy(false);
    }
  };
  const remove = async () => {
    await api.del(`/api/printers/${printer.id}`);
    setConfirmRemove(false);
    await onChanged();
  };

  const live = snap.status === "connected" || snap.status === "connecting";
  const model = printerModel(printer.serial);
  const fw = firmwareRows(s.firmware);
  const main = fw.find((r) => r.part === "printer");
  const families = amsFamilies(s.firmware);
  const hasSlots = s.ams.length > 0 || !!s.externalSpool;
  const last = lastPrintFor(printer.name, recent);

  return (
    <section className="pg" aria-label={printer.name}>
      {snap.lastError ? <div className="notice warn" role="alert">{snap.lastError}</div> : null}

      <div className="card pg-status">
        {snap.lastMessageAt || snap.status === "connected"
          ? <PrintStatus name={printer.name} model={model} snap={snap} last={last} variant="page" trayText={trayText(s)} />
          : <p className="muted">{t("printers.card.noMessage")}</p>}
        {snap.status === "connected" && !snap.lastMessageAt ? <p className="muted small">{t("printers.print.waiting")}</p> : null}
      </div>

      {snap.lastMessageAt ? (
        <div className="card pg-filament">
          <div className="pg-head"><h2 className="pg-h">{t("printers.filament.title")}</h2><span className="muted small">{t("printers.filament.hint")}</span></div>
          <AmsPanel printerId={printer.id} s={s} stamp={slotStamp(s)} online={snap.status === "connected"} />
        </div>
      ) : null}

      <div className="pg-grid">
        <section className="card pg-card">
          <h3 className="pg-h">{t("printers.card.printer")}</h3>
          <dl className="pg-dl">
            <Row label={t("printers.row.name")}>{printer.name}</Row>
            {model ? <Row label={t("printers.row.model")}>{model}</Row> : null}
            {main?.version ? <Row label={t("printers.row.firmware")}><span className="num">{main.version}</span></Row> : null}
            {s.printType ? <Row label={t("printers.row.printSource")}><span className="num">{s.printType}</span></Row> : null}
            {snap.lastMessageAt ? <Row label={t("printers.row.amsUnits")}><span className="num">{s.ams.length}</span></Row> : null}
            {snap.lastMessageAt ? <Row label={t("printers.print.activeTray")}>{trayText(s) ?? t("printers.print.trayNone")}</Row> : null}
          </dl>
        </section>

        <section className="card pg-card">
          <h3 className="pg-h">{t("printers.ams.units")}</h3>
          {!snap.lastMessageAt ? <p className="muted small">{t("printers.print.waiting")}</p> : !hasSlots ? <p className="muted small">{t("printers.ams.none")}</p> : (
            <ul className="pg-list">
              {s.ams.map((u) => (
                <li key={u.id}>
                  <span className="pg-li-main">
                    <strong>{t("printers.ams.unit", { n: unitLetter(u.id) })}{families.get(u.id) ? ` · ${families.get(u.id)}` : ""}</strong>
                    <span className="muted small">{t("printers.ams.slotsN", { n: u.trays.length })}</span>
                  </span>
                  <span className="pg-li-end mono small">
                    <AmsClimate unit={u} />
                  </span>
                </li>
              ))}
              {s.externalSpool ? (
                <li>
                  <span className="pg-li-main"><strong>{t("printers.ams.external")}</strong><span className="muted small">{t("printers.ams.externalSub")}</span></span>
                </li>
              ) : null}
            </ul>
          )}
        </section>

        <section className="card pg-card">
          <h3 className="pg-h">{t("printers.fw.title")}</h3>
          {s.firmware.length === 0 ? <p className="small muted">{t("printers.fw.none")}</p> : <FirmwareList rows={fw} />}
        </section>

        <section className="card pg-card">
          <h3 className="pg-h">{t("printers.card.connection")}</h3>
          <dl className="pg-dl">
            <Row label={t("printers.row.status")}><span className={`pg-status-v is-${snap.status}`}><span className={`pg-dot is-${snap.status}`} aria-hidden="true" />{t(statusLabel[snap.status])}</span></Row>
            <Row label={t("printers.row.lastMessage")}>{snap.lastMessageAt ? fmtAge(snap.lastMessageAt) : t("printers.card.noMessage")}</Row>
            <Row label={t("printers.row.link")}>{printer.connection === "lan" ? t("printers.card.lan") : t("printers.card.cloud")}</Row>
            {printer.host ? <Row label={t("printers.row.address")}><span className="num">{printer.host}</span></Row> : null}
            <Row label={t("printers.row.serial")}><span className="num">{maskSerial(printer.serial)}</span></Row>
            <Row label={t("printers.row.code")}>{printer.accessCodeSet ? t("printers.code.set") : t("printers.code.notSet")}</Row>
          </dl>
          <div className="pg-actions">
            {live
              ? <button type="button" className="btn ghost" onClick={() => void act("disconnect")}>{t("printers.disconnect")}</button>
              : <button type="button" className="btn" onClick={() => void act("connect")}><Icon name="plug" />{t("printers.connect")}</button>}
            <button type="button" className="btn ghost" onClick={() => void runFtps()} disabled={ftpsBusy || !printer.host}>{ftpsBusy ? t("printers.ftpsRunning") : t("printers.ftps")}</button>
            <button type="button" className="btn ghost" onClick={onEdit}><Icon name="pencil" />{t("printers.edit")}</button>
            <button type="button" className="btn quiet" onClick={() => setConfirmRemove(true)}><Icon name="trash" />{t("printers.remove")}</button>
          </div>
        </section>
      </div>

      {ftps ? <FtpsBlock r={ftps} /> : null}
      <RawMessages printerId={printer.id} open={rawOpen} setOpen={setRawOpen} stamp={snap.lastMessageAt} />

      {confirmRemove ? (
        <Dialog title={t("printers.removeTitle", { name: printer.name })} onClose={() => setConfirmRemove(false)}
          foot={<>
            <button type="button" className="btn ghost" onClick={() => setConfirmRemove(false)}>{t("printers.form.cancel")}</button>
            <button type="button" className="btn attention" onClick={() => void remove()}>{t("printers.remove")}</button>
          </>}>
          <p className="muted">{t("printers.removeBody")}</p>
        </Dialog>
      ) : null}
    </section>
  );
}

function fwLabel(r: FwRow): string {
  if (r.part === "ams") return r.unit ?? r.raw;
  if (r.part === "other") return r.raw;
  return t(`printers.fw.part.${r.part}`);
}

/** One row per part: the readable name, a muted line with the hardware revision, the version right-aligned in mono. */
function FirmwareList({ rows }: { rows: FwRow[] }) {
  return (
    <ul className="pg-fw">
      {rows.map((r, i) => (
        <li key={`${r.raw}-${i}`} title={r.raw}>
          <span className="pg-li-main">
            <strong>{fwLabel(r)}</strong>
            {r.hardware ? <span className="muted small">{t("printers.fw.hardwareN", { hw: r.hardware })}</span> : null}
          </span>
          <span className="num pg-fw-ver">{r.version ?? "–"}</span>
        </li>
      ))}
    </ul>
  );
}

/** Changes whenever a tray changes, so the slot list reloads then (and not on every progress message). */
function slotStamp(s: Summary): string {
  const t = (x: { id: number; empty: boolean; trayType: string | null; color: string | null; trayUuid: string | null }) => `${x.id}:${x.empty ? 0 : 1}:${x.trayType}:${x.color}:${x.trayUuid}`;
  return s.ams.map((u) => u.trays.map(t).join(",")).join("|") + "#" + (s.externalSpool ? t(s.externalSpool) : "") + "#" + s.trayNow;
}

function FtpsBlock({ r }: { r: FtpsResult }) {
  return (
    <div className="well ftps">
      <h3 className="eyebrow block-title">{t("printers.ftps.title")}</h3>
      {r.error ? <div className="notice warn" role="alert">{r.error}</div> : <p><span className="chip ok">{t("printers.ftps.ok")}</span></p>}
      {Object.entries(r.listings).map(([dir, l]) => (
        <div key={dir}>
          <p className="mono small"><strong>{dir}</strong></p>
          {l.error ? <p className="small muted">{t("printers.ftps.listError")}: {l.error}</p>
            : l.entries.length === 0 ? <p className="small muted">{t("printers.ftps.empty")}</p>
            : <ul className="fw">{l.entries.map((e) => (
                <li key={e.name}><span className="mono">{e.isDirectory ? `${e.name}/` : e.name}</span><span className="mono muted">{e.isDirectory ? "" : `${fmtNumber(e.size / 1024, { maximumFractionDigits: 0 })} KB · `}{fmtDateTime(e.modifiedAt)}</span></li>
              ))}</ul>}
        </div>
      ))}
    </div>
  );
}

function RawMessages({ printerId, open, setOpen, stamp }: { printerId: string; open: boolean; setOpen: (v: boolean) => void; stamp: number | null }) {
  const [messages, setMessages] = useState<RawMessage[]>([]);
  const last = useRef(0);

  useEffect(() => {
    if (!open) return;
    const now = Date.now();
    const wait = Math.max(0, 1000 - (now - last.current));
    const id = setTimeout(() => {
      last.current = Date.now();
      api.get<{ messages: RawMessage[] }>(`/api/printers/${printerId}/messages?limit=50`).then((r) => setMessages(r.messages), () => undefined);
    }, wait);
    return () => clearTimeout(id);
  }, [open, printerId, stamp]);

  return (
    <div className="raw">
      <button type="button" className="btn quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron" />{open ? t("printers.raw.hide") : t("printers.raw.show")}
      </button>
      {open ? (
        <div className="raw-list">
          <p className="small muted">{t("printers.raw.note", { n: 50 })}</p>
          {messages.length === 0 ? <p className="small muted">{t("printers.raw.empty")}</p> : messages.map((m, i) => (
            <details key={`${m.ts}-${i}`} className="well raw-item">
              <summary><span className="mono muted">{new Date(m.ts).toLocaleTimeString()}</span> <span className="mono">{m.topic}</span></summary>
              <pre className="mono">{JSON.stringify(m.payload, null, 2)}</pre>
            </details>
          ))}
        </div>
      ) : null}
    </div>
  );
}
