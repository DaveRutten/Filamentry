import { useState } from "react";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { SpoolArt } from "../components/SpoolArt";
import { t, type Key } from "../i18n";
import { FINISHES, MATERIALS, artFinish, normalizeHex, parseNumber } from "../inventory/helpers";
import type { Finish } from "../inventory/types";
import type { ImportLine, LineData, LinePatch } from "./types";

interface Props {
  line: ImportLine;
  onSave: (patch: LinePatch) => void;
  onClose: () => void;
}

const numText = (n: number | null) => (n === null ? "" : String(n));

/** The filament fields of a draft line (brand, colours, weights) for lines nothing or too little was read from. */
export function LineEditDialog({ line, onSave, onClose }: Props) {
  const d = line.data;
  const [brand, setBrand] = useState(d.manufacturer);
  const [pLine, setPLine] = useState(d.line);
  const [material, setMaterial] = useState(d.material);
  const [colorName, setColorName] = useState(d.colorName);
  const [colors, setColors] = useState<string[]>(d.colors.length ? d.colors : ["#d9d9d9"]);
  const [finish, setFinish] = useState<Finish | "">(d.finish ?? "");
  const [net, setNet] = useState(numText(d.netWeight));
  const [spool, setSpool] = useState(numText(d.spoolWeight));
  const [notes, setNotes] = useState(d.notes ?? "");

  const badNum = (s: string) => s.trim() !== "" && parseNumber(s) === null;
  const problem = badNum(net) || badNum(spool);

  const save = () => {
    if (problem) return;
    const data: Partial<LineData> = {
      manufacturer: brand.trim(),
      line: pLine.trim(),
      material: material.trim(),
      colorName: colorName.trim(),
      colors: colors.map((c) => normalizeHex(c) ?? "#d9d9d9"),
      finish: finish || null,
      netWeight: parseNumber(net),
      spoolWeight: parseNumber(spool),
      notes: notes.trim() || null,
    };
    onSave({ data });
  };

  return (
    <Dialog
      wide
      title={t("imp.edit.title")}
      onClose={onClose}
      onSubmit={save}
      foot={<><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="btn" disabled={problem}>{t("imp.edit.save")}</button></>}
    >
      <div className="add-grid">
        <div className="add-preview">
          <SpoolArt colors={colors.map((c) => normalizeHex(c) ?? "#d9d9d9")} finish={artFinish(finish || null, material)} fill={1} brand={brand} size={150} label={t("inv.add.preview")} />
        </div>
        <div className="stack add-form">
          {line.raw ? <div className="notice"><Icon name="info" /><span className="imp-raw-inline">{line.raw}</span></div> : null}
          <div className="form-grid">
            <label className="field"><span>{t("inv.f.brand")}</span><input className="input" value={brand} maxLength={80} onChange={(e) => setBrand(e.target.value)} /></label>
            <label className="field"><span>{t("inv.f.line")}</span><input className="input" value={pLine} maxLength={80} placeholder="PLA Basic" onChange={(e) => setPLine(e.target.value)} /></label>
            <label className="field"><span>{t("inv.f.material")}</span>
              <input className="input" list="imp-materials" value={material} maxLength={40} autoComplete="off" onChange={(e) => setMaterial(e.target.value)} />
              <datalist id="imp-materials">{MATERIALS.map((m) => <option key={m} value={m} />)}</datalist>
            </label>
            <div className="field"><span>{t("inv.f.finish")}</span>
              <Select value={finish} onChange={(e) => setFinish(e.target.value as Finish | "")} aria-label={t("inv.f.finish")}>
                <option value="">{t("inv.finish.auto")}</option>
                {FINISHES.map((x) => <option key={x} value={x}>{t(`inv.finish.${x}` as Key)}</option>)}
              </Select>
            </div>
          </div>
          <label className="field"><span>{t("inv.f.colorName")}</span><input className="input" value={colorName} maxLength={80} onChange={(e) => setColorName(e.target.value)} /></label>
          <div className="field"><span id="imp-colors-l">{t("inv.f.colors")}</span>
            <div className="color-row" role="group" aria-labelledby="imp-colors-l">
              {colors.map((c, i) => (
                <span key={i} className="color-pick">
                  <input type="color" value={normalizeHex(c) ?? "#d9d9d9"} aria-label={t("inv.f.colorN", { n: i + 1 })} onChange={(e) => setColors(colors.map((x, j) => (j === i ? e.target.value : x)))} />
                  {colors.length > 1 ? <button type="button" className="btn icon quiet" aria-label={t("inv.f.removeColor")} onClick={() => setColors(colors.filter((_, j) => j !== i))}><Icon name="x" /></button> : null}
                </span>
              ))}
              {colors.length < 4 ? <button type="button" className="btn ghost" onClick={() => setColors([...colors, colors[colors.length - 1] ?? "#d9d9d9"])}><Icon name="plus" />{t("inv.f.addColor")}</button> : null}
            </div>
          </div>
          <div className="form-grid">
            <label className="field"><span>{t("inv.f.netWeight")}</span><input className="input mono" inputMode="decimal" value={net} placeholder="1000" onChange={(e) => setNet(e.target.value)} /></label>
            <label className="field"><span>{t("inv.f.spoolWeight")}</span><input className="input mono" inputMode="decimal" value={spool} onChange={(e) => setSpool(e.target.value)} /></label>
          </div>
          <label className="field"><span>{t("inv.f.notes")}</span><textarea className="textarea" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
      </div>
    </Dialog>
  );
}
