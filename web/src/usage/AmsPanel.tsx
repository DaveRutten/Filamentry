import { useState } from "react";
import { api } from "../api";
import { SpoolArt } from "../components/SpoolArt";
import { Icon } from "../components/Icon";
import { Meter, Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtNumber } from "../format";
import { t } from "../i18n";
import { artFinish, fmtGrams } from "../inventory/helpers";
import type { AmsTray, Summary } from "../types";
import { SlotPicker } from "./SlotPicker";
import type { SlotView } from "./types";
import { useSlots } from "./useSlots";

interface TileProps {
  tray: AmsTray;
  label: string;
  active: boolean;
  slot: SlotView | undefined;
  onPick: (s: SlotView) => void;
  onTakeOut: (s: SlotView) => void;
}

/** AMS units are A..D, the same letters as "AMS A3" elsewhere in the app; other ids (AMS HT) keep their number. */
export const unitLetter = (id: number) => (id >= 0 && id <= 3 ? String.fromCharCode(65 + id) : `#${id}`);

function SlotTile({ tray, label, active, slot, onPick, onTakeOut }: TileProps) {
  const spool = slot?.spool ?? null;
  // An empty external holder still reports a colour but no material: treat it as empty, like the server does.
  const empty = slot ? slot.empty : tray.empty || !tray.trayType;
  const unknown = !empty && !spool;
  const cls = `slot-tile${active ? " is-active" : ""}${empty ? " is-empty" : ""}${unknown && slot ? " is-unknown" : ""}`;
  return (
    <div className={cls}>
      <div className="slot-top">
        <span className="eyebrow">{label}</span>
        {active ? <span className="chip live"><span className="dot" />{t("printers.print.activeTray")}</span> : null}
      </div>
      {empty ? <span className="muted small">{t("printers.ams.empty")}</span> : spool ? (
        <>
          <div className="slot-main">
            <SpoolArt colors={spool.colors} finish={artFinish(spool.finish, spool.material)} fill={spool.percent / 100} size={44} label="" />
            <span className="slot-text">
              <span className="slot-name"><span className="code">{spool.code}</span> {spool.colorName}</span>
              <span className="slot-sub muted small">{[spool.manufacturer, spool.line || spool.material].join(" · ")}</span>
            </span>
          </div>
          <div className="slot-meter">
            <Meter value={spool.percent} warnBelow={15} label={t("inv.remaining")} />
            <span className="num small">{fmtGrams(spool.remaining)}</span>
          </div>
          {spool.needsWeighing ? <span className="chip warn">{t("inv.needsWeighingShort")}</span> : null}
          {slot ? (
            <div className="slot-actions">
              <button type="button" className="btn ghost" onClick={() => onPick(slot)}>{t("slots.change")}</button>
              <button type="button" className="btn quiet" onClick={() => onTakeOut(slot)}>{t("slots.takeOut")}</button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="slot-main">
            <Swatch color={tray.color} cols={tray.cols} />
            <span className="slot-text">
              <span className="slot-name">{tray.subBrands ?? tray.trayType ?? "–"}{tray.subBrands && tray.trayType ? <small className="muted mono"> {tray.trayType}</small> : null}</span>
              <span className="muted small num">
                {tray.remain === null || tray.remain < 0 ? t("printers.ams.unknown") : `${fmtNumber(tray.remain, { maximumFractionDigits: 0 })} %`}
                {" · "}{tray.rfid ? t("printers.ams.rfidYes") : t("printers.ams.rfidNo")}
              </span>
            </span>
          </div>
          {slot ? (
            <>
              {slot.exactMatchSpoolId ? <p className="small muted slot-need">{t("slots.looksLike", { code: slot.suggestions.find((x) => x.spool.id === slot.exactMatchSpoolId)?.spool.code ?? "" })}</p> : null}
              <div className="slot-actions"><button type="button" className="btn" onClick={() => onPick(slot)}>{t("slots.which")}</button></div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/** AMS units as rows of slots, with the spool in each slot and a way to say which spool an unknown tray is. */
export function AmsPanel({ printerId, s, stamp }: { printerId: string; s: Summary; stamp: string }) {
  const toast = useToast();
  const { slots, reload } = useSlots(printerId, stamp);
  const [picking, setPicking] = useState<SlotView | null>(null);
  if (s.ams.length === 0 && !s.externalSpool) return <p className="small muted">{t("printers.ams.none")}</p>;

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

  return (
    <div className="ams">
      {unknown > 0 ? <div className="notice"><Icon name="info" /><span>{unknown === 1 ? t("slots.unknownOne") : t("slots.unknownCount", { n: unknown })}</span></div> : null}
      {s.ams.map((u) => (
        <div key={u.id} className="ams-unit">
          <div className="ams-head">
            <h3 className="eyebrow">{t("printers.ams.unit", { n: unitLetter(u.id) })}</h3>
            <span className="small muted">{t("printers.ams.humidity")} <span className="num">{fmtNumber(u.humidity, { maximumFractionDigits: 0 })}</span> · {t("printers.ams.temp")} <span className="num">{fmtNumber(u.temp)}</span> °C</span>
          </div>
          <div className="trays">
            {u.trays.map((tr) => (
              <SlotTile key={tr.id} tray={tr} label={`${unitLetter(u.id)}${tr.id + 1}`} slot={find(u.id, tr.id)} onPick={setPicking} onTakeOut={(x) => void takeOut(x)}
                active={s.trayNowKind === "ams" && s.trayNowAms === u.id && s.trayNowSlot === tr.id} />
            ))}
          </div>
        </div>
      ))}
      {s.externalSpool ? (
        <div className="ams-unit">
          <div className="ams-head"><h3 className="eyebrow">{t("printers.ams.external")}</h3></div>
          <div className="trays"><SlotTile tray={s.externalSpool} label="Ext" slot={find(null, 0)} onPick={setPicking} onTakeOut={(x) => void takeOut(x)} active={s.trayNowKind === "external"} /></div>
        </div>
      ) : null}
      {picking ? <SlotPicker slot={picking} onClose={() => setPicking(null)} onDone={reload} /> : null}
    </div>
  );
}
