import { useEffect, useState } from "react";
import { api } from "../api";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { CURRENCIES, fmtMoney } from "../format";
import { t, type Key } from "../i18n";
import { LabelSettingsForm } from "../labels/LabelSettingsForm";
import { useLabelSettings } from "../labels/useLabelSettings";
import { NOTIF_KINDS, START_PAGES, usePrefs, type PrefsPatch } from "../prefs";
import { Heart } from "../shell/Heart";
import { THEMES } from "../shell/appearance";
import type { About, BambuAccount } from "../types";
import { BambuScreen } from "./Bambu";

export const GITHUB = "https://github.com/DaveRutten/Filamentry";

/** Saves a preference and says so; a failure puts the old value back and shows the reason. */
function useSave() {
  const { update } = usePrefs();
  const toast = useToast();
  return async (patch: PrefsPatch) => {
    try {
      await update(patch);
    } catch (e) {
      toast((e as Error).message);
    }
  };
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <b>{title}</b>
        {hint ? <span className="small muted">{hint}</span> : null}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={on} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <i />
    </label>
  );
}

// ---------- appearance ----------

export function AppearanceTab() {
  const { prefs } = usePrefs();
  const save = useSave();
  const codes = CURRENCIES.includes(prefs.currency as (typeof CURRENCIES)[number]) ? [...CURRENCIES] : [prefs.currency, ...CURRENCIES];
  const start = START_PAGES.includes(prefs.startPage as (typeof START_PAGES)[number]) ? prefs.startPage : "inventory";
  return (
    <section className="card set-card" aria-label={t("profile.tab.appearance")}>
      <Row title={t("theme.label")} hint={t("set.theme.hint")}>
        <div className="seg" role="group" aria-label={t("theme.label")}>
          {THEMES.map((v) => (
            <button key={v} type="button" aria-pressed={prefs.theme === v} onClick={() => void save({ theme: v })}>{t(`theme.${v}`)}</button>
          ))}
        </div>
      </Row>
      <Row title={t("set.grain")} hint={t("set.grain.hint")}>
        <Switch on={prefs.grain} label={t("set.grain")} onChange={(v) => void save({ grain: v })} />
      </Row>
      <Row title={t("set.gradient")} hint={t("set.gradient.hint")}>
        <Switch on={prefs.gradient} label={t("set.gradient")} onChange={(v) => void save({ gradient: v })} />
      </Row>
      <Row title={t("set.start")} hint={t("set.start.hint")}>
        <Select value={start} aria-label={t("set.start")} onChange={(e) => void save({ startPage: e.target.value })}>
          {START_PAGES.map((p) => <option key={p} value={p}>{t(`nav.${p}` as Key)}</option>)}
        </Select>
      </Row>
      <Row title={t("set.currency")} hint={t("set.currency.hint", { example: fmtMoney(129900, prefs.currency) })}>
        <Select value={prefs.currency} aria-label={t("set.currency")} onChange={(e) => void save({ currency: e.target.value })}>
          {codes.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
      </Row>
    </section>
  );
}

// ---------- notifications ----------

export function NotificationsTab() {
  const { prefs } = usePrefs();
  const save = useSave();
  const [grams, setGrams] = useState(String(prefs.lowStockGrams));
  const [bad, setBad] = useState(false);
  useEffect(() => setGrams(String(prefs.lowStockGrams)), [prefs.lowStockGrams]);
  const commit = () => {
    const n = Number(grams.trim());
    if (!/^\d{1,4}$/.test(grams.trim()) || n > 5000) return setBad(true);
    setBad(false);
    if (n !== prefs.lowStockGrams) void save({ lowStockGrams: n });
  };
  return (
    <div className="stack">
      <section className="card set-card" aria-label={t("profile.tab.notifications")}>
        {NOTIF_KINDS.map((k) => (
          <Row key={k} title={t(`notif.kind.${k}` as Key)} hint={t(`set.notif.${k}.hint` as Key)}>
            <Switch on={prefs.notifications[k]} label={t(`notif.kind.${k}` as Key)} onChange={(v) => void save({ notifications: { [k]: v } })} />
          </Row>
        ))}
      </section>
      <section className="card set-card" aria-label={t("set.low")}>
        <Row title={t("set.low")} hint={t("set.low.hint")}>
          <label className="unit-input">
            <input className="input mono" inputMode="numeric" value={grams} aria-invalid={bad} aria-label={t("set.low")} onChange={(e) => setGrams(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
            <span className="muted">g</span>
          </label>
        </Row>
        {bad ? <p className="small" role="alert" style={{ color: "var(--warn)" }}>{t("set.low.bad")}</p> : null}
      </section>
    </div>
  );
}

// ---------- connections ----------

interface BambuProps { account: BambuAccount | null; setAccount: (a: BambuAccount) => void; reloadPrinters: () => Promise<void> }

export function ConnectionsTab(p: BambuProps) {
  return (
    <div className="stack">
      <section className="card set-card" aria-label={t("nav.printers")}>
        <Row title={t("nav.printers")} hint={t("set.conn.printers")}>
          <a className="btn ghost" href="#/printers">{t("set.conn.openPrinters")}</a>
        </Row>
      </section>
      <div>
        <h2 className="panel-title">{t("bambu.title")}</h2>
        <p className="lede">{t("bambu.lede")}</p>
        <BambuScreen {...p} />
      </div>
    </div>
  );
}

// ---------- labels ----------

export function LabelsTab() {
  const labels = useLabelSettings();
  return (
    <section className="card" aria-label={t("labels.settings.section")}>
      <h2 className="panel-title">{t("labels.settings.section")}</h2>
      {labels.loaded ? <LabelSettingsForm settings={labels.settings} save={labels.save} withFormat /> : <p className="muted" role="status">{t("app.loading")}</p>}
    </section>
  );
}

// ---------- about ----------

export function AboutTab() {
  const [about, setAbout] = useState<About | null>(null);
  useEffect(() => { api.get<About>("/api/about").then(setAbout, () => undefined); }, []);
  return (
    <div className="stack">
      <section className="card" aria-label={t("about.title")}>
        <h2 className="panel-title">Filamentry</h2>
        <p className="lede">{t("about.lede")}</p>
        <dl className="kv">
          <dt>{t("about.version")}</dt><dd className="mono">{about?.version ?? "–"}</dd>
          <dt>{t("about.license")}</dt><dd className="mono">{about?.license ?? "AGPL-3.0"}</dd>
          <dt>{t("about.dataDir")}</dt><dd className="mono">{about?.dataDir ?? "–"}</dd>
          <dt>{t("about.keyDir")}</dt><dd className="mono">{about?.keyDir ?? "–"}</dd>
          <dt>{t("about.database")}</dt><dd className="mono">{about ? `${about.database.scheme} · ${about.database.file}` : "–"}</dd>
        </dl>
        <p className="small muted measure">{t("about.keysNote")}</p>
        <div className="row">
          <a className="btn ghost" href={GITHUB} target="_blank" rel="noopener noreferrer">{t("about.github")}</a>
        </div>
      </section>
      <section className="card support-card" aria-label={t("support.title")}>
        <h2 className="panel-title support-title"><span className="support-heart"><Heart size={18} /></span>{t("support.title")}</h2>
        <p className="measure">{t("support.body")}</p>
        <p className="small muted measure">{t("support.soon")}</p>
      </section>
    </div>
  );
}
