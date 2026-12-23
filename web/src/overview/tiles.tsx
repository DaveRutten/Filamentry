import type { ReactNode } from "react";
import { Icon } from "../components/Icon";
import { SpoolArt } from "../components/SpoolArt";
import { fmtAge, fmtMoney, fmtNumber, hexColor } from "../format";
import { t, type Key } from "../i18n";
import { artFinish, fmtGrams, fmtKg } from "../inventory/helpers";
import type { InventorySummary, Spool } from "../inventory/types";
import type { ImportSummary } from "../imports/types";
import { spoolHash } from "../labels/link";
import type { PrinterEntry } from "../store";
import type { ConnStatus } from "../types";
import { unitLetter } from "../usage/AmsPanel";
import type { SlotView } from "../usage/types";
import { useSlots } from "../usage/useSlots";
import { lowRows, materialTotals, sealedSpools } from "./helpers";
import type { Costs, RecentPrint } from "./types";

const MAX_ROWS = 5;

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel ov-panel">
      <h2 className="ov-h">{title}</h2>
      {children}
    </section>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="ov-empty muted small">{children}</p>;
const More = ({ n, hash }: { n: number; hash: string }) => (n > 0 ? <a className="ov-more small" href={hash}>{t("ov.more", { n })}</a> : null);

// ---------------------------------------------------------------- printer and AMS

const ACTIVE = new Set(["RUNNING", "PREPARE", "PAUSE"]);
const connLabel: Record<ConnStatus, Key> = { connected: "status.connected", connecting: "status.connecting", disconnected: "status.disconnected", error: "status.error" };

function SlotCell({ label, active, slot, tray }: { label: string; active: boolean; slot: SlotView | undefined; tray: PrinterEntry["snapshot"]["summary"]["ams"][number]["trays"][number] }) {
  const spool = slot?.spool ?? null;
  const empty = slot ? slot.empty : tray.empty || !tray.trayType;
  const cls = `ov-slot${active ? " is-active" : ""}${empty ? " is-empty" : ""}`;
  const head = (
    <span className="ov-slot-top">
      <span className="eyebrow">{label}</span>
      {active ? <span className="ov-slot-live" title={t("printers.print.activeTray")} /> : null}
    </span>
  );
  if (empty) return <div className={cls}>{head}<span className="ov-slot-art" /><span className="ov-slot-name muted">{t("printers.ams.empty")}</span><span className="ov-slot-g muted small">&nbsp;</span></div>;
  if (!spool) {
    const hex = hexColor(tray.color);
    return (
      <a className={`${cls} is-unknown`} href="#/printers" title={t("ov.machine.unknownSpool")}>
        {head}
        <span className="ov-slot-art"><i className="ov-dot" style={hex ? { background: hex } : undefined} /></span>
        <span className="ov-slot-name">{tray.subBrands ?? tray.trayType ?? "–"}</span>
        <span className="ov-slot-g muted small">{t("ov.machine.unknownSpool")}</span>
      </a>
    );
  }
  return (
    <a className={cls} href={spoolHash(spool.code)} title={`${spool.code} · ${spool.colorName}`}>
      {head}
      <span className="ov-slot-art"><SpoolArt colors={spool.colors} finish={artFinish(spool.finish, spool.material)} fill={spool.percent / 100} size={48} label="" /></span>
      <span className="ov-slot-name">{spool.colorName}</span>
      <span className="ov-slot-g num small">{fmtGrams(spool.remaining)}</span>
    </a>
  );
}

