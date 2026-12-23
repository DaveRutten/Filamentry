import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHashId } from "../shell/deeplink";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { useToast } from "../components/Toast";
import { fmtDateTime } from "../format";
import { t, type Key } from "../i18n";
import { isSelectable, spoolsToAdd } from "../imports/helpers";
import { announceSpoolsChanged, IMPORTS_CHANGED } from "../shell/data";
import { LineCard } from "../imports/LineCard";
import { LineEditDialog } from "../imports/LineEditDialog";
import { MatchDialog } from "../imports/MatchDialog";
import { StartImport } from "../imports/StartImport";
import type { CatalogStatus, ConfirmResult, ImportLine, ImportSummary, LinePatch } from "../imports/types";
import type { Location } from "../inventory/types";

export function ImportScreen() {
  const [deepId, clearDeep] = useHashId("import");
  const [openId, setOpenId] = useState<string | null>(deepId);
  const prevDeep = useRef<string | null>(null);
  useEffect(() => {
    if (deepId) setOpenId(deepId);
    else if (prevDeep.current) setOpenId(null);
    prevDeep.current = deepId;
  }, [deepId]);
  const [list, setList] = useState<ImportSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const reload = useCallback(async () => {
    try {
      setList((await api.get<{ imports: ImportSummary[] }>("/api/imports")).imports);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (openId) return <Inbox id={openId} onBack={() => { setOpenId(null); clearDeep(); void reload(); }} />;

  const open = (list ?? []).filter((i) => i.status === "open");
  const earlier = (list ?? []).filter((i) => i.status !== "open");
  return (
    <>
      <header>
        <h1 className="page-title">{t("imp.title")}</h1>
        <p className="lede">{t("imp.lede")}</p>
      </header>
      <StartImport
        onCreated={(s) => {
          if (s.ignored > 0) toast(t("imp.ignored", { n: s.ignored }));
          setOpenId(s.id);
        }}
      />
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      {list === null && !error ? <p className="muted" role="status">{t("app.loading")}</p> : null}
      {list !== null && list.length === 0 ? (
        <div className="empty">
          <strong>{t("imp.empty.title")}</strong>
          <span className="measure">{t("imp.empty.body")}</span>
        </div>
      ) : null}
      {open.length > 0 ? <ImportList title={t("imp.list.open")} items={open} onOpen={setOpenId} /> : null}
      {earlier.length > 0 ? <ImportList title={t("imp.list.earlier")} items={earlier} onOpen={setOpenId} /> : null}
      <CatalogCard />
    </>
  );
}

const KIND_KEY: Record<ImportSummary["kind"], Key> = { text: "imp.kind.text", csv: "imp.kind.csv", spoolman: "imp.kind.spoolman" };
const STATUS_KEY: Record<ImportSummary["status"], Key> = { open: "imp.status.open", done: "imp.status.done", discarded: "imp.status.discarded" };

function ImportList({ title, items, onOpen }: { title: string; items: ImportSummary[]; onOpen: (id: string) => void }) {
  return (
    <section className="stack tight" aria-label={title}>
      <h2 className="panel-title">{title}</h2>
      <ul className="imp-list">
        {items.map((i) => (
          <li key={i.id}>
            <button type="button" className="card is-lift imp-item" onClick={() => onOpen(i.id)}>
              <span className="imp-item-main">
                <span className="imp-name">{t(KIND_KEY[i.kind])}{i.label ? ` · ${i.label}` : ""}</span>
                <span className="muted small">{fmtDateTime(i.createdAt)}</span>
              </span>
              <span className="muted small imp-item-counts">{t("imp.counts", { draft: i.counts.draft, confirmed: i.counts.confirmed, discarded: i.counts.discarded })}</span>
              <span className={`chip${i.status === "open" ? " new" : i.status === "done" ? " ok" : ""}`}>{t(STATUS_KEY[i.status])}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CatalogCard() {
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { api.get<CatalogStatus>("/api/catalog/status").then(setStatus, () => undefined); }, []);
  const update = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await api.post<CatalogStatus>("/api/catalog/update");
      setStatus(s);
      toast(t("cat.updated", { n: s.entries }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card stack tight cat-card" aria-label={t("cat.title")}>
      <h2 className="panel-title">{t("cat.title")}</h2>
      <p className="small muted measure">
        {status ? t("cat.body", { n: status.entries, m: status.manufacturers, date: fmtDateTime(status.fetchedAt) }) : t("app.loading")}
      </p>
      <p className="small muted measure">{t("cat.attribution")}</p>
      <div className="row">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void update()}><Icon name="refresh" />{busy ? t("imp.busy") : t("cat.update")}</button>
        <a className="btn quiet" href="https://github.com/Donkie/SpoolmanDB" target="_blank" rel="noreferrer">SpoolmanDB</a>
      </div>
      {error ? <div className="notice warn" role="alert">{error}</div> : null}
    </section>
  );
}

function Inbox({ id, onBack }: { id: string; onBack: () => void }) {
  const toast = useToast();
  const [imp, setImp] = useState<ImportSummary | null>(null);
  const [lines, setLines] = useState<ImportLine[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [defaultLoc, setDefaultLoc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ lineId: string; error: string }[]>([]);
  const [matching, setMatching] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async (first = false) => {
    try {
      const [d, l] = await Promise.all([
        api.get<{ import: ImportSummary; lines: ImportLine[] }>(`/api/imports/${id}`),
        api.get<{ locations: Location[] }>("/api/locations"),
      ]);
      setImp(d.import);
      setLines(d.lines);
      setLocations(l.locations);
      if (first) setSelected(new Set(d.lines.filter((x) => isSelectable(x) && x.confidence === "sure").map((x) => x.id)));
      setError(null);
      dispatchEvent(new Event(IMPORTS_CHANGED));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, [id]);
  useEffect(() => { void load(true); }, [load]);

  const patch = async (lineId: string, p: LinePatch) => {
    setBusy(true);
    try {
      const updated = await api.patch<ImportLine>(`/api/imports/${id}/lines/${lineId}`, p);
      setLines((ls) => ls.map((x) => (x.id === lineId ? updated : x)));
      setSelected((s) => {
        const n = new Set(s);
        if (!isSelectable(updated)) n.delete(lineId);
        else if (p.matchFilamentId !== undefined || p.catalogId !== undefined || (p.data && p.data.colors !== undefined)) n.add(lineId);
        return n;
      });
      setImp((await api.get<{ import: ImportSummary }>(`/api/imports/${id}`)).import);
      dispatchEvent(new Event(IMPORTS_CHANGED));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const drafts = lines.filter((l) => l.status === "draft");
  const selectable = drafts.filter(isSelectable);
  const toAdd = spoolsToAdd(lines, selected);
  const allOn = selectable.length > 0 && selectable.every((l) => selected.has(l.id));

  const add = async () => {
    const ids = lines.filter((l) => selected.has(l.id) && isSelectable(l)).map((l) => l.id);
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<ConfirmResult>(`/api/imports/${id}/confirm`, { lineIds: ids, ...(defaultLoc ? { locationId: Number(defaultLoc) } : {}) });
      setFailed(r.failed);
      if (r.created.length > 0) toast(t("imp.confirm.done", { n: r.created.length, first: r.created[0]!.code, last: r.created[r.created.length - 1]!.code }));
      setSelected(new Set());
      if (r.created.length > 0) void announceSpoolsChanged();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await api.post(`/api/imports/${id}/discard`);
      dispatchEvent(new Event(IMPORTS_CHANGED));
      onBack();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const matchLine = useMemo(() => lines.find((l) => l.id === matching) ?? null, [lines, matching]);
  const editLine = useMemo(() => lines.find((l) => l.id === editing) ?? null, [lines, editing]);
  const closed = imp?.status === "discarded";

  return (
    <>
      <header className="head-row">
        <div>
          <button type="button" className="btn quiet back-btn" onClick={onBack}><Icon name="arrowLeft" />{t("imp.back")}</button>
          <h1 className="page-title">{imp ? `${t(KIND_KEY[imp.kind])}${imp.label ? ` · ${imp.label}` : ""}` : t("imp.title")}</h1>
          <p className="lede">{imp ? `${fmtDateTime(imp.createdAt)} · ${t("imp.counts", { draft: imp.counts.draft, confirmed: imp.counts.confirmed, discarded: imp.counts.discarded })}` : ""}</p>
        </div>
        {imp && imp.status === "open" ? (
          confirmDiscard ? (
            <div className="row">
              <span className="small muted">{t("imp.discard.ask")}</span>
              <button type="button" className="btn ghost danger" disabled={busy} onClick={() => void discard()}>{t("imp.discard.yes")}</button>
              <button type="button" className="btn ghost" onClick={() => setConfirmDiscard(false)}>{t("common.cancel")}</button>
            </div>
          ) : <button type="button" className="btn ghost" onClick={() => setConfirmDiscard(true)}><Icon name="trash" />{t("imp.discard")}</button>
        ) : null}
      </header>

      {error ? <div className="notice warn" role="alert">{error}</div> : null}
      {imp && imp.ignored > 0 ? <div className="notice" role="status"><Icon name="info" /><span>{t("imp.ignored", { n: imp.ignored })}</span></div> : null}
      {imp?.note ? <div className="notice" role="status"><Icon name="info" /><span>{imp.note}</span></div> : null}
      {failed.length > 0 ? (
        <div className="notice warn" role="alert">
          <Icon name="info" />
          <span>{t("imp.confirm.failed", { n: failed.length })}: {failed.map((f) => f.error).join("; ")}</span>
        </div>
      ) : null}

      {!loaded ? <p className="muted" role="status">{t("app.loading")}</p> : null}

      {loaded && lines.length > 0 ? (
        <>
          {drafts.length > 0 ? (
            <div className="card imp-bar">
              <label className="imp-all"><input type="checkbox" className="check" checked={allOn} disabled={selectable.length === 0 || busy} onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((l) => l.id)) : new Set())} />{t("imp.sel.all", { n: selectable.length })}</label>
              <div className="imp-bar-loc">
                <Select value={defaultLoc} onChange={(e) => setDefaultLoc(e.target.value)} aria-label={t("imp.loc.default")}>
                  <option value="">{t("imp.loc.defaultNone")}</option>
                  {locations.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
                </Select>
              </div>
              <button type="button" className="btn" disabled={busy || toAdd === 0 || closed} onClick={() => void add()}>
                <Icon name="plus" />{toAdd === 0 ? t("imp.add.none") : toAdd === 1 ? t("imp.add.one") : t("imp.add.many", { n: toAdd })}
              </button>
            </div>
          ) : (
            <div className="empty">
              <strong>{t("imp.allDone.title")}</strong>
              <span className="measure">{t("imp.allDone.body")}</span>
              <a className="btn" href="#/inventory">{t("nav.inventory")}</a>
            </div>
          )}
          <ul className="imp-lines">
            {lines.map((l) => (
              <LineCard
                key={l.id}
                line={l}
                locations={locations}
                selected={selected.has(l.id)}
                busy={busy}
                onSelect={(on) => setSelected((s) => { const n = new Set(s); if (on) n.add(l.id); else n.delete(l.id); return n; })}
                onPatch={(p) => void patch(l.id, p)}
                onMatch={() => setMatching(l.id)}
                onEdit={() => setEditing(l.id)}
              />
            ))}
          </ul>
        </>
      ) : null}

      {matchLine ? <MatchDialog importId={id} line={matchLine} onClose={() => setMatching(null)} onPick={(p) => { setMatching(null); void patch(matchLine.id, p); }} /> : null}
      {editLine ? <LineEditDialog line={editLine} onClose={() => setEditing(null)} onSave={(p) => { setEditing(null); void patch(editLine.id, p); }} /> : null}
    </>
  );
}
