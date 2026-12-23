import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtAge, fmtDateTime, fmtDuration, fmtNumber } from "../format";
import { t } from "../i18n";
import type { BambuAccount, BambuDevice, CloudTask, Region } from "../types";

interface Props { account: BambuAccount | null; setAccount: (a: BambuAccount) => void; reloadPrinters: () => Promise<void> }

function errorText(e: unknown): string {
  if (e instanceof ApiError && e.excerpt) return `${e.message}. ${t("bambu.excerpt", { status: e.httpStatus ?? e.status, excerpt: e.excerpt })}`;
  return (e as Error).message;
}

export function BambuScreen({ account, setAccount, reloadPrinters }: Props) {
  const showLogin = !account?.linked || account.needsLogin;
  const usable = Boolean(account?.linked && !account.needsLogin);
  return (
    <>
      <header>
        <h1 className="page-title">{t("bambu.title")}</h1>
        <p className="lede">{t("bambu.lede")}</p>
      </header>
      <div className="stack">
        {account?.linked ? <StatusCard account={account} setAccount={setAccount} /> : null}
        {showLogin ? <LoginCard account={account} setAccount={setAccount} /> : null}
        {usable ? <Devices reloadPrinters={reloadPrinters} onNeedsLogin={() => account && setAccount({ ...account, needsLogin: true })} /> : null}
      </div>
    </>
  );
}

function StatusCard({ account, setAccount }: { account: BambuAccount; setAccount: (a: BambuAccount) => void }) {
  const logout = async () => setAccount(await api.post<BambuAccount>("/api/bambu/logout"));
  return (
    <section className="card" aria-label={t("bambu.status.title")}>
      <div className="head-row">
        <h2 className="panel-title">{t("bambu.status.title")}</h2>
        <button type="button" className="btn ghost" onClick={() => void logout()}>{t("bambu.logout")}</button>
      </div>
      {account.needsLogin ? <div className="notice warn" role="alert">{t("bambu.status.needsLogin")}</div> : null}
      <dl className="kv">
        <dt>{t("bambu.status.uid")}</dt><dd className="mono">{account.uid ?? "–"}</dd>
        <dt>{t("bambu.status.email")}</dt><dd className="mono">{account.emailMasked ?? "–"}</dd>
        <dt>{t("bambu.status.region")}</dt><dd>{account.region ? t(`bambu.region.${account.region}`) : "–"}</dd>
        <dt>{t("bambu.status.token")}</dt><dd>{fmtAge(account.obtainedAt)}</dd>
        <dt>{t("bambu.status.expires")}</dt><dd>{account.expiresAt ? fmtDateTime(account.expiresAt) : <span className="verify">{t("bambu.status.unknown")}</span>}</dd>
      </dl>
    </section>
  );
}

function LoginCard({ account, setAccount }: { account: BambuAccount | null; setAccount: (a: BambuAccount) => void }) {
  const [region, setRegion] = useState<string>(account?.region ?? "global");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "code" | "tfa">("password");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [token, setToken] = useState("");

  const fail = (e: unknown) => {
    setError(errorText(e));
    if (e instanceof ApiError && e.code === "bot_check") setTokenOpen(true);
  };

  const run = async (fn: () => Promise<{ result: string; account: BambuAccount }>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      setAccount(r.account);
      if (r.result === "ok") {
        setPassword("");
        setCode("");
        setStep("password");
      } else if (r.result === "code_required") setStep("code");
      else if (r.result === "tfa_required") setStep("tfa");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/bambu/code/send", { region, email });
      setSent(true);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const tokenLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ result: string; account: BambuAccount }>("/api/bambu/login/token", { region, token });
      setToken("");
      setAccount(r.account);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (step === "password") return run(() => api.post("/api/bambu/login", { region, email, password }));
    if (step === "code") return run(() => api.post("/api/bambu/login/code", { code }));
    return run(() => api.post("/api/bambu/login/tfa", { code }));
  };

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="panel-title">{t("bambu.login")}</h2>
      <div className="form-grid">
        <div className="field"><span>{t("bambu.region")}</span>
          <Select value={region} onChange={(e) => setRegion(e.target.value)} aria-label={t("bambu.region")} disabled={step !== "password"}>
            <option value="global">{t("bambu.region.global")}</option>
            <option value="china">{t("bambu.region.china")}</option>
          </Select>
        </div>
        <label className="field"><span>{t("bambu.email")}</span>
          <input className="input" type="email" value={email} placeholder={t("bambu.emailPh")} autoComplete="username" disabled={step !== "password"} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field"><span>{t("bambu.password")}</span>
          <input className="input" type="password" value={password} autoComplete="current-password" disabled={step !== "password"} onChange={(e) => setPassword(e.target.value)} />
        </label>
      </div>
      {step === "password" ? <p className="small muted">{t("bambu.passwordNote")}</p> : null}

      {step === "code" ? (
        <div className="stack tight">
          <div className="notice">{t("bambu.codeNeeded")}</div>
          <label className="field narrow"><span>{t("bambu.code")}</span>
            <input className="input mono" value={code} inputMode="numeric" autoComplete="one-time-code" placeholder={t("bambu.codePh")} onChange={(e) => setCode(e.target.value)} />
          </label>
          <div className="row">
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void sendCode()}>{t("bambu.codeSend")}</button>
            {sent ? <span className="small muted" role="status">{t("bambu.codeSent")}</span> : null}
          </div>
        </div>
      ) : null}
      {step === "tfa" ? (
        <div className="stack tight">
          <div className="notice">{t("bambu.tfaNeeded")}</div>
          <label className="field narrow"><span>{t("bambu.tfa")}</span>
            <input className="input mono" value={code} inputMode="numeric" autoComplete="one-time-code" placeholder={t("bambu.tfaPh")} onChange={(e) => setCode(e.target.value)} />
          </label>
        </div>
      ) : null}

      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      <div className="row end">
        <button type="submit" className="btn" disabled={busy || (step === "password" ? !email || !password : code.length < 4)}>
          {busy ? t("bambu.loggingIn") : step === "password" ? t("bambu.login") : step === "code" ? t("bambu.codeLogin") : t("bambu.tfaLogin")}
        </button>
      </div>

      <details className="token-login" open={tokenOpen} onToggle={(e) => setTokenOpen(e.currentTarget.open)}>
        <summary>{t("bambu.token.title")}</summary>
        <div className="stack tight">
          <p className="small">{t("bambu.token.why")}</p>
          <ol className="small steps">
            <li>{t("bambu.token.step1")}</li>
            <li>{t("bambu.token.step2")}</li>
            <li>{t("bambu.token.step3")}</li>
          </ol>
          <label className="field"><span>{t("bambu.token.field")}</span>
            <input className="input mono" type="password" value={token} autoComplete="off" spellCheck={false} placeholder={t("bambu.token.ph")} onChange={(e) => setToken(e.target.value)} />
          </label>
          <p className="small muted">{t("bambu.token.note")}</p>
          <div className="row end">
            <button type="button" className="btn" disabled={busy || token.trim().length < 20} onClick={() => void tokenLogin()}>{busy ? t("bambu.loggingIn") : t("bambu.token.submit")}</button>
          </div>
        </div>
      </details>
    </form>
  );
}

