import { useEffect, useMemo, useState } from "react";
import { hashQuery } from "../shell/deeplink";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { SpoolArt } from "../components/SpoolArt";
import { Meter } from "../components/Swatch";
import { fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { openAddSpool } from "../shell/AddSpoolHost";
import { artFinish, filterSpools, fmtGrams, fmtKg, groupSpools, sortSpools, type Filters, type GroupBy, type SortKey, type StatusFilter } from "../inventory/helpers";
import { LocationsDialog } from "../inventory/LocationsDialog";
import { Pick, PlaceLine, SpoolCard, StatusChip, spoolLabel } from "../inventory/SpoolCard";
import { useToast } from "../components/Toast";
import { LabelDialog } from "../labels/LabelDialog";
import { parseSpoolHash } from "../labels/link";
import { SpoolDrawer } from "../inventory/SpoolDrawer";
import type { Spool } from "../inventory/types";
import { useInventory } from "../inventory/useInventory";

const STATUS_OPTIONS: { value: StatusFilter; label: Key }[] = [
  { value: "active", label: "inv.filter.active" },
  { value: "sealed", label: "inv.status.sealed" },
  { value: "open", label: "inv.status.open" },
  { value: "empty", label: "inv.status.empty" },
  { value: "archived", label: "inv.status.archived" },
  { value: "all", label: "inv.filter.all" },
];
const GROUP_OPTIONS: { value: GroupBy; label: Key }[] = [
  { value: "none", label: "inv.group.none" },
  { value: "material", label: "inv.group.material" },
  { value: "location", label: "inv.group.location" },
  { value: "brand", label: "inv.group.brand" },
];

type View = "grid" | "table";
const stored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  const v = localStorage.getItem(key);
  return allowed.includes(v as T) ? (v as T) : fallback;
};

