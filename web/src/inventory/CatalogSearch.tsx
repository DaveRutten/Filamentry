import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Swatch } from "../components/Swatch";
import { t } from "../i18n";
import type { CatalogEntry } from "../imports/types";
import { fmtGrams } from "./helpers";

interface Props {
  onPick: (e: CatalogEntry) => void;
  /** Words typed at the start, such as brand and colour of an import line. */
  initial?: string;
  autoFocus?: boolean;
}

/** Search box over the SpoolmanDB catalogue: type "bambu pla basic jade", pick a row. */
export function CatalogSearch({ onPick, initial = "", autoFocus }: Props) {
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<CatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setResults(null);
      return;
    }
    const n = ++seq.current;
    const id = setTimeout(() => {
      api.get<{ results: CatalogEntry[] }>(`/api/catalog/search?limit=30&q=${encodeURIComponent(text)}`).then(
        (r) => { if (n === seq.current) { setResults(r.results); setError(null); } },
        (e: Error) => { if (n === seq.current) setError(e.message); },
      );
    }, 180);
    return () => clearTimeout(id);
  }, [q]);

  return (
    <div className="stack tight cat-search">
      <input className="input" type="search" value={q} autoFocus={autoFocus} autoComplete="off" placeholder={t("cat.placeholder")} aria-label={t("cat.search")} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      {results ? (
        <ul className="picker" role="listbox" aria-label={t("cat.results")}>
          {results.map((e) => (
            <li key={e.id} role="option" aria-selected={false}>
              <button type="button" onClick={() => onPick(e)}>
                <Swatch color={e.colors[0] ?? null} cols={e.colors} label={e.colorName} />
                <span className="picker-text">
                  <span className="picker-name">{e.colorName}</span>
                  <span className="muted small">{[e.manufacturer, e.line].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="chip">{e.material}</span>
                <span className="num small muted">{fmtGrams(e.netWeight)}</span>
              </button>
            </li>
          ))}
          {results.length === 0 ? <li className="muted small picker-none">{t("cat.none")}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
