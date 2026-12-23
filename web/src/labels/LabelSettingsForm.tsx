import { useEffect, useState } from "react";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { t } from "../i18n";
import { FORMAT_IDS, type FormatId } from "./layout";
import { spoolUrl } from "./link";
import type { LabelSettings } from "./useLabelSettings";
import { formatLabel } from "./formatLabels";

interface Props {
  settings: LabelSettings;
  save: (patch: Partial<LabelSettings>) => Promise<LabelSettings>;
  /** Also show the default format (the About page). The label dialog has its own picker. */
  withFormat?: boolean;
}

/** Where label QR codes point to, and the default format. */
export function LabelSettingsForm({ settings, save, withFormat }: Props) {
  const toast = useToast();
  const [url, setUrl] = useState(settings.baseUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setUrl(settings.baseUrl), [settings.baseUrl]);
  const dirty = url.trim() !== settings.baseUrl;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await save({ baseUrl: url.trim() });
      setUrl(next.baseUrl);
      toast(t("labels.settings.saved"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="field"><span>{t("labels.settings.baseUrl")}</span>
        <input className="input mono" inputMode="url" autoComplete="off" spellCheck={false} value={url} placeholder={location.origin} aria-invalid={error !== null} onChange={(e) => setUrl(e.target.value)} />
      </label>
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      <p className="small muted measure">{t("labels.settings.baseUrlHint")}</p>
      <p className="small">{t("labels.settings.example")} <span className="mono label-url">{spoolUrl(url, "F-0001", location.origin)}</span></p>
      {withFormat ? (
        <div className="field narrow"><span>{t("labels.settings.format")}</span>
          <Select value={settings.format} onChange={(e) => void save({ format: e.target.value as FormatId })} aria-label={t("labels.settings.format")}>
            {FORMAT_IDS.map((f) => <option key={f} value={f}>{formatLabel(f)}</option>)}
          </Select>
        </div>
      ) : null}
      <div className="row end"><button type="submit" className="btn" disabled={busy || !dirty}>{t("common.save")}</button></div>
    </form>
  );
}