export function InventoryScreen() {
  const { spools, locations, summary, loaded, error, reload } = useInventory();
  const [filters, setFilters] = useState<Filters>({ q: "", material: "", status: "active", locationId: "" });
  const [group, setGroup] = useState<GroupBy>(() => stored("filamentry.inv.group", ["none", "material", "location", "brand"] as const, "material"));
  const [view, setView] = useState<View>(() => stored("filamentry.inv.view", ["grid", "table"] as const, "grid"));
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "code", dir: "asc" });
  const [openId, setOpenId] = useState<string | null>(null);
  // #/inventory?q=... (a filament from the search) fills the search field.
  useEffect(() => {
    const apply = () => {
      const q = hashQuery("q");
      if (q !== null) { setFilters((f) => ({ ...f, q })); history.replaceState(null, "", "#/inventory"); }
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, []);
  const [managing, setManaging] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [labelling, setLabelling] = useState(false);
  const toast = useToast();

  // Deep link: #/inventory/F-0001 (what a label QR code opens) shows that spool.
  const [linkCode, setLinkCode] = useState<string | null>(() => parseSpoolHash(location.hash));
  useEffect(() => {
    const onHash = () => setLinkCode(parseSpoolHash(location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!linkCode || !loaded) return;
    const hit = spools.find((s) => s.code === linkCode);
    if (hit) setOpenId(hit.id);
    else toast(t("inv.spoolNotFound", { code: linkCode }));
    setLinkCode(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkCode, loaded]);
  const closeDrawer = () => {
    setOpenId(null);
    if (parseSpoolHash(location.hash)) history.replaceState(null, "", "#/inventory");
  };

  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const materials = useMemo(() => [...new Set(spools.map((s) => s.filament.material))].sort((a, b) => a.localeCompare(b)), [spools]);
  const shown = useMemo(() => sortSpools(filterSpools(spools, filters), sort.key, sort.dir), [spools, filters, sort]);
  const groups = useMemo(() => groupSpools(shown, view === "table" ? "none" : group, t("inv.noLocation")), [shown, group, view]);
  const filtering = filters.q.trim() !== "" || filters.material !== "" || filters.locationId !== "" || filters.status !== "active";

  const toggleSelect = () => { setSelecting((v) => !v); setPicked(new Set()); };
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickedSpools = useMemo(() => spools.filter((s) => picked.has(s.id)), [spools, picked]);

  const changeGroup = (g: GroupBy) => { setGroup(g); localStorage.setItem("filamentry.inv.group", g); };
  const changeView = (v: View) => { setView(v); localStorage.setItem("filamentry.inv.view", v); };
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const header = (
    <header className="head-row">
      <div>
        <h1 className="page-title">{t("inv.title")}</h1>
        <p className="lede">{summary && summary.activeSpools > 0
          ? t("inv.lede", { spools: summary.activeSpools, sealed: summary.counts.sealed, low: summary.lowStock })
          : t("inv.ledeEmpty")}</p>
      </div>
      <div className="row">
        {spools.length > 0 ? <button type="button" className="btn ghost" aria-pressed={selecting} onClick={toggleSelect}><Icon name="qr" />{selecting ? t("inv.select.done") : t("inv.select")}</button> : null}
        <button type="button" className="btn ghost" onClick={() => setManaging(true)}><Icon name="pin" />{t("inv.locations")}</button>
        <button type="button" className="btn" onClick={() => openAddSpool()}><Icon name="plus" />{t("inv.add")}</button>
      </div>
    </header>
  );

  let body;
  if (!loaded) {
    body = <p className="muted" role="status">{t("app.loading")}</p>;
  } else if (error && spools.length === 0) {
    body = <div className="notice warn" role="alert">{error}</div>;
  } else if (spools.length === 0) {
    body = (
      <div className="empty">
        <SpoolArt colors={["#cf8a23"]} finish="gloss" fill={0.7} size={88} label="" />
        <strong>{t("inv.empty.title")}</strong>
        <span className="measure">{t("inv.empty.body")}</span>
        <button type="button" className="btn" onClick={() => openAddSpool()}><Icon name="plus" />{t("inv.empty.cta")}</button>
      </div>
    );
  } else {
    body = (
      <>
        {summary ? (
          <div className="card stats inv-stats">
            <div className="stat"><b className="num">{fmtNumber(summary.totalRemainingKg, { maximumFractionDigits: 2 })}<small>kg</small></b><span>{t("inv.stat.kg")}</span></div>
            <div className="stat"><b className="num">{summary.activeSpools}</b><span>{t("inv.stat.spools")}</span></div>
            <div className="stat"><b className="num">{summary.counts.sealed}</b><span>{t("inv.stat.sealed")}</span></div>
            <div className={`stat${summary.lowStock > 0 ? " is-warn" : ""}`}><b className="num">{summary.lowStock}</b><span>{t("inv.stat.low")}</span></div>
          </div>
        ) : null}

        <div className="inv-toolbar">
          <label className="search-box">
            <Icon name="search" />
            <input className="input" type="search" value={filters.q} placeholder={t("inv.search")} aria-label={t("inv.search")} onChange={(e) => setF("q", e.target.value)} />
          </label>
          <Select value={filters.material} onChange={(e) => setF("material", e.target.value)} aria-label={t("inv.filter.material")}>
            <option value="">{t("inv.filter.anyMaterial")}</option>
            {materials.map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
          <Select value={filters.status} onChange={(e) => setF("status", e.target.value as StatusFilter)} aria-label={t("inv.filter.status")}>
            {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
          </Select>
          <Select value={filters.locationId} onChange={(e) => setF("locationId", e.target.value)} aria-label={t("inv.filter.location")}>
            <option value="">{t("inv.filter.anyLocation")}</option>
            <option value="none">{t("inv.noLocation")}</option>
            {locations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
          </Select>
          {view === "grid" ? (
            <Select value={group} onChange={(e) => changeGroup(e.target.value as GroupBy)} aria-label={t("inv.group.label")}>
              {GROUP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
            </Select>
          ) : null}
          <div className="seg" role="group" aria-label={t("inv.view.label")}>
            <button type="button" aria-pressed={view === "grid"} aria-label={t("inv.view.grid")} onClick={() => changeView("grid")}><Icon name="grid" /></button>
            <button type="button" aria-pressed={view === "table"} aria-label={t("inv.view.table")} onClick={() => changeView("table")}><Icon name="list" /></button>
          </div>
        </div>

        {selecting ? (
          <div className="select-bar" role="group" aria-label={t("inv.select")}>
            <span className="count" aria-live="polite">{t("inv.select.count", { n: picked.size })}</span>
            <button type="button" className="btn ghost" onClick={() => setPicked(new Set(shown.map((s) => s.id)))}>{t("inv.select.all")}</button>
            <button type="button" className="btn ghost" disabled={picked.size === 0} onClick={() => setPicked(new Set())}>{t("inv.select.none")}</button>
            <button type="button" className="btn" disabled={picked.size === 0} onClick={() => setLabelling(true)}><Icon name="qr" />{t("inv.select.labels")}</button>
          </div>
        ) : null}

        {shown.length === 0 ? (
          <div className="empty">
            <strong>{t("inv.noResults")}</strong>
            <span>{t("inv.noResultsBody")}</span>
            {filtering ? <button type="button" className="btn ghost" onClick={() => setFilters({ q: "", material: "", status: "active", locationId: "" })}>{t("inv.clearFilters")}</button> : null}
          </div>
        ) : view === "grid" ? groups.map((g) => (
          <section key={g.key} className="shelf" aria-label={g.label || t("inv.title")}>
            {group !== "none" ? (
              <div className="shelf-head">
                <h2>{g.label}</h2>
                <span className="muted num">{g.spools.length} · {fmtKg(g.grams)}</span>
              </div>
            ) : null}
            <div className="spool-grid">
              {g.spools.map((s) => <SpoolCard key={s.id} spool={s} picking={selecting} picked={picked.has(s.id)} onOpen={() => (selecting ? togglePick(s.id) : setOpenId(s.id))} />)}
            </div>
          </section>
        )) : <SpoolTable spools={shown} sort={sort} onSort={sortBy} onOpen={selecting ? togglePick : setOpenId} picking={selecting} picked={picked} />}
      </>
    );
  }

  return (
    <>
      {header}
      {body}
      {openId ? <SpoolDrawer id={openId} locations={locations} onClose={closeDrawer} onChanged={reload} onDeleted={async () => { closeDrawer(); await reload(); }} /> : null}
      {labelling && pickedSpools.length > 0 ? <LabelDialog spools={pickedSpools} onClose={() => setLabelling(false)} /> : null}
      {managing ? <LocationsDialog locations={locations} onClose={() => setManaging(false)} onChanged={reload} /> : null}
    </>
  );
}

function SpoolTable({ spools, sort, onSort, onOpen, picking, picked }: { spools: Spool[]; sort: { key: SortKey; dir: "asc" | "desc" }; onSort: (k: SortKey) => void; onOpen: (id: string) => void; picking: boolean; picked: Set<string> }) {
  const th = (key: SortKey, label: Key, cls = "") => (
    <th className={cls} aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={sort.key === key ? "is-on" : undefined} onClick={() => onSort(key)}>
        {t(label)}{sort.key === key ? <Icon name={sort.dir === "asc" ? "arrowUp" : "arrowDown"} /> : null}
      </button>
    </th>
  );
  return (
    <div className="card table-wrap">
      <table className="inv-table">
        <thead>
          <tr>
            {picking ? <th aria-label={t("inv.select")} /> : null}
            <th aria-label={t("inv.table.art")} />
            {th("code", "inv.table.code")}
            <th>{t("inv.table.color")}</th>
            {th("material", "inv.table.material")}
            <th>{t("inv.table.place")}</th>
            <th>{t("inv.table.status")}</th>
            <th>{t("inv.table.level")}</th>
            {th("remaining", "inv.table.grams", "r")}
          </tr>
        </thead>
        <tbody>
          {spools.map((s) => {
            const f = s.filament;
            const low = s.status !== "empty" && s.percent < 15;
            return (
              <tr key={s.id} tabIndex={0} className={picked.has(s.id) ? "is-picked" : undefined} aria-selected={picking ? picked.has(s.id) : undefined} onClick={() => onOpen(s.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(s.id); }}>
                {picking ? <td><Pick code={s.code} /></td> : null}
                <td><SpoolArt colors={f.colors} finish={artFinish(f.finish, f.material)} fill={s.percent / 100} size={28} label={spoolLabel(s)} /></td>
                <td className="num small">{s.code}</td>
                <td><span className="tbl-name">{f.colorName}</span><span className="muted small tbl-sub">{[f.manufacturer.name, f.line].filter(Boolean).join(" · ")}</span></td>
                <td className="small">{f.material}</td>
                <td className="small"><PlaceLine spool={s} /></td>
                <td><StatusChip status={s.status} /></td>
                <td><Meter value={s.percent} warnBelow={15} label={t("inv.remaining")} /></td>
                <td className={`num r${low ? " warn-text" : ""}`}>{fmtGrams(s.remaining)}{s.needsWeighing ? <span className="chip warn tbl-weigh">{t("inv.needsWeighingShort")}</span> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
