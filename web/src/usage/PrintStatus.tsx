import { fmtAge, fmtNumber, hexColor } from "../format";
import { t, type Key } from "../i18n";
import { fmtGrams } from "../inventory/helpers";
import type { RecentPrint } from "../overview/types";
import type { ConnStatus, Snapshot } from "../types";
import { fmtMinutes, isPrintActive } from "./printerHelpers";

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
          <h3 className="ps-title" title={title}>{title}</h3>
          <p className="ps-sub small muted">
            {s.totalLayers ? t("printers.status.layerOf", { n: fmtNumber(s.layer ?? 0, { maximumFractionDigits: 0 }), total: fmtNumber(s.totalLayers, { maximumFractionDigits: 0 }) }) : t("ov.machine.printing")}
            {trayText ? ` · ${trayText}` : ""}
          </p>
          <div className="ps-figs">
            <div><div className="ps-fig num">{pct === null ? "–" : <>{fmtNumber(pct, { maximumFractionDigits: 0 })}<small>%</small></>}</div><div className="muted small">{t("ov.machine.progress")}</div></div>
            <div><div className="ps-fig num">{remaining ?? "–"}</div><div className="muted small">{t("printers.print.remaining")}</div></div>
            <div><div className="ps-fig num">{s.layer === null ? "–" : fmtNumber(s.layer, { maximumFractionDigits: 0 })}{s.totalLayers ? <small>/{fmtNumber(s.totalLayers, { maximumFractionDigits: 0 })}</small> : null}</div><div className="muted small">{t("ov.machine.layer")}</div></div>
          </div>
          <div className="ps-layers" role="progressbar" aria-label={t("ov.machine.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}><span style={{ width: `${pct ?? 0}%` }} /></div>
        </>
      ) : last || fallbackName ? (
        <>
          <span className="eyebrow ps-kicker">{t("printers.status.lastPrint")}</span>
          <h3 className="ps-title" title={last?.title ?? fallbackName ?? undefined}>{last?.title ?? fallbackName}</h3>
          <p className="ps-sub small muted">
            {last ? fmtAge(last.endedAt ?? last.startedAt) : snap.lastMessageAt ? fmtAge(snap.lastMessageAt) : ""}
            {last && last.grams !== null ? ` · ${fmtGrams(last.grams)}` : ""}
            {!last && s.totalLayers ? ` · ${t("printers.status.layers", { total: fmtNumber(s.totalLayers, { maximumFractionDigits: 0 }) })}` : ""}
          </p>
          <div className="ps-foot">
            {last && last.swatches.length > 0 ? (
              <span className="ps-stack" aria-hidden="true">{last.swatches.slice(0, 4).map((cols, i) => <i key={i} className="ov-dot" style={{ background: stackBg(cols) }} />)}</span>
            ) : null}
            {last && last.state !== "finished" ? <span className="chip warn">{t(`prints.state.${last.state}` as Key)}</span> : null}
            {!last && doneState ? <span className={`chip ${doneState === "failed" ? "warn" : "ok"}`}>{t(`prints.state.${doneState}` as Key)}</span> : null}
            {!online && snap.lastMessageAt ? <span className="small muted">{t("ov.machine.stale")}</span> : null}
          </div>
        </>
      ) : (
        <p className="ps-sub small muted">{online ? t("printers.status.noPrint") : snap.lastMessageAt ? t("ov.machine.stale") : t(connLabel[snap.status])}</p>
      )}
      {failed ? <p className="small"><span className="chip warn">{t("printers.print.fail")}: {s.failReason}</span></p> : null}
    </div>
  );
}
