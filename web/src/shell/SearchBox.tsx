import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePhone } from "./usePhone";
import { api } from "../api";
import { Icon, type IconName } from "../components/Icon";
import { Swatch } from "../components/Swatch";
import { fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { searchPages } from "./pages";

interface ApiResults {
  q: string;
  spools: { id: string; code: string; brand: string; material: string; line: string; colorName: string; colors: string[]; status: string; remaining: number }[];
  filaments: { id: number; brand: string; material: string; line: string; colorName: string; colors: string[] }[];
  prints: { id: string; title: string; printerName: string; state: string; startedAt: number }[];
  imports: { id: string; name: string; kind: string; status: string; open: number; orderNo: string | null }[];
}

type Group = "spools" | "filaments" | "prints" | "imports" | "pages";
const GROUPS: Group[] = ["spools", "filaments", "prints", "imports", "pages"];

interface Hit { group: Group; key: string; title: string; sub: string; hash: string; icon?: IconName; colors?: string[] }

/** Wraps the first word of the query in <mark>. */
function Mark({ text, q }: { text: string; q: string }): ReactNode {
  const w = q.trim().split(/\s+/)[0] ?? "";
  const i = w ? text.toLowerCase().indexOf(w.toLowerCase()) : -1;
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + w.length)}</mark>{text.slice(i + w.length)}</>;
}

const isMac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const KEY_HINT = isMac ? "⌘ K" : "Ctrl K";

