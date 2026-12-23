import { useState, type ReactNode } from "react";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { fmtNumber } from "../format";
import { t } from "../i18n";
import { usePrefs } from "../prefs";
import type { AmsUnit, Summary } from "../types";
import { amsFamilies } from "./firmware";
import { isActiveSlot } from "./printerHelpers";
import { SlotCard } from "./SlotCard";
import { SlotPicker } from "./SlotPicker";
import type { SlotView } from "./types";
import { useSlots } from "./useSlots";

/** AMS units are A..D, the same letters as "AMS A3" elsewhere in the app; other ids (AMS HT) keep their number. */
export const unitLetter = (id: number) => (id >= 0 && id <= 3 ? String.fromCharCode(65 + id) : `#${id}`);

interface Props {
  printerId: string;
  s: Summary;
  stamp: string;
  /** Only an online printer has an active tray. */
  online?: boolean;
  /** Overview: no Change / Take out / "Which spool is this?", the cards link to the spool instead. */
  readOnly?: boolean;
}

/** AMS units as rows of slot cards, with the spool in each slot and (on the printer page) a way to say which spool an unknown tray is. */
export function AmsPanel({ printerId, s, stamp, online = true, readOnly = false }: Props) {
  const toast = useToast();
  const { prefs } = usePrefs();
  const { slots, reload } = useSlots(printerId, stamp);
  const [picking, setPicking] = useState<SlotView | null>(null);
  if (s.ams.length === 0 && !s.externalSpool) return <p className="small muted">{t("printers.ams.none")}</p>;

  const families = amsFamilies(s.firmware);
  const find = (amsId: number | null, slotId: number) => slots?.find((x) => x.amsId === amsId && x.slotId === slotId);
  const takeOut = async (slot: SlotView) => {
    try {
      await api.post(`/api/printers/${printerId}/slots/unassign`, { amsId: slot.amsId, slotId: slot.slotId });
      await reload();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const unknown = (slots ?? []).filter((x) => !x.empty && !x.spool).length;
  const actions = readOnly ? {} : { onPick: setPicking, onTakeOut: (x: SlotView) => void takeOut(x) };

  return (
    <div className={`ams${readOnly ? " is-compact" : ""}`}>
      {!readOnly && unknown > 0 ? <div className="notice"><Icon name="info" /><span>{unknown === 1 ? t("slots.unknownOne") : t("slots.unknownCount", { n: unknown })}</span></div> : null}
      <div className="ams-units">
        {s.ams.map((u) => (
          <div key={u.id} className="ams-unit">
            <div className="ams-head">
              <h3 className="ams-name">{t("printers.ams.unit", { n: unitLetter(u.id) })}{families.get(u.id) ? <span className="muted"> · {families.get(u.id)}</span> : null}</h3>
              <span className="ams-env small muted mono">
                <AmsClimate unit={u} />
              </span>
            </div>
            <div className="ams-slots">
              {u.trays.map((tr) => (
                <SlotCard key={tr.id} tray={tr} label={`${unitLetter(u.id)}${tr.id + 1}`} slot={find(u.id, tr.id)} lowGrams={prefs.lowStockGrams}
                  active={isActiveSlot(s, u.id, tr.id, online)} {...actions} />
              ))}
            </div>
          </div>
        ))}
        {s.externalSpool ? (
          <div className="ams-unit is-ext">
            <div className="ams-head"><h3 className="ams-name">{t("printers.ams.external")}</h3></div>
            <div className="ams-slots">
              <SlotCard tray={s.externalSpool} label={t("printers.ams.extShort")} slot={find(null, 0)} lowGrams={prefs.lowStockGrams} active={isActiveSlot(s, null, 0, online)} {...actions} />
            </div>
          </div>
        ) : null}
      </div>
      {picking ? <SlotPicker slot={picking} onClose={() => setPicking(null)} onDone={reload} /> : null}
    </div>
  );
}

/** Humidity and temperature of an AMS unit: the percentage when the unit sends it, otherwise Bambu's level (1 to 5). */
export function AmsClimate({ unit }: { unit: AmsUnit }) {
  const pct = unit.humidityPct ?? null;
  const parts: ReactNode[] = [];
  if (pct !== null) parts.push(<span key="h" title={t("printers.ams.humidity")}><span className="num">{fmtNumber(pct, { maximumFractionDigits: 0 })}</span><span className="unit">{t("printers.ams.rh")}</span></span>);
  else if (unit.humidity !== null) parts.push(<span key="h">{t("printers.ams.humidityLevel", { n: fmtNumber(unit.humidity, { maximumFractionDigits: 0 }) })}</span>);
  if (unit.temp !== null) parts.push(<span key="t" className="num">{fmtNumber(unit.temp)} °C</span>);
  return <>{parts.flatMap((p, i) => (i ? [" · ", p] : [p]))}</>;
}