function PrinterBlock({ printer }: { printer: PrinterEntry }) {
  const { snapshot: snap } = printer;
  const s = snap.summary;
  const { slots } = useSlots(printer.id, String(snap.lastMessageAt ?? 0));
  const online = snap.status === "connected";
  const printing = online && ACTIVE.has(s.gcodeState ?? "");
  const paused = printing && s.gcodeState === "PAUSE";
  const find = (amsId: number | null, slotId: number) => slots?.find((x) => x.amsId === amsId && x.slotId === slotId);
  const hasSlots = s.ams.length > 0 || !!s.externalSpool;
  const pct = s.percent === null ? null : Math.max(0, Math.min(100, s.percent));
  const state = !online ? t(connLabel[snap.status]) : paused ? t("ov.machine.paused") : printing ? t("ov.machine.printing") : t("ov.machine.idle");
  const chip = !online ? (snap.status === "error" ? "chip warn" : "chip") : printing ? "chip live" : "chip ok";

  return (
    <div className="ov-printer">
      <div className="ov-job">
        <div className="ov-job-head">
          <span className="ov-printer-name">{printer.name}</span>
          <span className={chip}>{printing ? <span className="dot" /> : null}{state}</span>
        </div>
        {printing ? (
          <>
            <h3 className="ov-job-title" title={s.subtaskName ?? s.gcodeFile ?? undefined}>{s.subtaskName ?? s.gcodeFile ?? "–"}</h3>
            <div className="ov-figs">
              <div><div className="ov-fig num">{pct === null ? "–" : `${fmtNumber(pct, { maximumFractionDigits: 0 })}%`}</div><div className="muted small">{t("ov.machine.progress")}</div></div>
              <div><div className="ov-fig num">{s.layer === null ? "–" : fmtNumber(s.layer, { maximumFractionDigits: 0 })}{s.totalLayers ? <span className="muted">/{fmtNumber(s.totalLayers, { maximumFractionDigits: 0 })}</span> : null}</div><div className="muted small">{t("ov.machine.layer")}</div></div>
            </div>
            <div className="ov-layers" role="progressbar" aria-label={t("ov.machine.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}><span style={{ width: `${pct ?? 0}%` }} /></div>
          </>
        ) : (
          <p className="muted small ov-nojob">{online ? t("ov.machine.noJob") : snap.lastMessageAt && hasSlots ? t("ov.machine.stale") : t(connLabel[snap.status])}</p>
        )}
      </div>

      <div className="ov-ams">
        {!hasSlots ? <p className="muted small ov-nojob">{t("ov.machine.noSlots")}</p> : null}
        {s.ams.length > 0 || s.externalSpool ? (
          <div className="ov-units">
            {s.ams.map((u) => (
              <div key={u.id} className="ov-unit">
                <div className="ov-unit-head">
                  <span className="eyebrow">{t("printers.ams.unit", { n: unitLetter(u.id) })}</span>
                  <span className="muted small num">{u.humidity !== null ? `${fmtNumber(u.humidity, { maximumFractionDigits: 0 })}%` : "–"} · {u.temp !== null ? `${fmtNumber(u.temp)} °C` : "–"}</span>
                </div>
                <div className="ov-slots">
                  {u.trays.map((tr) => (
                    <SlotCell key={tr.id} tray={tr} label={`${unitLetter(u.id)}${tr.id + 1}`} slot={find(u.id, tr.id)}
                      active={online && s.trayNowKind === "ams" && s.trayNowAms === u.id && s.trayNowSlot === tr.id} />
                  ))}
                </div>
              </div>
            ))}
            {s.externalSpool ? (
              <div className="ov-unit is-ext">
                <div className="ov-unit-head"><span className="eyebrow">{t("printers.ams.external")}</span></div>
                <div className="ov-slots"><SlotCell tray={s.externalSpool} label="Ext" slot={find(null, 0)} active={online && s.trayNowKind === "external"} /></div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MachineTile({ printers, loaded }: { printers: PrinterEntry[]; loaded: boolean }) {
  if (loaded && printers.length === 0) {
    return (
      <section className="panel ov-panel ov-none">
        <Icon name="printer" />
        <strong>{t("ov.machine.noneTitle")}</strong>
        <span className="muted small">{t("ov.machine.noneBody")}</span>
        <a className="btn ghost" href="#/printers"><Icon name="plus" />{t("ov.machine.add")}</a>
      </section>
    );
  }
  return (
    <section className="panel ov-panel ov-machine" aria-label={t("ov.tile.machine")}>
      {!loaded ? <p className="muted small ov-empty">{t("app.loading")}</p> : printers.map((p) => <PrinterBlock key={p.id} printer={p} />)}
    </section>
  );
}

// ---------------------------------------------------------------- key figures

export function ReadoutsTile({ summary, costs }: { summary: InventorySummary | null; costs: Costs | null }) {
  const cell = (label: string, value: string, unit?: string, warn = false) => (
    <div className={`ov-readout${warn ? " is-warn" : ""}`}>
      <div className="ov-readout-v num">{value}{unit ? <small>{unit}</small> : null}</div>
      <div className="ov-readout-l">{label}</div>
    </div>
  );
  const dash = "–";
  return (
    <section className="panel ov-panel ov-readouts" aria-label={t("ov.tile.readouts")}>
      {cell(t("ov.read.spools"), summary ? fmtNumber(summary.activeSpools, { maximumFractionDigits: 0 }) : dash)}
      {cell(t("ov.read.stock"), summary ? fmtNumber(summary.totalRemainingKg, { maximumFractionDigits: 1 }) : dash, "kg")}
      {cell(t("ov.read.low"), summary ? fmtNumber(summary.lowStock, { maximumFractionDigits: 0 }) : dash, undefined, !!summary && summary.lowStock > 0)}
      {cell(t("ov.read.sealed"), summary ? fmtNumber(summary.counts.sealed, { maximumFractionDigits: 0 }) : dash)}
      {cell(t("ov.read.used"), costs ? fmtNumber(costs.usedGrams, { maximumFractionDigits: 0 }) : dash, "g")}
    </section>
  );
}

// ---------------------------------------------------------------- lists

function SpoolRow({ spool, size = 36, trailing }: { spool: Spool; size?: number; trailing: ReactNode }) {
  const f = spool.filament;
  return (
    <a className="ov-row" href={spoolHash(spool.code)}>
      <span className="ov-row-art"><SpoolArt colors={f.colors} finish={artFinish(f.finish, f.material)} fill={spool.percent / 100} size={size} label="" /></span>
      <span className="ov-row-main">
        <span className="ov-row-t">{f.colorName}</span>
        <span className="ov-row-s muted small">{[f.manufacturer.name, f.line || f.material, spool.location?.name].filter(Boolean).join(" · ")}</span>
      </span>
      {trailing}
    </a>
  );
}

export function LowTile({ spools, grams }: { spools: Spool[]; grams: number }) {
  const rows = lowRows(spools, grams);
  return (
    <Panel title={t("ov.tile.low")}>
      {rows.length === 0 ? <Empty>{t("ov.low.empty")}</Empty> : (
        <ul className="ov-list">
          {rows.slice(0, MAX_ROWS).map(({ spool, replacement }) => (
            <li key={spool.id}>
              <SpoolRow spool={spool} trailing={(
                <span className="ov-row-end">
                  <span className="num ov-warn">{fmtGrams(spool.remaining)}</span>
                  <span className={`chip ${replacement ? "ok" : "warn"}`}>{replacement ? t("ov.low.replacement") : t("ov.low.noReplacement")}</span>
                </span>
              )} />
            </li>
          ))}
        </ul>
      )}
      <More n={rows.length - MAX_ROWS} hash="#/inventory" />
    </Panel>
  );
}

export function SealedTile({ spools }: { spools: Spool[] }) {
  const rows = sealedSpools(spools);
  return (
    <Panel title={t("ov.tile.sealed")}>
      {rows.length === 0 ? <Empty>{t("ov.sealed.empty")}</Empty> : (
        <ul className="ov-list">
          {rows.slice(0, MAX_ROWS).map((s) => <li key={s.id}><SpoolRow spool={s} size={32} trailing={<span className="code">{s.code}</span>} /></li>)}
        </ul>
      )}
      <More n={rows.length - MAX_ROWS} hash="#/inventory" />
    </Panel>
  );
}

export function RecentTile({ prints }: { prints: RecentPrint[] | null }) {
  return (
    <Panel title={t("ov.tile.recent")}>
      {prints === null ? <Empty>{t("app.loading")}</Empty> : prints.length === 0 ? <Empty>{t("ov.recent.empty")}</Empty> : (
        <ul className="ov-list">
          {prints.slice(0, MAX_ROWS).map((p) => (
            <li key={p.id}>
              <a className="ov-row" href={`#/prints/${encodeURIComponent(p.id)}`}>
                <span className="ov-stack" aria-hidden="true">
                  {p.swatches.length === 0 ? <i className="ov-dot is-empty" /> : p.swatches.slice(0, 3).map((cols, i) => <i key={i} className="ov-dot" style={{ background: cols.length > 1 ? `linear-gradient(135deg, ${cols.map((c) => hexColor(c) ?? "#8a8f98").join(", ")})` : (hexColor(cols[0]) ?? "#8a8f98") }} />)}
                </span>
                <span className="ov-row-main">
                  <span className="ov-row-t">{p.title}</span>
                  <span className="ov-row-s muted small">{fmtAge(p.startedAt)}{p.state === "finished" ? "" : <> · <span className={p.state === "failed" || p.state === "cancelled" ? "ov-warn" : undefined}>{t(`prints.state.${p.state}` as Key)}</span></>}</span>
                </span>
                <span className="ov-row-end">
                  <span className="num">{p.grams === null ? "–" : fmtGrams(p.grams)}</span>
                  <span className="num muted small" title={p.costCents === null ? t("ov.recent.noCost") : undefined}>{p.costCents === null ? "—" : fmtMoney(p.costCents)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function MaterialTile({ spools }: { spools: Spool[] }) {
  const rows = materialTotals(spools);
  const max = Math.max(1, ...rows.map((r) => r.grams));
  return (
    <Panel title={t("ov.tile.material")}>
      {rows.length === 0 ? <Empty>{t("ov.material.empty")}</Empty> : (
        <ul className="ov-bars">
          {rows.map((r) => (
            <li key={r.material}>
              <span className="ov-bar-l">{r.material}</span>
              <span className="ov-bar-track" aria-hidden="true"><span className="ov-bar-fill" style={{ width: `${(r.grams / max) * 100}%` }} /></span>
              <span className="num ov-bar-v">{fmtKg(r.grams)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function InboxTile({ imports }: { imports: ImportSummary[] | null }) {
  return (
    <Panel title={t("ov.tile.inbox")}>
      {imports === null ? <Empty>{t("app.loading")}</Empty> : imports.length === 0 ? <Empty>{t("ov.inbox.empty")}</Empty> : (
        <ul className="ov-list">
          {imports.slice(0, MAX_ROWS).map((i) => (
            <li key={i.id}>
              <a className="ov-row" href={`#/import/${encodeURIComponent(i.id)}`}>
                <span className="ov-row-main">
                  <span className="ov-row-t">{i.label || i.kind}</span>
                  <span className="ov-row-s muted small">{t(i.counts.draft === 1 ? "ov.inbox.lines.one" : "ov.inbox.lines", { n: i.counts.draft, age: fmtAge(i.createdAt) })}</span>
                </span>
                <span className="btn ghost small-btn" aria-hidden="true">{t("ov.inbox.view")}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {imports ? <More n={imports.length - MAX_ROWS} hash="#/import" /> : null}
    </Panel>
  );
}

export function CostsTile({ costs }: { costs: Costs | null }) {
  const money = (c: number | null) => (c === null ? "–" : fmtMoney(c));
  return (
    <Panel title={t("ov.tile.costs")}>
      {costs === null ? <Empty>{t("app.loading")}</Empty> : (
        <>
          <dl className="ov-costs">
            <div><dt>{t("ov.costs.spent")}</dt><dd className="num">{money(costs.spentCents)}</dd></div>
            <div><dt>{t("ov.costs.value")}</dt><dd className="num">{money(costs.valueCents)}</dd></div>
            <div>
              <dt>{t("ov.costs.avg")}<span className="muted small">{costs.avgPrintCents === null ? t("ov.costs.avgNone") : t(costs.costedPrints === 1 ? "ov.costs.avgSub.one" : "ov.costs.avgSub", { n: costs.costedPrints })}</span></dt>
              <dd className="num">{money(costs.avgPrintCents)}</dd>
            </div>
          </dl>
          {costs.spoolsWithoutPrice > 0 ? (
            <p className="ov-note small"><a href="#/inventory">{t(costs.spoolsWithoutPrice === 1 ? "ov.costs.noPrice.one" : "ov.costs.noPrice", { n: costs.spoolsWithoutPrice })}</a></p>
          ) : null}
        </>
      )}
    </Panel>
  );
}
