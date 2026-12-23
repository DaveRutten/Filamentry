import { SpoolArt } from "../components/SpoolArt";
import { Icon } from "../components/Icon";
import { Meter } from "../components/Swatch";
import { fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { artFinish, fmtGrams, placeOf } from "./helpers";
import type { Spool, SpoolStatus } from "./types";

export const STATUS_KEY: Record<SpoolStatus, Key> = {
  sealed: "inv.status.sealed",
  open: "inv.status.open",
  empty: "inv.status.empty",
  archived: "inv.status.archived",
};

export function StatusChip({ status }: { status: SpoolStatus }) {
  return <span className={`chip${status === "empty" ? " warn" : status === "sealed" ? " ok" : ""}`}>{t(STATUS_KEY[status])}</span>;
}

export function spoolLabel(s: Spool): string {
  return t("inv.art.label", { brand: s.filament.manufacturer.name, color: s.filament.colorName, percent: s.percent });
}

export function PlaceLine({ spool }: { spool: Spool }) {
  const p = placeOf(spool);
  if (p.kind === "none") return <span className="muted">{t("inv.noLocation")}</span>;
  return (
    <span className={p.kind === "printer" ? "place is-printer" : "place"}>
      <Icon name={p.kind === "printer" ? "printer" : "pin"} />
      <span className="place-text">{p.kind === "printer" ? t("inv.inPrinter", { where: p.text }) : p.text}</span>
    </span>
  );
}

export function SpoolCard({ spool, onOpen }: { spool: Spool; onOpen: () => void }) {
  const f = spool.filament;
  const low = spool.status !== "empty" && spool.percent < 15;
  return (
    <button type="button" className={`card is-lift spool-card${spool.status === "empty" || spool.status === "archived" ? " is-dim" : ""}`} onClick={onOpen}>
      <span className="spool-card-top">
        <span className="code">{spool.code}</span>
        <StatusChip status={spool.status} />
      </span>
      <SpoolArt colors={f.colors} finish={artFinish(f.finish, f.material)} fill={spool.percent / 100} brand={f.manufacturer.name} size={112} label={spoolLabel(spool)} />
      <span className="spool-name">{f.colorName}</span>
      <span className="spool-sub muted small">{[f.manufacturer.name, f.line || f.material].join(" · ")}</span>
      <span className="spool-foot">
        <span className={`num${low ? " warn-text" : ""}`}>{fmtGrams(spool.remaining)}</span>
        <span className="muted small num">{fmtNumber(spool.percent, { maximumFractionDigits: 0 })} %</span>
      </span>
      <Meter value={spool.percent} warnBelow={15} label={t("inv.remaining")} />
      {spool.needsWeighing ? <span className="chip warn">{t("inv.needsWeighing")}</span> : null}
      <span className="small spool-place"><PlaceLine spool={spool} /></span>
    </button>
  );
}
