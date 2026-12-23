import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import type { CatalogEntry } from "../imports/types";
import { CatalogSearch } from "./CatalogSearch";
import { SpoolArt } from "../components/SpoolArt";
import { Swatch } from "../components/Swatch";
import { useToast } from "../components/Toast";
import { fmtNumber, getCurrency } from "../format";
import { t, type Key } from "../i18n";
import { FINISHES, MATERIALS, artFinish, fmtGrams, normalizeHex, parseNumber, remainingFromPercent, toCents } from "./helpers";
import type { AmsCandidate, Filament, Finish, Location, Manufacturer, Spool } from "./types";

type Tab = "manual" | "ams";

interface Form {
  existingId: number | null;
  brand: string;
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  finish: Finish | "";
  netWeight: string;
  spoolWeight: string;
  bambuIdx: string;
  /** From the catalogue; empty when typed by hand. */
  density: string;
  diameter: string;
  count: string;
  remaining: string;
  locationId: string;
  purchaseDate: string;
  price: string;
  shop: string;
  orderNo: string;
  notes: string;
  rfidUuid: string;
  tagUid: string;
}

const EMPTY: Form = {
  existingId: null, brand: "", line: "", material: "PLA", colorName: "", colors: ["#d9d9d9"], finish: "", netWeight: "1000", spoolWeight: "", bambuIdx: "", density: "", diameter: "",
  count: "1", remaining: "", locationId: "", purchaseDate: "", price: "", shop: "", orderNo: "", notes: "", rfidUuid: "", tagUid: "",
};

interface Props {
  locations: Location[];
  onClose: () => void;
  /** Called with the new spools after saving. */
  onSaved: (spools: Spool[]) => Promise<void>;
  /** Opens an existing spool (used by "already in inventory"). */
  onOpenSpool: (id: string) => void;
  /** Start from this AMS slot (the form is prefilled from its tray). */
  candidate?: AmsCandidate | null;
  /** Which tab opens first. */
  initialTab?: Tab;
}

