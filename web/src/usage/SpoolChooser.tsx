import { useMemo, useState } from "react";
import { Icon } from "../components/Icon";
import { SpoolArt } from "../components/SpoolArt";
import { t } from "../i18n";
import { artFinish, filterSpools, fmtGrams } from "../inventory/helpers";
import type { Spool } from "../inventory/types";
import type { Suggestion } from "./types";

interface Props {
  spools: Spool[];
  /** Closest first. Shown on top. */
  suggestions?: Suggestion[];
  value: string | null;
  onChange: (id: string) => void;
}

function Item({ s, on, onPick, note }: { s: Spool; on: boolean; onPick: () => void; note?: string }) {
  const f = s.filament;
  return (
    <li role="option" aria-selected={on}>
      <button type="button" className={on ? "is-on" : undefined} onClick={onPick}>
        <SpoolArt colors={f.colors} finish={artFinish(f.finish, f.material)} fill={s.percent / 100} size={32} label="" />
        <span className="picker-text">
          <span className="picker-name"><span className="code">{s.code}</span> {f.colorName}</span>
          <span className="muted small">{[f.manufacturer.name, f.line || f.material].join(" · ")}{note ? ` · ${note}` : ""}</span>
        </span>
        <span className="chip">{f.material}</span>
        <span className="num small muted">{fmtGrams(s.remaining)}</span>
      </button>
    </li>
  );
}

/** Pick one spool: suggestions first, then a searchable list of the rest. Spools that sit in a slot say so. */
export function SpoolChooser({ spools, suggestions = [], value, onChange }: Props) {
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(spools.map((s) => [s.id, s])), [spools]);
  const suggested = suggestions.map((x) => byId.get(x.spool.id)).filter((s): s is Spool => Boolean(s));
  const ids = new Set(suggested.map((s) => s.id));
  const rest = useMemo(
    () => filterSpools(spools, { q, material: "", status: "active", locationId: "" }).filter((s) => !ids.has(s.id)).slice(0, 60),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spools, q, suggestions],
  );
  const where = (s: Spool) => (s.inPrinter ? t("slots.sitsIn", { where: `${s.inPrinter.printerName} · ${s.inPrinter.label}` }) : undefined);
  return (
    <div className="stack tight">
      {suggested.length > 0 ? (
        <>
          <h4 className="eyebrow block-title">{t("slots.suggested")}</h4>
          <ul className="picker" role="listbox" aria-label={t("slots.suggested")}>
            {suggested.map((s) => <Item key={s.id} s={s} on={s.id === value} onPick={() => onChange(s.id)} note={where(s)} />)}
          </ul>
        </>
      ) : null}
      <h4 className="eyebrow block-title">{t("slots.otherSpools")}</h4>
      <label className="search-box">
        <Icon name="search" />
        <input className="input" type="search" value={q} placeholder={t("inv.search")} aria-label={t("inv.search")} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ul className="picker" role="listbox" aria-label={t("slots.otherSpools")}>
        {rest.map((s) => <Item key={s.id} s={s} on={s.id === value} onPick={() => onChange(s.id)} note={where(s)} />)}
        {rest.length === 0 ? <li className="muted small picker-none">{t("inv.noResults")}</li> : null}
      </ul>
    </div>
  );
}