function Devices({ reloadPrinters, onNeedsLogin }: { reloadPrinters: () => Promise<void>; onNeedsLogin: () => void }) {
  const toast = useToast();
  const [devices, setDevices] = useState<BambuDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [useFor, setUseFor] = useState<BambuDevice | null>(null);
  const [deviceId, setDeviceId] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      setDevices((await api.get<{ devices: BambuDevice[] }>("/api/bambu/devices")).devices);
    } catch (e) {
      if (e instanceof ApiError && e.code === "needs_login") onNeedsLogin();
      else setError(errorText(e));
    }
  }, [onNeedsLogin]);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <section className="card" aria-label={t("bambu.devices.title")}>
        <div className="head-row">
          <h2 className="panel-title">{t("bambu.devices.title")}</h2>
          <button type="button" className="btn ghost" onClick={() => void load()}><Icon name="refresh" />{t("bambu.devices.refresh")}</button>
        </div>
        {error ? <div className="notice warn" role="alert">{t("bambu.loadFailed")}: {error}</div> : null}
        {devices && devices.length === 0 ? <div className="empty"><strong>{t("bambu.devices.title")}</strong><p>{t("bambu.devices.empty")}</p></div> : null}
        <div className="grid wide">
          {(devices ?? []).map((d) => (
            <div key={d.devId} className="card device">
              <div className="tray-top"><strong>{d.name || d.devId}</strong><span className={`chip${d.online ? " ok" : ""}`}>{d.online ? t("bambu.devices.online") : t("bambu.devices.offline")}</span></div>
              <span className="small muted">{d.product ?? d.model ?? "–"}</span>
              <span className="code">{d.devId}</span>
              <div className="small muted">{t("bambu.devices.status")}: <span className="mono">{d.printStatus ?? "–"}</span> · {t("bambu.devices.nozzle")}: <span className="num">{fmtNumber(d.nozzleDiameter, { maximumFractionDigits: 2 })}</span> mm</div>
              <div className="row">
                <button type="button" className="btn ghost" onClick={() => setUseFor(d)}>{t("bambu.devices.use")}</button>
                <button type="button" className="btn quiet" onClick={() => setDeviceId(d.devId)}>{t("bambu.tasks.title")}</button>
              </div>
            </div>
          ))}
        </div>
      </section>
      {devices ? <Tasks devices={devices} deviceId={deviceId} setDeviceId={setDeviceId} onNeedsLogin={onNeedsLogin} /> : null}
      {useFor ? <UseDialog device={useFor} onClose={() => setUseFor(null)} onDone={async () => { toast(t("bambu.devices.used", { name: useFor.name })); setUseFor(null); await reloadPrinters(); }} /> : null}
    </>
  );
}

