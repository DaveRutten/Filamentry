import { useEffect, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import type { About } from "../types";

export function AboutScreen() {
  const [about, setAbout] = useState<About | null>(null);
  useEffect(() => { api.get<About>("/api/about").then(setAbout, () => undefined); }, []);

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
          <a className="btn ghost" href={about?.repository ?? "https://github.com/DaveRutten/Filamentry-"} target="_blank" rel="noreferrer">{t("about.github")}</a>
        </div>
      </div>
    </>
  );
}
