import type { ReactNode } from "react";
import { SpoolArt } from "../components/SpoolArt";
import { Meter } from "../components/Swatch";
import { fmtNumber, hexColor } from "../format";
import { t } from "../i18n";
import { artFinish, fmtGrams } from "../inventory/helpers";
import { isLowSpool } from "../overview/helpers";
import { spoolHash } from "../labels/link";
import type { AmsTray } from "../types";
import { basicColour, trayGrams } from "./printerHelpers";
import type { Key } from "../i18n";
import type { SlotView } from "./types";

export interface SlotCardProps {
  tray: AmsTray;
  /** A1..D4, or Ext. */
  label: string;
  active: boolean;
  slot: SlotView | undefined;
  lowGrams: number;
  /** Set on the printer page: Change / Take out / "Which spool is this?". Without them the card is a read-only link (Overview). */
  onPick?: (s: SlotView) => void;
  onTakeOut?: (s: SlotView) => void;
}

/** A grams figure as the big mono number with the small unit: "840 g". */
function Grams({ g }: { g: number | null }) {
  if (g === null) return <span className="sc-g num muted">–</span>;
  const text = fmtGrams(g);
  const m = /^(.*?)\s*(g)$/.exec(text);
  return <span className="sc-g num">{m ? m[1] : text}{m ? <small> {m[2]}</small> : null}</span>;
}

/** One AMS slot (or the external holder): the spool drawn, what it is, how much is left. Shared by the printer page and the Overview. */
export function SlotCard({ tray, label, active, slot, lowGrams, onPick, onTakeOut }: SlotCardProps) {
  const spool = slot?.spool ?? null;
  // An empty external holder still reports a colour but no material: treat it as empty, like the server does.
  const empty = slot ? slot.empty : tray.empty || !tray.trayType;
  const unknown = !empty && !spool;
  const low = !!spool && isLowSpool(spool.remaining, spool.netWeight, lowGrams);
  const readOnly = !onPick;
  const cls = `sc${active ? " is-active" : ""}${empty ? " is-empty" : ""}${unknown ? " is-unknown" : ""}${readOnly && !empty ? " is-link" : ""}`;

  const trayHex = (tray.cols.length > 0 ? tray.cols : [tray.color]).map(hexColor).filter((x): x is string => x !== null);
  const remain = tray.remain !== null && tray.remain >= 0 ? Math.min(100, tray.remain) : null;

  const head = (
    <span className="sc-top">
      <span className="sc-key eyebrow">{label}</span>
      <span className="sc-badges">
        {active ? <span className="chip live"><span className="dot" />{t("printers.slot.active")}</span> : null}
        {low ? <span className="chip warn">{t("printers.slot.low")}</span> : null}
        {unknown ? <span className="chip new">{t("ov.machine.unknownSpool")}</span> : null}
      </span>
    </span>
  );

  let body: ReactNode;
  let link: { href: string; title: string } | null = null;
  if (empty) {
    body = (
      <>
        <span className="sc-art"><span className="sc-ring" aria-hidden="true" /></span>
        <span className="sc-name muted">{t("printers.ams.empty")}</span>
        <span className="sc-line small muted">&nbsp;</span>
        <span className="sc-g num" aria-hidden="true">&nbsp;</span>
        <span className="meter-ph" aria-hidden="true" />
      </>
    );
  } else if (spool) {
    link = { href: spoolHash(spool.code), title: `${spool.code} · ${spool.colorName}` };
    body = (
      <>
        <span className="sc-art"><SpoolArt colors={spool.colors} finish={artFinish(spool.finish, spool.material)} fill={spool.percent / 100} brand={spool.manufacturer} size={96} label="" /></span>
        <span className="sc-name" title={spool.colorName}>{spool.colorName}</span>
        <span className="sc-line small muted">{[spool.manufacturer, spool.line || spool.material].filter(Boolean).join(" · ")}</span>
        <Grams g={spool.remaining} />
        <Meter value={spool.percent} warnBelow={15} label={t("inv.remaining")} />
        <span className="sc-foot"><span className="code">{spool.code}</span></span>
      </>
    );
  } else {
    link = { href: "#/printers", title: t("ov.machine.unknownSpool") };
    const colour = basicColour(trayHex[0] ?? null);
    const name = tray.subBrands ?? (colour ? t(`colour.${colour}` as Key) : tray.trayType ?? "–");
    body = (
      <>
        <span className="sc-art"><SpoolArt colors={trayHex} fill={remain === null ? 1 : remain / 100} size={96} label="" /></span>
        <span className="sc-name" title={name}>{name}</span>
        <span className="sc-line small muted">{[tray.trayType, tray.rfid ? t("printers.ams.rfidYes") : t("printers.ams.rfidNo")].filter(Boolean).join(" · ")}</span>
        {trayGrams(tray.weight, tray.remain) !== null
          ? <Grams g={trayGrams(tray.weight, tray.remain)} />
          : remain !== null
            ? <span className="sc-g num">{fmtNumber(remain, { maximumFractionDigits: 0 })}<small> %</small></span>
            : <span className="sc-g sc-g-none small muted">{t("printers.slot.weightUnknown")}</span>}
        {remain !== null ? <Meter value={remain} label={t("inv.remaining")} /> : <span className="meter-ph" aria-hidden="true" />}
        <span className="sc-foot" aria-hidden="true" />
      </>
    );
  }

  if (readOnly) {
    return link && !empty
      ? <a className={cls} href={link.href} title={link.title}>{head}{body}</a>
      : <div className={cls}>{head}{body}</div>;
  }

  const hint = unknown && slot?.exactMatchSpoolId ? slot.suggestions.find((x) => x.spool.id === slot.exactMatchSpoolId)?.spool.code : null;
  return (
    <div className={cls}>
      {head}
      {body}
      {slot && !empty ? (
        <span className="sc-actions">
          {unknown && hint ? <span className="small muted sc-need">{t("slots.looksLike", { code: hint })}</span> : null}
          {spool ? (
            <>
              {spool.needsWeighing ? <span className="chip warn">{t("inv.needsWeighingShort")}</span> : null}
              <span className="sc-btns">
                <button type="button" className="btn ghost" onClick={() => onPick?.(slot)}><span className="sc-btn-t">{t("slots.change")}</span></button>
                <button type="button" className="btn quiet" onClick={() => onTakeOut?.(slot)}><span className="sc-btn-t">{t("slots.takeOut")}</span></button>
              </span>
            </>
          ) : <button type="button" className="btn" title={t("slots.which")} onClick={() => onPick?.(slot)}><span className="sc-btn-t">{t("slots.which")}</span></button>}
        </span>
      ) : null}
    </div>
  );
}