export function AddSpoolDialog({ locations, onClose, onSaved, onOpenSpool, candidate, initialTab = "manual" }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [filaments, setFilaments] = useState<Filament[] | null>(null);
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [mode, setMode] = useState<"existing" | "new">("new");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [search, setSearch] = useState("");
  const [f, setF] = useState<Form>(EMPTY);
  const [prefill, setPrefill] = useState<string | null>(null);
  const [fromCatalog, setFromCatalog] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([api.get<{ filaments: Filament[] }>("/api/filaments"), api.get<{ manufacturers: Manufacturer[] }>("/api/manufacturers")]).then(([a, b]) => {
      if (!alive) return;
      setFilaments(a.filaments);
      setManufacturers(b.manufacturers);
      if (a.filaments.length > 0 && !candidate) setMode("existing");
    }, () => { if (alive) setFilaments([]); });
    return () => { alive = false; };
  }, []);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const chosen = mode === "existing" && f.existingId !== null ? filaments?.find((x) => x.id === f.existingId) ?? null : null;

  const net = chosen ? chosen.netWeight : parseNumber(f.netWeight);
  const remaining = f.remaining.trim() === "" ? null : parseNumber(f.remaining);
  const count = f.rfidUuid ? 1 : (parseNumber(f.count) ?? 1);
  const brandMan = manufacturers.find((m) => m.name.toLowerCase() === f.brand.trim().toLowerCase());

  const preview = chosen
    ? { colors: chosen.colors, finish: artFinish(chosen.finish, chosen.material), brand: chosen.manufacturer.name }
    : { colors: f.colors.map((c) => normalizeHex(c) ?? "#d9d9d9"), finish: artFinish(f.finish || null, f.material), brand: f.brand };
  const fill = net && net > 0 ? Math.min(1, (remaining ?? net) / net) : 1;

  const problems: Key[] = [];
  if (mode === "existing" && !chosen) problems.push("inv.add.pickFilament");
  if (mode === "new") {
    if (!f.brand.trim()) problems.push("inv.add.needBrand");
    if (!f.material.trim()) problems.push("inv.add.needMaterial");
    if (!f.colorName.trim()) problems.push("inv.add.needColorName");
    if (!(net && net > 0)) problems.push("inv.add.needNet");
  }
  if (f.remaining.trim() !== "" && remaining === null) problems.push("inv.add.badRemaining");
  if (!Number.isInteger(count) || count < 1 || count > 50) problems.push("inv.add.badCount");
  if (f.price.trim() !== "" && toCents(f.price) === null) problems.push("inv.add.badPrice");
  if (f.spoolWeight.trim() !== "" && parseNumber(f.spoolWeight) === null) problems.push("inv.add.badSpoolWeight");

  const save = async () => {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      count,
      ...(remaining !== null ? { remaining } : {}),
      ...(f.locationId ? { locationId: Number(f.locationId) } : {}),
      ...(f.purchaseDate ? { purchaseDate: f.purchaseDate } : {}),
      ...(toCents(f.price) !== null ? { priceCents: toCents(f.price), currency: getCurrency() } : {}),
      ...(f.shop.trim() ? { shop: f.shop.trim() } : {}),
      ...(f.orderNo.trim() ? { orderNo: f.orderNo.trim() } : {}),
      ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      ...(f.rfidUuid ? { rfidUuid: f.rfidUuid } : {}),
      ...(f.tagUid ? { tagUid: f.tagUid } : {}),
    };
    if (chosen) body.filamentId = chosen.id;
    else {
      body.filament = {
        manufacturerName: f.brand.trim(),
        line: f.line.trim(),
        material: f.material.trim(),
        colorName: f.colorName.trim(),
        colors: f.colors.map((c) => normalizeHex(c) ?? "#d9d9d9"),
        finish: f.finish || null,
        ...(parseNumber(f.density) !== null ? { density: parseNumber(f.density) } : {}),
        ...(parseNumber(f.diameter) !== null ? { diameter: parseNumber(f.diameter) } : {}),
        netWeight: net,
        spoolWeight: parseNumber(f.spoolWeight),
        bambuIdx: f.bambuIdx.trim() || null,
      };
    }
    try {
      const r = await api.post<{ spools: Spool[] }>("/api/spools", body);
      toast(r.spools.length === 1 ? t("inv.add.done", { code: r.spools[0]!.code }) : t("inv.add.doneMany", { n: r.spools.length, first: r.spools[0]!.code, last: r.spools[r.spools.length - 1]!.code }));
      await onSaved(r.spools);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  /** Fill the new-filament fields from a catalogue entry; everything stays editable. */
  const useEntry = (e: CatalogEntry) => {
    setF((x) => ({
      ...x,
      brand: e.manufacturer,
      line: e.line,
      material: e.material,
      colorName: e.colorName,
      colors: e.colors.slice(0, 4),
      finish: e.finish ?? "",
      netWeight: String(e.netWeight),
      spoolWeight: e.spoolWeight === null ? "" : String(e.spoolWeight),
      density: e.density === null ? "" : String(e.density),
      diameter: String(e.diameter),
    }));
    setFromCatalog([e.manufacturer, e.line || e.material, e.colorName].join(" · "));
  };

  /** Prefill the manual form from an AMS slot. Bambu's own tags carry no colour name: the owner types it. */
  const useSlot = (c: AmsCandidate) => {
    const weight = c.netWeight ?? 1000;
    const left = remainingFromPercent(c.netWeight, c.remainPercent);
    setF({
      ...EMPTY,
      brand: c.rfid ? "Bambu Lab" : "",
      line: c.subBrands ?? "",
      material: c.trayType ?? "",
      colors: (c.colors.length ? c.colors : ["#d9d9d9"]).map((x) => normalizeHex(x) ?? "#d9d9d9").slice(0, 4),
      netWeight: String(weight),
      remaining: left === null ? "" : String(left),
      rfidUuid: c.trayUuid ?? "",
      tagUid: c.tagUid ?? "",
      bambuIdx: c.bambuIdx ?? "",
    });
    setMode("new");
    setPrefill(`${c.printerName} · ${c.label}`);
    setTab("manual");
  };

  useEffect(() => {
    if (candidate) useSlot(candidate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Dialog
      wide
      title={t("inv.add.title")}
      onClose={onClose}
      onSubmit={tab === "manual" ? () => { if (problems.length === 0 && !busy) void save(); } : undefined}
      foot={tab === "manual" ? (
        <>
          <button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" className="btn" disabled={busy || problems.length > 0}>{count > 1 ? t("inv.add.submitMany", { n: count }) : t("inv.add.submit")}</button>
        </>
      ) : <button type="button" className="btn ghost" onClick={onClose}>{t("common.close")}</button>}
    >
      <div className="tabs" role="tablist" aria-label={t("inv.add.title")}>
        <button type="button" role="tab" aria-selected={tab === "manual"} onClick={() => setTab("manual")}>{t("inv.add.tabManual")}</button>
        <button type="button" role="tab" aria-selected={tab === "ams"} onClick={() => setTab("ams")}>{t("inv.add.tabAms")}</button>
      </div>

      {tab === "ams" ? <AmsTab onUse={useSlot} onOpenSpool={(id) => { onClose(); onOpenSpool(id); }} /> : (
        <div className="add-grid">
          <div className="add-preview">
            <SpoolArt colors={preview.colors} finish={preview.finish} fill={fill} brand={preview.brand} size={150} label={t("inv.add.preview")} />
            <span className="muted small num">{fmtGrams(remaining ?? net ?? null)}{remaining === null ? ` · ${t("inv.add.new")}` : ""}</span>
          </div>

          <div className="stack add-form">
            {prefill ? <div className="notice" role="status"><Icon name="info" /><span>{t("inv.add.prefilled", { slot: prefill })}</span></div> : null}

            {filaments && filaments.length > 0 ? (
              <div className="seg" role="group" aria-label={t("inv.add.filament")}>
                <button type="button" aria-pressed={mode === "existing"} onClick={() => setMode("existing")}>{t("inv.add.existing")}</button>
                <button type="button" aria-pressed={mode === "new"} onClick={() => setMode("new")}>{t("inv.add.newFilament")}</button>
              </div>
            ) : null}

            {mode === "existing" && filaments ? (
              <FilamentPicker filaments={filaments} search={search} setSearch={setSearch} value={f.existingId} onPick={(id) => set("existingId", id)}
                onCatalog={() => { setCatalogQuery(search.trim()); setMode("new"); }} />
            ) : (
              <>
                <div className="field"><span>{t("cat.search")}</span>
                  <CatalogSearch onPick={useEntry} initial={catalogQuery} autoFocus={catalogQuery !== ""} />
                  {fromCatalog ? (
                    <span className="small muted">{t("cat.filled", { name: fromCatalog })}{parseNumber(f.density) !== null ? ` · ${t("cat.density", { d: f.density })}` : ""}</span>
                  ) : <span className="small muted">{t("cat.hint")}</span>}
                </div>
                <div className="form-grid">
                  <label className="field"><span>{t("inv.f.brand")}</span>
                    <input className="input" list="add-brands" value={f.brand} maxLength={80} autoComplete="off" onChange={(e) => set("brand", e.target.value)} />
                    <datalist id="add-brands">{manufacturers.map((m) => <option key={m.id} value={m.name} />)}</datalist>
                  </label>
                  <label className="field"><span>{t("inv.f.line")}</span>
                    <input className="input" value={f.line} maxLength={80} placeholder="PLA Basic" onChange={(e) => set("line", e.target.value)} />
                  </label>
                  <label className="field"><span>{t("inv.f.material")}</span>
                    <input className="input" list="add-materials" value={f.material} maxLength={40} autoComplete="off" onChange={(e) => set("material", e.target.value)} />
                    <datalist id="add-materials">{MATERIALS.map((m) => <option key={m} value={m} />)}</datalist>
                  </label>
                  <div className="field"><span>{t("inv.f.finish")}</span>
                    <Select value={f.finish} onChange={(e) => set("finish", e.target.value as Finish | "")} aria-label={t("inv.f.finish")}>
                      <option value="">{t("inv.finish.auto")}</option>
                      {FINISHES.map((x) => <option key={x} value={x}>{t(`inv.finish.${x}` as Key)}</option>)}
                    </Select>
                  </div>
                </div>
                <label className="field"><span>{t("inv.f.colorName")}</span>
                  <input className="input" value={f.colorName} maxLength={80} placeholder="Cobalt Blue" onChange={(e) => set("colorName", e.target.value)} />
                </label>
                <div className="field"><span id="colors-l">{t("inv.f.colors")}</span>
                  <div className="color-row" role="group" aria-labelledby="colors-l">
                    {f.colors.map((c, i) => (
                      <span key={i} className="color-pick">
                        <input type="color" value={normalizeHex(c) ?? "#d9d9d9"} aria-label={t("inv.f.colorN", { n: i + 1 })} onChange={(e) => set("colors", f.colors.map((x, j) => (j === i ? e.target.value : x)))} />
                        {f.colors.length > 1 ? <button type="button" className="btn icon quiet" aria-label={t("inv.f.removeColor")} onClick={() => set("colors", f.colors.filter((_, j) => j !== i))}><Icon name="x" /></button> : null}
                      </span>
                    ))}
                    {f.colors.length < 4 ? <button type="button" className="btn ghost" onClick={() => set("colors", [...f.colors, f.colors[f.colors.length - 1] ?? "#d9d9d9"])}><Icon name="plus" />{t("inv.f.addColor")}</button> : null}
                  </div>
                  {f.colors.length > 1 ? <span className="small muted">{t("inv.f.multiHint")}</span> : null}
                </div>
                <div className="form-grid">
                  <label className="field"><span>{t("inv.f.netWeight")}</span>
                    <input className="input mono" list="add-net" inputMode="decimal" value={f.netWeight} onChange={(e) => set("netWeight", e.target.value)} />
                    <datalist id="add-net">{[250, 500, 750, 1000, 2000, 3000].map((n) => <option key={n} value={n} />)}</datalist>
                  </label>
                  <label className="field"><span>{t("inv.f.spoolWeight")}</span>
                    <input className="input mono" inputMode="decimal" value={f.spoolWeight} placeholder={t("inv.f.spoolWeightPh", { g: brandMan?.emptySpoolWeight ?? 250 })} onChange={(e) => set("spoolWeight", e.target.value)} />
                  </label>
                </div>
              </>
            )}

            <h3 className="eyebrow block-title">{t("inv.add.spoolsTitle")}</h3>
            <div className="form-grid">
              <label className="field"><span>{t("inv.f.count")}</span>
                <input className="input mono" inputMode="numeric" value={f.rfidUuid ? "1" : f.count} disabled={Boolean(f.rfidUuid)} onChange={(e) => set("count", e.target.value)} />
              </label>
              <label className="field"><span>{t("inv.f.remaining")}</span>
                <input className="input mono" inputMode="decimal" value={f.remaining} placeholder={t("inv.f.remainingPh")} onChange={(e) => set("remaining", e.target.value)} />
              </label>
              <div className="field"><span>{t("inv.f.location")}</span>
                <Select value={f.locationId} onChange={(e) => set("locationId", e.target.value)} aria-label={t("inv.f.location")}>
                  <option value="">{t("inv.noLocation")}</option>
                  {locations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
                </Select>
              </div>
              <label className="field"><span>{t("inv.f.purchaseDate")}</span>
                <input className="input" type="date" value={f.purchaseDate} onChange={(e) => set("purchaseDate", e.target.value)} />
              </label>
              <label className="field"><span>{t("inv.f.price", { currency: getCurrency() })}</span>
                <input className="input mono" inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} />
              </label>
              <label className="field"><span>{t("inv.f.shop")}</span>
                <input className="input" value={f.shop} maxLength={120} onChange={(e) => set("shop", e.target.value)} />
              </label>
              <label className="field"><span>{t("inv.f.orderNo")}</span>
                <input className="input mono" value={f.orderNo} maxLength={80} onChange={(e) => set("orderNo", e.target.value)} />
              </label>
            </div>
            <label className="field"><span>{t("inv.f.notes")}</span>
              <textarea className="textarea" value={f.notes} maxLength={2000} onChange={(e) => set("notes", e.target.value)} />
            </label>
            {f.rfidUuid ? <p className="small muted">{t("inv.add.rfidNote")}</p> : null}
            {problems.length > 0 && (f.colorName || f.brand || f.existingId !== null) ? <p className="small muted" role="status">{t(problems[0]!)}</p> : null}
            {error ? <div className="notice warn" role="alert">{error}</div> : null}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function FilamentPicker({ filaments, search, setSearch, value, onPick, onCatalog }: { filaments: Filament[]; search: string; setSearch: (s: string) => void; value: number | null; onPick: (id: number) => void; onCatalog: () => void }) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = useMemo(
    () => filaments.filter((x) => { const hay = `${x.manufacturer.name} ${x.line} ${x.material} ${x.colorName}`.toLowerCase(); return words.every((w) => hay.includes(w)); }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filaments, search],
  );
  return (
    <div className="stack tight">
      <label className="field"><span>{t("inv.add.searchFilament")}</span>
        <input className="input" type="search" value={search} autoFocus onChange={(e) => setSearch(e.target.value)} />
      </label>
      <ul className="picker" role="listbox" aria-label={t("inv.add.filament")}>
        {list.map((x) => (
          <li key={x.id} role="option" aria-selected={x.id === value}>
            <button type="button" className={x.id === value ? "is-on" : undefined} onClick={() => onPick(x.id)}>
              <Swatch color={x.colors[0] ?? null} cols={x.colors} label={x.colorName} />
              <span className="picker-text">
                <span className="picker-name">{x.colorName}</span>
                <span className="muted small">{[x.manufacturer.name, x.line].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="chip">{x.material}</span>
              <span className="num small muted">{fmtGrams(x.netWeight)}</span>
            </button>
          </li>
        ))}
        {list.length === 0 ? <li className="muted small picker-none">{t("inv.add.noFilament")}</li> : null}
      </ul>
      {/* Your own filaments are searched here; anything else is in the catalogue under "New filament". */}
      <button type="button" className={`btn ${list.length === 0 && search.trim() ? "" : "quiet "}picker-catalog`} onClick={onCatalog}>
        <Icon name="search" />{search.trim() ? t("inv.add.searchCatalogFor", { q: search.trim() }) : t("inv.add.searchCatalog")}
      </button>
    </div>
  );
}

function AmsTab({ onUse, onOpenSpool }: { onUse: (c: AmsCandidate) => void; onOpenSpool: (id: string) => void }) {
  const [list, setList] = useState<AmsCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ candidates: AmsCandidate[] }>("/api/inventory/ams-candidates").then((r) => { if (alive) setList(r.candidates); }, (e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  if (error) return <div className="notice warn" role="alert">{error}</div>;
  if (!list) return <p className="muted" role="status">{t("app.loading")}</p>;
  if (list.length === 0) {
    return (
      <div className="empty">
        <strong>{t("inv.ams.emptyTitle")}</strong>
        <span>{t("inv.ams.emptyBody")}</span>
        <a className="btn ghost" href="#/printers">{t("nav.printers")}</a>
      </div>
    );
  }
  return (
    <div className="stack">
      <p className="muted small measure">{t("inv.ams.lede")}</p>
      <ul className="ams-list">
        {list.map((c) => (
          <li key={`${c.printerId}-${c.label}`} className="ams-item">
            <Swatch color={c.color} cols={c.colors} label={c.color ?? ""} />
            <span className="ams-item-body">
              <span className="row tight-row"><span className="code">{c.label}</span><span className="muted small">{c.printerName}</span></span>
              <span className="ams-item-name">{[c.subBrands, c.trayType].filter(Boolean).join(" · ") || "–"}</span>
              <span className="muted small num">
                {c.netWeight !== null ? fmtGrams(c.netWeight) : t("inv.ams.weightUnknown")}
                {c.remainPercent !== null ? ` · ${fmtNumber(c.remainPercent, { maximumFractionDigits: 0 })} %` : ""}
                {c.rfid ? ` · ${t("printers.ams.rfidYes")}` : ""}
              </span>
            </span>
            {c.matchedSpoolId
              ? <button type="button" className="btn ghost" onClick={() => onOpenSpool(c.matchedSpoolId!)}>{t("inv.ams.matched")}</button>
              : <button type="button" className="btn" onClick={() => onUse(c)}>{t("inv.ams.use")}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
