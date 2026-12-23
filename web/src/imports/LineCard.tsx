import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { Swatch } from "../components/Swatch";
import { fmtDate } from "../format";
import { t } from "../i18n";
import { fmtGrams, parseNumber, toCents } from "../inventory/helpers";
import type { Location } from "../inventory/types";
import { isSelectable, lineColors, lineSubtitle, lineTitle } from "./helpers";
import type { ImportLine, LinePatch } from "./types";

interface Props {
  line: ImportLine;
  locations: Location[];
  selected: boolean;
  busy: boolean;
  onSelect: (on: boolean) => void;
  onPatch: (patch: LinePatch) => void;
  onMatch: () => void;
  onEdit: () => void;
}

const priceText = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

/** One draft line: what was read, how it was matched, and the few things worth fixing right here. */
export function LineCard({ line, locations, selected, busy, onSelect, onPatch, onMatch, onEdit }: Props) {
  const d = line.data;
  const draft = line.status === "draft";
  const [qty, setQty] = useState(String(d.quantity));
  const [price, setPrice] = useState(priceText(d.priceCents));
  const [left, setLeft] = useState(d.remaining === null ? "" : String(d.remaining));
  useEffect(() => setQty(String(d.quantity)), [d.quantity]);
  useEffect(() => setPrice(priceText(d.priceCents)), [d.priceCents]);
  useEffect(() => setLeft(d.remaining === null ? "" : String(d.remaining)), [d.remaining]);

  const commitQty = () => {
    const n = parseNumber(qty);
    const next = n === null ? d.quantity : Math.min(50, Math.max(1, Math.round(n)));
    setQty(String(next));
    if (next !== d.quantity) onPatch({ data: { quantity: next } });
  };
  const commitPrice = () => {
    const cents = price.trim() === "" ? null : toCents(price);
    if (price.trim() !== "" && cents === null) return setPrice(priceText(d.priceCents));
    if (cents !== d.priceCents) onPatch({ data: { priceCents: cents } });
  };
  const commitLeft = () => {
    const n = left.trim() === "" ? null : parseNumber(left);
    if (left.trim() !== "" && n === null) return setLeft(d.remaining === null ? "" : String(d.remaining));
    if (n !== d.remaining) onPatch({ data: { remaining: n } });
  };

  const match = line.filament
    ? { kind: "existing", text: t("imp.line.matchExisting") }
    : d.catalogLabel
      ? { kind: "catalog", text: t("imp.line.matchCatalog", { name: d.catalogLabel }) }
      : { kind: "new", text: t("imp.line.matchNew") };
  const cls = `imp-line${line.status !== "draft" ? " is-done" : ""}${line.confidence === "check" && draft ? " is-check" : ""}`;
  const title = lineTitle(line);

  return (
    <li className={`card ${cls}`}>
      <div className="imp-head">
        <input type="checkbox" className="check imp-check" checked={selected && isSelectable(line)} disabled={!isSelectable(line) || busy} aria-label={t("imp.line.select", { name: title })} onChange={(e) => onSelect(e.target.checked)} />
        <Swatch color={lineColors(line)[0] ?? null} cols={lineColors(line)} label={title} />
        <div className="imp-title">
          <span className="imp-name">{title}</span>
          <span className="muted small imp-sub">{lineSubtitle(line) || t("imp.line.unknown")}</span>
        </div>
        {line.status === "confirmed" ? <span className="chip ok">{t("imp.line.added", { n: line.spoolIds.length })}</span> : null}
        {line.status === "discarded" ? <span className="chip">{t("imp.line.discarded")}</span> : null}
        {draft ? <span className={`chip ${line.confidence === "sure" ? "ok" : "warn"}`}>{line.confidence === "sure" ? t("imp.line.sure") : t("imp.line.check")}</span> : null}
      </div>

      {draft ? (
        <>
          <div className="imp-match small">
            <span className={`imp-match-kind is-${match.kind}`}>{match.text}</span>
            {line.filament ? <span className="muted">{[line.filament.manufacturer.name, line.filament.line, line.filament.colorName].filter(Boolean).join(" · ")}</span> : null}
            <span className="imp-match-actions">
              <button type="button" className="btn ghost small-btn" disabled={busy} onClick={onMatch}>{t("imp.line.change")}</button>
              {!line.filament ? <button type="button" className="btn ghost small-btn" disabled={busy} onClick={onEdit}><Icon name="pencil" />{t("imp.line.edit")}</button> : null}
            </span>
          </div>

          <div className="imp-fields">
            <label className="field"><span>{t("imp.line.quantity")}</span>
              <input className="input mono" inputMode="numeric" value={qty} disabled={busy} onChange={(e) => setQty(e.target.value)} onBlur={commitQty} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            </label>
            <label className="field"><span>{t("imp.line.price", { currency: d.currency })}</span>
              <input className="input mono" inputMode="decimal" value={price} disabled={busy} onChange={(e) => setPrice(e.target.value)} onBlur={commitPrice} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            </label>
            <label className="field"><span>{t("imp.line.left")}</span>
              <input className="input mono" inputMode="decimal" value={left} placeholder={t("inv.f.remainingPh")} disabled={busy} onChange={(e) => setLeft(e.target.value)} onBlur={commitLeft} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            </label>
            <div className="field"><span>{t("imp.line.location")}</span>
              <Select value={line.locationId === null ? "" : String(line.locationId)} aria-label={t("imp.line.location")} disabled={busy} onChange={(e) => onPatch({ locationId: e.target.value === "" ? null : Number(e.target.value) })}>
                <option value="">{d.locationName ? t("imp.line.locFromSource", { name: d.locationName }) : t("imp.line.locDefault")}</option>
                {locations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
              </Select>
            </div>
          </div>

          {line.issues.length > 0 ? (
            <ul className="imp-issues small">{line.issues.map((i) => <li key={i}><Icon name="info" />{i}</li>)}</ul>
          ) : null}
          <div className="imp-foot small muted">
            <span className="num">
              {[d.netWeight !== null ? fmtGrams(d.netWeight) : "", d.purchaseDate ? fmtDate(d.purchaseDate) : "", d.shop ?? "", d.orderNo ?? ""].filter(Boolean).join(" · ")}
            </span>
            <button type="button" className="btn quiet small-btn" disabled={busy} onClick={() => onPatch({ discarded: true })}><Icon name="x" />{t("imp.line.discard")}</button>
          </div>
        </>
      ) : null}

      {line.status === "discarded" ? (
        <div className="imp-foot small">
          <span className="muted">{t("imp.line.discardedNote")}</span>
          <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => onPatch({ discarded: false })}><Icon name="restore" />{t("imp.line.restore")}</button>
        </div>
      ) : null}

      {line.raw ? (
        <details className="imp-raw small">
          <summary>{t("imp.line.source")}</summary>
          <pre>{line.raw}</pre>
        </details>
      ) : null}
    </li>
  );
}
