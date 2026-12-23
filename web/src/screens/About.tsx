import { useEffect, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import type { About } from "../types";
import { LabelSettingsForm } from "../labels/LabelSettingsForm";
import { useLabelSettings } from "../labels/useLabelSettings";

export function AboutScreen() {
  const [about, setAbout] = useState<About | null>(null);
  useEffect(() => { api.get<About>("/api/about").then(setAbout, () => undefined); }, []);
  const labels = useLabelSettings();

  return (
    <>
      <header>
        <h1 className="page-title">{t("about.title")}</h1>
        <p className="lede">{t("about.lede")}</p>
      </header>
      <div className="card">
        <dl className="kv">
          <dt>{t("about.version")}</dt><dd className="mono">{about?.version ?? "–"}</dd>
          <dt>{t("about.dataDir")}</dt><dd className="mono">{about?.dataDir ?? "–"}</dd>
          <dt>{t("about.keyDir")}</dt><dd className="mono">{about?.keyDir ?? "–"}</dd>
          <dt>{t("about.database")}</dt><dd className="mono">{about ? `${about.database.scheme} · ${about.database.file}` : "–"}</dd>
          <dt>{t("about.license")}</dt><dd className="mono">{about?.license ?? "–"}</dd>
        </dl>
        <p className="small muted measure">{t("about.keysNote")}</p>
        <div className="row">
          <a className="btn ghost" href={about?.repository ?? "https://github.com/DaveRutten/Filamentry"} target="_blank" rel="noreferrer">{t("about.github")}</a>
        </div>
      </div>
      <div className="card">
        <h2 className="eyebrow">{t("labels.settings.section")}</h2>
        {labels.loaded ? <LabelSettingsForm settings={labels.settings} save={labels.save} withFormat /> : null}
      </div>
    </>
  );
}
