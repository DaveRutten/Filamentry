import { useEffect, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Swatch } from "../components/Swatch";
import { t } from "../i18n";
import { fmtGrams } from "../inventory/helpers";
import { CatalogSearch } from "../inventory/CatalogSearch";
import { lineSubtitle, lineTitle } from "./helpers";
import type { ImportLine, LinePatch, MatchCandidates } from "./types";

interface Props {
  importId: string;
  line: ImportLine;
  onPick: (patch: LinePatch) => void;
  onClose: () => void;
}

/** Best matches for a line: existing filaments, catalogue entries, or a new filament from what was read. */
export function MatchDialog({ importId, line, onPick, onClose }: Props) {
  const [m, setM] = useState<MatchCandidates | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<MatchCandidates>(`/api/imports/${importId}/lines/${line.id}/matches`).then((r) => { if (alive) setM(r); }, (e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [importId, line.id]);

  return (
    <Dialog title={t("imp.match.title")} onClose={onClose} foot={<button type="button" className="btn ghost" onClick={onClose}>{t("common.close")}</button>}>
      <div className="stack">
        <p className="muted small">{t("imp.match.lede", { name: [lineSubtitle(line), lineTitle(line)].filter(Boolean).join(" · ") })}</p>
        {error ? <div className="notice warn" role="alert">{error}</div> : null}
        {!m && !error ? <p className="muted" role="status">{t("app.loading")}</p> : null}

        {m && m.filaments.length > 0 ? (
          <section className="stack tight">
            <h4 className="eyebrow">{t("imp.match.existing")}</h4>
            <ul className="picker" role="listbox" aria-label={t("imp.match.existing")}>
              {m.filaments.map(({ filament: f, score }) => (
                <li key={f.id} role="option" aria-selected={line.matchFilamentId === f.id}>
                  <button type="button" className={line.matchFilamentId === f.id ? "is-on" : undefined} onClick={() => onPick({ matchFilamentId: f.id })}>
                    <Swatch color={f.colors[0] ?? null} cols={f.colors} label={f.colorName} />
                    <span className="picker-text"><span className="picker-name">{f.colorName}</span><span className="muted small">{[f.manufacturer.name, f.line].filter(Boolean).join(" · ")}</span></span>
                    <span className="chip">{f.material}</span>
                    <span className="num small muted">{score} %</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {m && m.catalog.length > 0 ? (
          <section className="stack tight">
            <h4 className="eyebrow">{t("imp.match.catalog")}</h4>
            <ul className="picker" role="listbox" aria-label={t("imp.match.catalog")}>
              {m.catalog.map(({ catalogId, entry: e, score }) => (
                <li key={catalogId} role="option" aria-selected={false}>
                  <button type="button" onClick={() => onPick({ catalogId })}>
                    <Swatch color={e.colors[0] ?? null} cols={e.colors} label={e.colorName} />
                    <span className="picker-text"><span className="picker-name">{e.colorName}</span><span className="muted small">{[e.manufacturer, e.line].filter(Boolean).join(" · ")}</span></span>
                    <span className="chip">{e.material}</span>
                    <span className="num small muted">{fmtGrams(e.netWeight)} · {score} %</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {m && m.filaments.length === 0 && m.catalog.length === 0 ? <p className="muted small">{t("imp.match.none")}</p> : null}

        <section className="stack tight">
          <h4 className="eyebrow">{t("imp.match.search")}</h4>
          <CatalogSearch onPick={(e) => onPick({ catalogId: e.id })} />
        </section>

        <section className="stack tight">
          <h4 className="eyebrow">{t("imp.match.new")}</h4>
          <p className="muted small">{t("imp.match.newBody")}</p>
          <div><button type="button" className="btn ghost" disabled={line.matchFilamentId === null && !line.data.catalogLabel} onClick={() => onPick({ matchFilamentId: null })}>{t("imp.match.newBtn")}</button></div>
        </section>
      </div>
    </Dialog>
  );
}
