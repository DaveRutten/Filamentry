import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Meter, Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtAge, fmtDateTime, fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import type { PrinterEntry } from "../store";
import type { AmsTray, ConnStatus, FtpsResult, RawMessage, Summary } from "../types";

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
      {snap.lastMessageAt ? <AmsBlock s={s} /> : null}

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
    : s.trayNowKind === "ams" ? t("printers.print.trayAms", { ams: (s.trayNowAms ?? 0) + 1, slot: (s.trayNowSlot ?? 0) + 1 })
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
      {s.firmware.length === 0 ? <p className="small muted">{t("printers.fw.none")}</p> : (
        <ul className="fw">
          {s.firmware.map((m, i) => (
            <li key={`${m.name}-${i}`}><span className="mono">{m.name}</span><span className="mono muted">{m.swVer ?? "–"}{m.hwVer ? ` · ${m.hwVer}` : ""}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TrayTile({ tray, active, label }: { tray: AmsTray; active: boolean; label: string }) {
  return (
    <div className={`tray${active ? " is-active" : ""}${tray.empty ? " is-empty" : ""}`}>
      <Swatch color={tray.color} cols={tray.cols} empty={tray.empty} />
      <div className="tray-body">
        <div className="tray-top"><span className="eyebrow">{label}</span>{active ? <span className="chip live"><span className="dot" />{t("printers.print.activeTray")}</span> : null}</div>
        {tray.empty ? <span className="muted small">{t("printers.ams.empty")}</span> : (
          <>
            <span className="tray-type">{tray.subBrands ?? tray.trayType ?? "–"}{tray.subBrands && tray.trayType ? <small className="muted mono"> {tray.trayType}</small> : null}</span>
            <div className="tray-meta">
              <Meter value={tray.remain} warnBelow={15} label={t("printers.ams.remain")} />
              <span className="num">{tray.remain === null || tray.remain < 0 ? <span className="muted">{t("printers.ams.unknown")}</span> : <>{fmtNumber(tray.remain, { maximumFractionDigits: 0 })}<small className="muted"> %</small></>}</span>
            </div>
            <span className={`chip${tray.rfid ? " ok" : ""}`}>{tray.rfid ? t("printers.ams.rfidYes") : t("printers.ams.rfidNo")}</span>
          </>
        )}
      </div>
    </div>
  );
}

function AmsBlock({ s }: { s: Summary }) {
  if (s.ams.length === 0 && !s.externalSpool) return <p className="small muted">{t("printers.ams.none")}</p>;
  return (
    <div className="ams">
      {s.ams.map((u) => (
        <div key={u.id} className="ams-unit">
          <div className="ams-head">
            <h3 className="eyebrow">{t("printers.ams.unit", { n: u.id + 1 })}</h3>
            <span className="small muted">{t("printers.ams.humidity")} <span className="num">{fmtNumber(u.humidity, { maximumFractionDigits: 0 })}</span> · {t("printers.ams.temp")} <span className="num">{fmtNumber(u.temp)}</span> °C</span>
          </div>
          <div className="trays">
            {u.trays.map((tr) => (
              <TrayTile key={tr.id} tray={tr} label={`${u.id + 1}.${tr.id + 1}`} active={s.trayNowKind === "ams" && s.trayNowAms === u.id && s.trayNowSlot === tr.id} />
            ))}
          </div>
        </div>
      ))}
      {s.externalSpool ? (
        <div className="ams-unit">
          <div className="ams-head"><h3 className="eyebrow">{t("printers.ams.external")}</h3></div>
          <div className="trays"><TrayTile tray={s.externalSpool} label="Ext" active={s.trayNowKind === "external"} /></div>
        </div>
      ) : null}
    </div>
  );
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