function UseDialog({ device, onClose, onDone }: { device: BambuDevice; onClose: () => void; onDone: () => Promise<void> }) {
  const [host, setHost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/bambu/devices/${encodeURIComponent(device.devId)}/use`, host.trim() ? { host: host.trim() } : {});
      await onDone();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("bambu.devices.useTitle", { name: device.name || device.devId })} onClose={onClose} onSubmit={() => void go()}
      foot={<><button type="button" className="btn ghost" onClick={onClose}>{t("printers.form.cancel")}</button><button type="submit" className="btn" disabled={busy}>{t("bambu.devices.use")}</button></>}>
      <label className="field"><span>{t("bambu.devices.useHost")}</span>
        <input className="input mono" value={host} placeholder={t("bambu.devices.useHostPh")} onChange={(e) => setHost(e.target.value)} />
      </label>
      <p className="small muted">{t("bambu.devices.useHelp")}</p>
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
    </Dialog>
  );
}

function statusChip(s: number | null) {
  if (s === 2) return <span className="chip ok">{t("bambu.tasks.finished")}</span>;
  if (s === 3) return <span className="chip warn">{t("bambu.tasks.failed")}</span>;
  return <span className="chip">{t("bambu.tasks.other", { n: s ?? "–" })}</span>;
}

function Tasks({ devices, deviceId, setDeviceId, onNeedsLogin }: { devices: BambuDevice[]; deviceId: string; setDeviceId: (v: string) => void; onNeedsLogin: () => void }) {
  const [data, setData] = useState<{ total: number | null; tasks: CloudTask[]; raw: unknown } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"table" | "raw">("table");

  useEffect(() => {
    let alive = true;
    setError(null);
    api.get<{ total: number | null; tasks: CloudTask[]; raw: unknown }>(`/api/bambu/tasks?deviceId=${encodeURIComponent(deviceId)}`).then(
      (r) => { if (alive) setData(r); },
      (e) => { if (!alive) return; if (e instanceof ApiError && e.code === "needs_login") onNeedsLogin(); else setError(errorText(e)); },
    );
    return () => { alive = false; };
  }, [deviceId, onNeedsLogin]);

  return (
    <section className="card" aria-label={t("bambu.tasks.title")}>
      <div className="head-row">
        <h2 className="panel-title">{t("bambu.tasks.title")} <span className="verify">{t("bambu.verify")}</span></h2>
        <div className="row">
          <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} aria-label={t("bambu.tasks.device")}>
            <option value="">{t("bambu.tasks.all")}</option>
            {devices.map((d) => <option key={d.devId} value={d.devId}>{d.name || d.devId}</option>)}
          </Select>
          <div className="seg" role="group">
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>{t("bambu.tasks.table")}</button>
            <button type="button" aria-pressed={view === "raw"} onClick={() => setView("raw")}>{t("bambu.tasks.raw")}</button>
          </div>
        </div>
      </div>
      {error ? <div className="notice warn" role="alert">{t("bambu.loadFailed")}: {error}</div> : null}
      {data && view === "raw" ? <pre className="well mono raw-json">{JSON.stringify(data.raw, null, 2)}</pre> : null}
      {data && view === "table" ? (
        data.tasks.length === 0 ? <div className="empty"><strong>{t("bambu.tasks.title")}</strong><p>{t("bambu.tasks.empty")}</p></div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr>
                <th>{t("bambu.tasks.date")}</th><th>{t("bambu.tasks.name")}</th><th>{t("bambu.tasks.status")}</th>
                <th className="r">{t("bambu.tasks.duration")}</th><th className="r">{t("bambu.tasks.grams")}</th><th>{t("bambu.tasks.slots")}</th>
              </tr></thead>
              <tbody>
                {data.tasks.map((k, i) => (
                  <tr key={`${k.startTime}-${i}`}>
                    <td className="nowrap">{fmtDateTime(k.startTime)}</td>
                    <td><span className="cell-title">{k.title || "–"}</span>{k.deviceName ? <span className="small muted"> · {k.deviceName}</span> : null}</td>
                    <td>{statusChip(k.status)}</td>
                    <td className="r num nowrap">{fmtDuration(k.costTime)}</td>
                    <td className="r num nowrap">{fmtNumber(k.weight)}<small className="muted"> g</small></td>
                    <td>
                      <div className="slots">
                        {k.slots.length === 0 ? <span className="muted">–</span> : k.slots.map((sl, j) => (
                          <span key={j} className="slot" title={t("bambu.tasks.slotLabel", { ams: (sl.amsId ?? 0) + 1, slot: (sl.slotId ?? 0) + 1 })}>
                            <Swatch color={sl.targetColor ?? sl.sourceColor} label={sl.filamentType ?? undefined} />
                            <span className="num">{fmtNumber(sl.weight)}<small className="muted"> g</small></span>
                            {sl.filamentType ? <span className="small muted mono">{sl.filamentType}</span> : null}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.total !== null ? <p className="small muted num">{t("bambu.tasks.total", { n: fmtNumber(data.total, { maximumFractionDigits: 0 }) })}</p> : null}
          </div>
        )
      ) : null}
    </section>
  );
}
