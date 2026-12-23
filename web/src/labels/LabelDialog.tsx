import { useMemo, useState } from "react";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { fmtNumber } from "../format";
import { t } from "../i18n";
import type { Spool } from "../inventory/types";
import { FORMAT_HINT, formatLabel } from "./formatLabels";
import { buildPages, FORMAT_IDS, FORMATS, joinPages, labelData, MIN_MODULE_MM, pageMm, type FormatId } from "./layout";
import { LabelSettingsForm } from "./LabelSettingsForm";
import { pageToPng, pageToSvgFile, saveBlob } from "./png";
import { printPages } from "./print";
import { renderPageSvg } from "./render";
import { useLabelSettings } from "./useLabelSettings";

const PREVIEW_MAX = 6;
/** On-screen size relative to the real label: tape is tiny, so it is shown larger. */
const ZOOM: Record<string, number> = { tape: 2.4, sticker: 1.6, sheet: 0.9 };

interface Props {
  spools: Spool[];
  onClose: () => void;
}

/** Preview, download and print of the labels for one or more spools. */
export function LabelDialog({ spools, onClose }: Props) {
  const toast = useToast();
  const { settings, loaded, save, remember } = useLabelSettings();
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const format = settings.format;
  const spec = FORMATS[format];

  const pages = useMemo(
    () => buildPages(spools.map(labelData), format, { baseUrl: settings.baseUrl, origin: location.origin }),
    [spools, format, settings.baseUrl],
  );
  const shown = pages.slice(0, spec.kind === "sheet" ? 1 : PREVIEW_MAX);
  const mm = pageMm(pages[0]!);
  const smallest = Math.min(...pages.flatMap((p) => p.placed.map((q) => q.layout.moduleMm)));
  const tooSmall = smallest < MIN_MODULE_MM;
  const sampleUrl = pages[0]!.placed[0]!.layout.url;

  const baseName = spools.length === 1 ? `filamentry-${spools[0]!.code}-${format}` : `filamentry-labels-${spools.length}-${format}`;
  const files = () => joinPages(pages);
  const suffix = (i: number, n: number) => (n > 1 ? `-p${i + 1}` : "");

  const download = async (kind: "png" | "svg") => {
    setBusy(true);
    try {
      const list = files();
      for (const [i, p] of list.entries()) {
        saveBlob(kind === "png" ? await pageToPng(p, settings.color) : await pageToSvgFile(p, settings.color), `${baseName}${suffix(i, list.length)}.${kind}`);
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={spools.length === 1 ? t("labels.title.one", { code: spools[0]!.code }) : t("labels.title.many", { n: spools.length })}
      onClose={onClose}
      wide
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy || !loaded} onClick={() => void download("svg")}><Icon name="file" />{t("labels.svg")}</button>
          <button type="button" className="btn ghost" disabled={busy || !loaded} onClick={() => void download("png")}><Icon name="file" />{t("labels.png", { dpi: spec.dpi })}</button>
          <button type="button" className="btn" disabled={!loaded} onClick={() => printPages(pages, settings.color)}><Icon name="printer" />{t("labels.print")}</button>
        </>
      }
    >
      <div className="stack">
        <div className="label-controls">
          <div className="field"><span>{t("labels.format")}</span>
            <Select value={format} onChange={(e) => remember({ format: e.target.value as FormatId })} aria-label={t("labels.format")}>
              {FORMAT_IDS.map((f) => <option key={f} value={f}>{formatLabel(f)}</option>)}
            </Select>
          </div>
          <label className="check-row"><input type="checkbox" className="check" checked={settings.color} onChange={(e) => remember({ color: e.target.checked })} /><span>{t("labels.color")}</span></label>
        </div>

        <div className="label-stage" aria-label={t("labels.preview")}>
          {shown.map((p, i) => (
            <div
              key={i}
              className="label-preview"
              style={{ width: `min(100%, ${(pageMm(p).w * ZOOM[spec.kind]!).toFixed(1)}mm)` }}
              dangerouslySetInnerHTML={{ __html: renderPageSvg(p, { color: settings.color, idPrefix: `pv${i}` }) }}
            />
          ))}
          {pages.length > shown.length ? <p className="small muted">{t("labels.more", { n: pages.length - shown.length })}</p> : null}
          {spec.kind === "sheet" && pages.length > 1 ? <p className="small muted">{t("labels.pages", { n: pages.length })}</p> : null}
        </div>

        <p className="small muted label-facts">
          {t("labels.facts", { count: spools.length, w: fmtNumber(mm.w, { maximumFractionDigits: 1 }), h: fmtNumber(mm.h, { maximumFractionDigits: 1 }), dpi: spec.dpi })}
          {" · "}{t(FORMAT_HINT[format])}
        </p>
        {tooSmall ? <div className="notice warn" role="status">{t("labels.smallQr")}</div> : null}
        <p className="small">{t("labels.link")} <span className="mono label-url">{sampleUrl}</span></p>

        <div>
          <button type="button" className="btn quiet" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}><Icon name="sliders" />{t("labels.settings.title")}</button>
          {showSettings ? <div className="panel-inline"><LabelSettingsForm settings={settings} save={save} /></div> : null}
        </div>
      </div>
    </Dialog>
  );
}
