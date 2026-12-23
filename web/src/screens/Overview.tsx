import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { fmtNumber } from "../format";
import { t, type Key } from "../i18n";
import { useInventory } from "../inventory/useInventory";
import { DEFAULT_LAYOUT, drawnSpans, mergeLayout, moveTile, nudgeTile, patchTile, sameLayout, serializeLayout, showTile, type TileId, type TileState } from "../overview/layout";
import { CostsTile, InboxTile, LowTile, MachineTile, MaterialTile, ReadoutsTile, RecentTile, SealedTile } from "../overview/tiles";
import { useOverviewData } from "../overview/useOverviewData";
import { usePrefs } from "../prefs";
import type { PrinterEntry } from "../store";
import { useDismiss } from "../shell/useDismiss";

const SAVE_DELAY_MS = 600;
const name = (id: TileId) => t(`ov.tile.${id}` as Key);
const about = (id: TileId) => t(`ov.tile.${id}.about` as Key);

interface Props { printers: PrinterEntry[]; printersLoaded: boolean }

/** The start page: tiles with real figures, arranged by the user (hide, show, wide or narrow, order), saved on the server. */
export function OverviewScreen({ printers, printersLoaded }: Props) {
  const toast = useToast();
  const { prefs, loaded: prefsLoaded, update } = usePrefs();
  const { spools, summary } = useInventory();
  const data = useOverviewData();

  // ---- layout: local while arranging, saved a moment after the last change ----
  const [layout, setLayout] = useState<TileState[] | null>(null);
  const [edit, setEdit] = useState(false);
  const saved = useRef<TileState[] | null>(null);
  const latest = useRef<TileState[] | null>(null);
  const timer = useRef<number | undefined>(undefined);
  latest.current = layout;

  useEffect(() => {
    if (!prefsLoaded || layout !== null) return;
    const first = mergeLayout(prefs.overviewLayout);
    saved.current = first;
    setLayout(first);
  }, [prefsLoaded, prefs.overviewLayout, layout]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const l = latest.current;
    if (!l || (saved.current && sameLayout(l, saved.current))) return;
    saved.current = l;
    update({ overviewLayout: serializeLayout(l) }).catch(() => toast(t("ov.saveFailed")));
  }, [update, toast]);

  useEffect(() => {
    if (!layout || !saved.current || sameLayout(layout, saved.current)) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [layout, flush]);
  // Leaving the page (or the tab) must not lose the last change.
  useEffect(() => {
    const onHide = () => { if (timer.current !== undefined) flush(); };
    addEventListener("pagehide", onHide);
    return () => { removeEventListener("pagehide", onHide); if (timer.current !== undefined) flush(); };
  }, [flush]);

  const change = (fn: (l: TileState[]) => TileState[]) => setLayout((l) => (l ? fn(l) : l));
  const done = () => { flush(); setEdit(false); };

  // ---- dragging (pointer events: mouse, pen and touch) ----
  const [drag, setDrag] = useState<TileId | null>(null);
  const [over, setOver] = useState<TileId | null>(null);
  const onGripDown = (id: TileId) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag(id);
    setOver(null);
  };
  const onGripMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-tile]");
    setOver((hit?.dataset.tile as TileId | undefined) ?? null);
    // Near the top or bottom edge the page scrolls along.
    const edge = 90;
    if (e.clientY < edge) window.scrollBy(0, -14);
    else if (e.clientY > window.innerHeight - edge - 70) window.scrollBy(0, 14);
  };
  const endDrag = (commit: boolean) => {
    if (commit && drag && over && over !== drag) change((l) => moveTile(l, drag, over));
    setDrag(null);
    setOver(null);
  };

  // ---- the add list in the bar ----
  const [adding, setAdding] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  useDismiss(adding, barRef, () => setAdding(false), addBtn);
  useEffect(() => { if (!edit) setAdding(false); }, [edit]);

  const shown = useMemo(() => (layout ?? []).filter((x) => x.visible), [layout]);
  const hidden = useMemo(() => (layout ?? []).filter((x) => !x.visible), [layout]);
  const spans = useMemo(() => drawnSpans(shown), [shown]);

  const body = (id: TileId) => {
    switch (id) {
      case "machine": return <MachineTile printers={printers} loaded={printersLoaded} recent={data.recent} />;
      case "readouts": return <ReadoutsTile summary={summary} costs={data.costs} />;
      case "low": return <LowTile spools={spools} grams={prefs.lowStockGrams} />;
      case "recent": return <RecentTile prints={data.recent} />;
      case "costs": return <CostsTile costs={data.costs} />;
      case "inbox": return <InboxTile imports={data.imports} />;
      case "material": return <MaterialTile spools={spools} />;
      case "sealed": return <SealedTile spools={spools} />;
    }
  };

  const lede = summary
    ? t(summary.activeSpools === 1 ? "ov.lede.one" : "ov.lede", { n: fmtNumber(summary.activeSpools, { maximumFractionDigits: 0 }), kg: fmtNumber(summary.totalRemainingKg, { maximumFractionDigits: 1 }) })
    : "\u00a0";

  return (
    <>
      <header className="head-row ov-head">
        <div>
          <h1 className="page-title">{t("ov.title")}</h1>
          <p className="lede">{lede}</p>
        </div>
        <div className="ov-head-end">
          {data.failed ? <span className="chip warn" role="status">{t("ov.loadFailed")}</span> : null}
          {!edit && layout ? <button type="button" className="btn ghost" onClick={() => setEdit(true)}><Icon name="sliders" />{t("ov.customise")}</button> : null}
        </div>
      </header>


      {layout ? (
        <div className="ov-wrap">
        <div className={`ov-board${edit ? " is-edit" : ""}${drag ? " is-dragging" : ""}`}>
          {shown.map((tile, i) => {
            const wide = spans.get(tile.id) === 2;
            return (
              <div key={tile.id} data-tile={tile.id} className={`ov-tile${wide ? " is-wide" : ""}${drag === tile.id ? " is-drag" : ""}${over === tile.id && drag !== tile.id ? " is-over" : ""}`}>
                {edit ? (
                  <div className="ov-tile-bar">
                    <span className="ov-grip" role="button" tabIndex={-1} aria-label={t("ov.drag")} title={t("ov.drag")}
                      onPointerDown={onGripDown(tile.id)} onPointerMove={onGripMove} onPointerUp={() => endDrag(true)} onPointerCancel={() => endDrag(false)}>
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><circle cx="5.5" cy="3.5" r="1.2" /><circle cx="10.5" cy="3.5" r="1.2" /><circle cx="5.5" cy="8" r="1.2" /><circle cx="10.5" cy="8" r="1.2" /><circle cx="5.5" cy="12.5" r="1.2" /><circle cx="10.5" cy="12.5" r="1.2" /></svg>
                    </span>
                    <strong className="ov-tile-name">{name(tile.id)}</strong>
                    <div className="ov-tools">
                      <button type="button" className="ov-tool is-icon" onClick={() => change((l) => nudgeTile(l, tile.id, -1))} disabled={i === 0} aria-label={t("ov.up")} title={t("ov.up")}><Icon name="arrowUp" /></button>
                      <button type="button" className="ov-tool is-icon" onClick={() => change((l) => nudgeTile(l, tile.id, 1))} disabled={i === shown.length - 1} aria-label={t("ov.down")} title={t("ov.down")}><Icon name="arrowDown" /></button>
                      <div className="seg ov-span" role="group" aria-label={t("ov.width")}>
                        <button type="button" aria-pressed={tile.span === 1} onClick={() => change((l) => patchTile(l, tile.id, { span: 1 }))}>{t("ov.narrow")}</button>
                        <button type="button" aria-pressed={tile.span === 2} onClick={() => change((l) => patchTile(l, tile.id, { span: 2 }))}>{t("ov.wide")}</button>
                      </div>
                      <button type="button" className="ov-tool" onClick={() => change((l) => patchTile(l, tile.id, { visible: false }))}>{t("ov.hide")}</button>
                    </div>
                  </div>
                ) : null}
                <div className="ov-tile-body" inert={edit ? true : undefined}>{body(tile.id)}</div>
              </div>
            );
          })}
        </div>
        </div>
      ) : null}

      {edit ? (
        <div className="ov-bar" ref={barRef} role="toolbar" aria-label={t("ov.editTitle")}>
          {adding ? (
            <div className="ov-addlist" role="menu" aria-label={t("ov.add")}>
              {hidden.length === 0 ? <p className="muted small ov-addnone">{t("ov.addNone")}</p> : hidden.map((x) => (
                <button key={x.id} type="button" role="menuitem" className="ov-additem" onClick={() => { change((l) => showTile(l, x.id)); if (hidden.length === 1) setAdding(false); }}>
                  <strong>+ {name(x.id)}</strong>
                  <span>{about(x.id)}</span>
                </button>
              ))}
            </div>
          ) : null}
          <span className="ov-bar-title">{t("ov.editTitle")}</span>
          <span className="ov-bar-hint">{t("ov.editHint")}</span>
          <button ref={addBtn} type="button" className="ov-bar-btn" aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>{hidden.length ? t("ov.addCount", { n: hidden.length }) : t("ov.add")}</button>
          <button type="button" className="ov-bar-btn" onClick={() => change(() => DEFAULT_LAYOUT.map((x) => ({ ...x })))}><span className="ov-long">{t("ov.reset")}</span><span className="ov-short">{t("ov.resetShort")}</span></button>
          <button type="button" className="ov-bar-btn is-primary" onClick={done}>{t("ov.done")}</button>
        </div>
      ) : null}
    </>
  );
}
