import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Meter } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtAge, fmtDateTime, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import type { PrinterEntry } from "../store";
import type { ConnStatus, FtpsResult, RawMessage, Summary } from "../types";
import { AmsPanel } from "../usage/AmsPanel";
import { firmwareRows, type FwRow } from "../usage/firmware";

const statusLabel: Record<ConnStatus, Key> = {
  connected: "status.connected",
  connecting: "status.connecting",
  disconnected: "status.disconnected",
  error: "status.error",
};

interface Props { printers: PrinterEntry[]; loaded: boolean; error: string | null; reload: () => Promise<void> }

export function PrintersScreen({ printers, loaded, error, reload }: Props) {
  const [dialog, setDialog] = useState<null | "new" | PrinterEntry>(null);

  return (
    <>
      <header className="head-row">
        <div>
          <h1 className="page-title">{t("printers.title")}</h1>
          <p className="lede">{t("printers.lede")}</p>
        </div>
        <button type="button" className="btn" onClick={() => setDialog("new")}><Icon name="plus" />{t("printers.add")}</button>
      </header>
      {error ? <div className="notice warn" role="alert">{t("printers.loadFailed")}: {error}</div> : null}
      {loaded && printers.length === 0 && !error ? (
        <div className="empty">
          <strong>{t("printers.empty.title")}</strong>
          <p className="measure">{t("printers.empty.body")}</p>
          <button type="button" className="btn" onClick={() => setDialog("new")}><Icon name="plus" />{t("printers.add")}</button>
        </div>
      ) : null}
      <div className="stack">
        {printers.map((p) => <PrinterCard key={p.id} printer={p} onEdit={() => setDialog(p)} onChanged={reload} />)}
      </div>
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

function PrinterCard({ printer, onEdit, onChanged }: { printer: PrinterEntry; onEdit: () => void; onChanged: () => Promise<void> }) {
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
  const chipCls = snap.status === "connected" ? "ok live" : snap.status === "error" ? "warn" : "";

  return (
    <section className="card printer" aria-label={printer.name}>
      <header className="printer-head">
        <div className="printer-title">
          <h2 className="panel-title">{printer.name}</h2>
          <span className={`chip ${chipCls}`}><span className="dot" />{t(statusLabel[snap.status])}</span>
          <span className="code">{printer.connection === "lan" ? t("printers.card.lan") : t("printers.card.cloud")}</span>
          {printer.host ? <span className="code">{printer.host}</span> : null}
          <span className="code">{printer.serial}</span>
          {printer.accessCodeHint ? <span className="code">{printer.accessCodeHint}</span> : null}
        </div>
        <div className="row">
          {live
            ? <button type="button" className="btn ghost" onClick={() => void act("disconnect")}>{t("printers.disconnect")}</button>
            : <button type="button" className="btn" onClick={() => void act("connect")}><Icon name="plug" />{t("printers.connect")}</button>}
          <button type="button" className="btn ghost" onClick={() => void runFtps()} disabled={ftpsBusy || !printer.host}>{ftpsBusy ? t("printers.ftpsRunning") : t("printers.ftps")}</button>
          <button type="button" className="btn icon quiet" aria-label={t("printers.edit")} onClick={onEdit}><Icon name="pencil" /></button>
          <button type="button" className="btn icon quiet" aria-label={t("printers.remove")} onClick={() => setConfirmRemove(true)}><Icon name="trash" /></button>
        </div>
      </header>

      {snap.lastError ? <div className="notice warn" role="alert">{snap.lastError}</div> : null}
      <p className="small muted">{snap.lastMessageAt ? t("printers.card.lastMessage", { when: fmtAge(snap.lastMessageAt) }) : t("printers.card.noMessage")}</p>

      {snap.lastMessageAt ? (
        <div className="printer-grid">
          <PrintBlock s={s} />
          <FirmwareBlock s={s} />
        </div>
      ) : snap.status === "connected" ? <p className="muted">{t("printers.print.waiting")}</p> : null}
      {snap.lastMessageAt ? <AmsPanel printerId={printer.id} s={s} stamp={slotStamp(s)} /> : null}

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

function Fig({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="stat"><b className="num">{children}</b><span>{label}</span></div>;
}

function PrintBlock({ s }: { s: Summary }) {
  const tray =
    s.trayNowKind === "none" ? t("printers.print.trayNone")
    : s.trayNowKind === "external" ? t("printers.print.trayExternal")
    : s.trayNowKind === "ams" ? t("printers.print.trayAms", { ams: String.fromCharCode(65 + (s.trayNowAms ?? 0)), slot: (s.trayNowSlot ?? 0) + 1 })
    : "–";
  const failed = s.failReason && s.failReason !== "0";
  return (
    <div>
      <h3 className="eyebrow block-title">{t("printers.print.title")}</h3>
      <div className="print-state">
        <span className="chip">{s.gcodeState ?? "–"}</span>
        <span className="job" title={s.gcodeFile ?? undefined}>{s.subtaskName ?? s.gcodeFile ?? "–"}</span>
      </div>
      <div className="progress-row">
        <Meter value={s.percent} label={t("printers.print.progress")} />
        <span className="num">{fmtNumber(s.percent, { maximumFractionDigits: 0 })}<small className="muted"> %</small></span>
      </div>
      <div className="stats">
        <Fig label={t("printers.print.layer")}>{fmtNumber(s.layer, { maximumFractionDigits: 0 })}<small> / {fmtNumber(s.totalLayers, { maximumFractionDigits: 0 })}</small></Fig>
        <Fig label={t("printers.print.remaining")}>{fmtNumber(s.remainingTime, { maximumFractionDigits: 0 })}<small> {t("printers.print.remainingUnit")}?</small></Fig>
        <Fig label={t("printers.print.activeTray")}><span className="tray-now">{tray}</span></Fig>
      </div>
      {failed ? <p className="small"><span className="chip warn">{t("printers.print.fail")}: {s.failReason}</span></p> : null}
      {s.printType ? <p className="small muted mono">{s.printType}</p> : null}
    </div>
  );
}

function FirmwareBlock({ s }: { s: Summary }) {
  return (
    <div>
      <h3 className="eyebrow block-title">{t("printers.fw.title")}</h3>
      {s.firmware.length === 0 ? <p className="small muted">{t("printers.fw.none")}</p> : <FirmwareList rows={firmwareRows(s.firmware)} />}
    </div>
  );
}

function fwLabel(r: FwRow): string {
  if (r.part === "ams") return r.unit ?? r.raw;
  if (r.part === "other") return r.raw;
  return t(`printers.fw.part.${r.part}`);
}

/** The printer firmware as the headline (the version the Bambu app shows), the parts below it. */
function FirmwareList({ rows }: { rows: FwRow[] }) {
  const main = rows[0]?.part === "printer" ? rows[0] : null;
  const parts = main ? rows.slice(1) : rows;
  return (
    <div className="fw">
      {main ? (
        <div className="fw-main" title={main.raw}>
          <span className="fw-main-label">{t("printers.fw.part.printer")}</span>
          <span className="fw-main-ver num">{main.version ?? "–"}</span>
        </div>
      ) : null}
      {parts.length > 0 ? (
        <dl className="fw-parts">
          {parts.map((r, i) => (
            <div key={`${r.raw}-${i}`} className="fw-row" title={r.raw}>
              <dt>{fwLabel(r)}</dt>
              <dd>
                <span className="num">{r.version ?? "–"}</span>
                {r.hardware ? <span className="fw-hw" title={t("printers.fw.hardware")}>{r.hardware}</span> : <span className="fw-hw is-empty" aria-hidden="true" />}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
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