/** Search field in the top bar (an icon that opens a full-screen search on a phone). Results pop up as you type. */
export function SearchBox() {
  const phone = usePhone();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [found, setFound] = useState<ApiResults | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const icon = useRef<HTMLButtonElement>(null);

  const close = () => { setOpen(false); setQ(""); setFound(null); input.current?.blur(); };

  // Ctrl K / Cmd K from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
        setTimeout(() => input.current?.focus(), 0);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  // Outside click (desktop popup).
  useEffect(() => {
    if (!open || phone) return;
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, phone]);
  useEffect(() => { if (open && phone) input.current?.focus(); }, [open, phone]);
  // Going anywhere (a result, a link, back) closes the search.
  useEffect(() => {
    const onHash = () => { setOpen(false); setQ(""); setFound(null); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // The server part, a little after typing stops.
  useEffect(() => {
    const term = q.trim();
    if (!term) { setFound(null); setFailed(false); return; }
    let alive = true;
    const id = setTimeout(() => {
      api.get<ApiResults>(`/api/search?q=${encodeURIComponent(term)}&limit=5`).then(
        (r) => { if (alive) { setFound(r); setFailed(false); } },
        () => { if (alive) setFailed(true); },
      );
    }, 150);
    return () => { alive = false; clearTimeout(id); };
  }, [q]);

  const hits = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    if (found && found.q === q.trim()) {
      for (const s of found.spools) out.push({ group: "spools", key: `s${s.id}`, title: s.colorName, sub: `${s.code} · ${s.brand} ${s.line || s.material} · ${fmtNumber(s.remaining, { maximumFractionDigits: 0 })} g`, hash: `#/s/${encodeURIComponent(s.code)}`, colors: s.colors });
      for (const f of found.filaments) out.push({ group: "filaments", key: `f${f.id}`, title: `${f.brand} ${f.line || f.material} · ${f.colorName}`, sub: f.material, hash: `#/inventory?q=${encodeURIComponent(`${f.brand} ${f.colorName}`)}`, colors: f.colors });
      for (const p of found.prints) out.push({ group: "prints", key: `p${p.id}`, title: p.title, sub: `${p.printerName} · ${t(`prints.state.${p.state}` as Key)}`, hash: `#/prints/${encodeURIComponent(p.id)}`, icon: "layers" });
      for (const i of found.imports) out.push({ group: "imports", key: `i${i.id}`, title: i.name, sub: [i.orderNo, i.open > 0 ? t("search.importOpen", { n: i.open }) : t("search.importClosed")].filter(Boolean).join(" · "), hash: `#/import/${encodeURIComponent(i.id)}`, icon: "inbox" });
    }
    for (const r of searchPages(q, (k) => t(k))) out.push({ group: "pages", key: `g${r.entry.id}`, title: r.title, sub: r.entry.group === "setting" ? t("search.setting") : t("search.page"), hash: r.entry.hash, icon: r.entry.group === "setting" ? "sliders" : "grid" });
    return out;
  }, [found, q]);

  useEffect(() => setSel(0), [q, found]);
  const run = (h: Hit | undefined) => { if (!h) return; close(); location.hash = h.hash; };
  const groups = GROUPS.map((g) => [g, hits.filter((h) => h.group === g)] as const).filter(([, l]) => l.length);
  const term = q.trim();
  const searching = term !== "" && !failed && (!found || found.q !== term);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(hits.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") run(hits[sel]);
    else if (e.key === "Escape") { e.preventDefault(); close(); icon.current?.focus(); }
  };
  useEffect(() => {
    document.querySelector(".results [aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const popup = open ? (
    <div className="results" id="search-results" role="listbox" aria-label={t("search.results")}>
      {term === "" ? <div className="results-empty">{t("search.hint")}</div> : null}
      {term !== "" && hits.length === 0 ? <div className="results-empty">{searching ? t("search.searching") : failed ? t("search.failed") : t("search.none", { q: term })}</div> : null}
      {groups.map(([g, list]) => (
        <div key={g} role="group" aria-label={t(`search.group.${g}` as Key)}>
          <div className="results-group"><span>{t(`search.group.${g}` as Key)}</span><span className="num">{list.length}</span></div>
          {list.map((h) => {
            const idx = hits.indexOf(h);
            return (
              <button key={h.key} type="button" role="option" aria-selected={idx === sel} className={`result${idx === sel ? " is-sel" : ""}`} onMouseEnter={() => setSel(idx)} onClick={() => run(h)}>
                <span className="result-ic">{h.colors ? <Swatch color={h.colors[0] ?? null} cols={h.colors} /> : h.icon ? <Icon name={h.icon} /> : null}</span>
                <span className="result-text">
                  <span className="result-t"><Mark text={h.title} q={q} /></span>
                  <span className="result-s"><Mark text={h.sub} q={q} /></span>
                </span>
                {idx === sel ? <kbd>↵</kbd> : null}
              </button>
            );
          })}
        </div>
      ))}
      <div className="results-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> {t("search.keys.pick")}</span><span><kbd>↵</kbd> {t("search.keys.open")}</span><span><kbd>Esc</kbd> {t("search.keys.close")}</span></div>
    </div>
  ) : null;

  if (phone) {
    return (
      <div className="search-wrap is-phone">
        <button ref={icon} type="button" className="iconbtn" aria-label={t("search.open")} title={t("search.open")} onClick={() => setOpen(true)}><Icon name="search" /></button>
        {open ? createPortal(
          <div className="search-full" role="dialog" aria-label={t("search.open")}>
            <div className="search-full-bar">
              <label className="search-field"><Icon name="search" /><input ref={input} value={q} placeholder={t("search.placeholder")} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} role="combobox" aria-expanded aria-controls="search-results" enterKeyHint="search" autoComplete="off" /></label>
              <button type="button" className="btn ghost" onClick={close}>{t("search.cancel")}</button>
            </div>
            {popup}
          </div>,
          document.body,
        ) : null}
      </div>
    );
  }
  return (
    <div className="search-wrap" ref={root}>
      <label className="search-field">
        <Icon name="search" />
        <input ref={input} value={q} placeholder={t("search.placeholder")} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => { if (q.trim()) setOpen(true); }} onKeyDown={onKeyDown} role="combobox" aria-expanded={open} aria-controls="search-results" aria-label={t("search.open")} autoComplete="off" />
        <kbd>{KEY_HINT}</kbd>
      </label>
      {popup}
    </div>
  );
}
