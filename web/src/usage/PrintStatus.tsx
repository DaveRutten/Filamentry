import { fmtAge, fmtNumber, hexColor } from "../format";
import { t, type Key } from "../i18n";
import { fmtGrams } from "../inventory/helpers";
import type { RecentPrint } from "../overview/types";
import type { ConnStatus, Snapshot } from "../types";
import { basicColour, fmtMinutes, isPrintActive } from "./printerHelpers";

const connLabel: Record<ConnStatus, Key> = { connected: "status.connected", connecting: "status.connecting", disconnected: "status.disconnected", error: "status.error" };

interface Props {
  name: string;
  model: string | null;
  snap: Snapshot;
  /** The printer's last finished print from the history, when there is one. */
  last: RecentPrint | null;
  /** "tile": the Overview (printer name on top); "page": the printer page (model on top, active tray). */
  variant: "tile" | "page";
  trayText?: string;
}

const stackBg = (cols: string[]) => (cols.length > 1 ? `linear-gradient(135deg, ${cols.map((c) => hexColor(c) ?? "#8a8f98").join(", ")})` : (hexColor(cols[0]) ?? "#8a8f98"));

/** The print as a hero while printing; when idle, the last print (title, when, grams, colours). */
export function PrintStatus({ name, model, snap, last, variant, trayText }: Props) {
  const s = snap.summary;
  const online = snap.status === "connected";
  const printing = online && isPrintActive(s.gcodeState);
  const paused = printing && s.gcodeState === "PAUSE";
  const pct = s.percent === null ? null : Math.max(0, Math.min(100, s.percent));
  const state = !online ? t(connLabel[snap.status]) : paused ? t("ov.machine.paused") : printing ? t("ov.machine.printing") : t("ov.machine.idle");
  const chip = !online ? (snap.status === "error" ? "chip warn" : "chip") : printing ? "chip live" : "chip ok";
  const title = s.subtaskName ?? s.gcodeFile ?? "–";
  const remaining = fmtMinutes(s.remainingTime);
  const failed = !!s.failReason && s.failReason !== "0";

  // Idle: the history knows grams and colours; the printer's own last report is the fallback.
  const fallbackName = s.subtaskName ?? s.gcodeFile;
  const doneState = s.gcodeState === "FAILED" ? "failed" : s.gcodeState === "FINISH" ? "finished" : null;

  return (
    <div className={`ps ps-${variant}`}>
      <div className="ps-head">
        <span className={chip}>{printing ? <span className="dot" /> : null}{state}</span>
        <span className="ps-name" title={variant === "tile" ? name : (model ?? name)}>{variant === "tile" ? name : (model ?? name)}</span>
      </div>

      {printing ? (
        <>
          <div className="ps-hero">
            <ModelThumb />
            <div className="ps-hero-text">
          <h3 className="ps-title" title={title}>{title}</h3>
          <p className="ps-sub small muted">
            {s.totalLayers ? t("printers.status.layerOf", { n: fmtNumber(s.layer ?? 0, { maximumFractionDigits: 0 }), total: fmtNumber(s.totalLayers, { maximumFractionDigits: 0 }) }) : t("ov.machine.printing")}
            {trayText ? ` · ${trayText}` : ""}
          </p>
            </div>
          </div>
          <div className="ps-figs">
            <div><div className="ps-fig num">{pct === null ? "–" : <>{fmtNumber(pct, { maximumFractionDigits: 0 })}<small>%</small></>}</div><div className="muted small">{t("ov.machine.progress")}</div></div>
            <div><div className="ps-fig num">{remaining ?? "–"}</div><div className="muted small">{t("printers.print.remaining")}</div></div>
            <div><div className="ps-fig num">{s.layer === null ? "–" : fmtNumber(s.layer, { maximumFractionDigits: 0 })}{s.totalLayers ? <small>/{fmtNumber(s.totalLayers, { maximumFractionDigits: 0 })}</small> : null}</div><div className="muted small">{t("ov.machine.layer")}</div></div>
          </div>
          <div className="ps-layers" role="progressbar" aria-label={t("ov.machine.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}><span style={{ width: `${pct ?? 0}%` }} /></div>
        </>
      ) : last || fallbackName ? (
        <LastPrint snap={snap} last={last} fallbackName={fallbackName} doneState={doneState} online={online} />
      ) : (
        <p className="ps-sub small muted">{online ? t("printers.status.noPrint") : snap.lastMessageAt ? t("ov.machine.stale") : t(connLabel[snap.status])}</p>
      )}
      {failed ? <p className="small"><span className="chip warn">{t("printers.print.fail")}: {s.failReason}</span></p> : null}
    </div>
  );
}

/** A neutral drawing of a printed part, in place of the slicer's plate picture Filamentry does not have. */
function ModelThumb() {
  return (
    <span className="ps-thumb" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="44" height="44">
        <path d="M32 10 54 22v22L32 56 10 44V22z" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M10 22 32 34l22-12M32 34v22" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M32 34 54 22v22L32 56z" fill="color-mix(in srgb, var(--ink) 8%, transparent)" />
        <path d="M18 30v10M24 33v10M40 36v10M46 33v10" stroke="color-mix(in srgb, var(--ink) 18%, transparent)" strokeWidth="1.2" />
      </svg>
    </span>
  );
}

function LastPrint({ snap, last, fallbackName, doneState, online }: { snap: Snapshot; last: RecentPrint | null; fallbackName: string | null; doneState: "failed" | "finished" | null; online: boolean }) {
  const s = snap.summary;
  const title = last?.title ?? fallbackName ?? "–";
  const state = last ? last.state : doneState;
  const stateText = state && state !== "unknown" && state !== "running" ? t(`prints.state.${state}` as Key) : null;
  const when = last ? fmtAge(last.endedAt ?? last.startedAt) : snap.lastMessageAt ? fmtAge(snap.lastMessageAt) : "";
  // The printer's own report belongs to this print when the titles match.
  const sameJob = !!fallbackName && (!last || last.title === fallbackName);
  const layers = sameJob && s.totalLayers ? { n: s.layer ?? s.totalLayers, total: s.totalLayers } : null;
  const pct = state === "finished" ? 100 : sameJob && s.percent !== null ? Math.max(0, Math.min(100, s.percent)) : null;
  const minutes = last && last.endedAt ? (last.endedAt - last.startedAt) / 60000 : null;
  const slots = last?.slots ?? [];
  return (
    <>
      <div className="ps-hero">
        <ModelThumb />
        <div className="ps-hero-text">
          <span className="eyebrow ps-kicker">{t("printers.status.lastPrint")}</span>
          <h3 className="ps-title" title={title}>{title}</h3>
          <p className="ps-sub small muted">{[stateText, when].filter(Boolean).join(" · ")}{!online && snap.lastMessageAt ? ` · ${t("ov.machine.stale")}` : ""}</p>
        </div>
      </div>
      <div className="ps-figs">
        <div><div className="ps-fig num">{last && last.grams !== null ? <>{fmtNumber(last.grams, { maximumFractionDigits: 1 })}<small>g</small></> : "–"}</div><div className="muted small">{t("printers.status.used")}</div></div>
        <div><div className="ps-fig num">{fmtMinutes(minutes) ?? "–"}</div><div className="muted small">{t("printers.status.duration")}</div></div>
        <div><div className="ps-fig num">{layers ? <>{fmtNumber(layers.n, { maximumFractionDigits: 0 })}<small>/{fmtNumber(layers.total, { maximumFractionDigits: 0 })}</small></> : "–"}</div><div className="muted small">{t("printers.status.layersDone")}</div></div>
      </div>
      {pct !== null ? <div className={`ps-layers${state === "failed" || state === "cancelled" ? " is-stopped" : ""}`} aria-hidden="true"><span style={{ width: `${pct}%` }} /></div> : null}
      {last ? (
        <div className="ps-usage">
          <span className="eyebrow">{t("printers.status.usage")}</span>
          {slots.length === 0 ? <p className="small muted">{t("printers.status.noUsage")}</p> : (
            <ul>
              {slots.map((u, i) => (
                <li key={i}>
                  <i className="ov-dot" style={{ background: stackBg(u.colors.length ? u.colors : ["#8a8f98"]) }} />
                  <span className="ps-u-name">{u.spoolCode ? u.name : [basicColour(u.colors[0] ?? null) ? t(`colour.${basicColour(u.colors[0] ?? null)}` as Key) : null, u.name].filter(Boolean).join(" · ")}</span>
                  {u.spoolCode ? <span className="code">{u.spoolCode}</span> : null}
                  <span className="ps-u-g num">{u.grams === null ? "–" : <>{fmtNumber(u.grams, { maximumFractionDigits: 1 })}<small> g</small></>}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </>
  );
}
