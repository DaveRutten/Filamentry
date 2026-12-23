/** The tiles of the overview and how a user arranged them. The server keeps the layout as opaque JSON (`overviewLayout`). */

export const TILE_IDS = ["machine", "readouts", "low", "recent", "costs", "inbox", "material", "sealed"] as const;
export type TileId = (typeof TILE_IDS)[number];

export interface TileState { id: TileId; span: 1 | 2; visible: boolean }

/** Shape saved on the server. `v` lets a later version migrate. */
export interface SavedLayout { v: 1; tiles: TileState[] }

export const DEFAULT_LAYOUT: readonly TileState[] = [
  { id: "machine", span: 2, visible: true },
  { id: "readouts", span: 2, visible: true },
  { id: "low", span: 1, visible: true },
  { id: "recent", span: 1, visible: true },
  { id: "costs", span: 1, visible: true },
  { id: "inbox", span: 1, visible: true },
  { id: "material", span: 1, visible: false },
  { id: "sealed", span: 1, visible: false },
];

const isId = (v: unknown): v is TileId => typeof v === "string" && (TILE_IDS as readonly string[]).includes(v);
const fresh = (): TileState[] => DEFAULT_LAYOUT.map((t) => ({ ...t }));

/**
 * Makes any saved value into a complete layout: unknown tiles are dropped, duplicates ignored, bad fields fall back to the
 * default of that tile, and tiles the saved layout does not know (new in this version) are appended as the default says.
 */
export function mergeLayout(saved: unknown): TileState[] {
  const list = saved && typeof saved === "object" && Array.isArray((saved as { tiles?: unknown }).tiles) ? ((saved as { tiles: unknown[] }).tiles) : null;
  if (!list) return fresh();
  const out: TileState[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (!isId(r.id) || out.some((t) => t.id === r.id)) continue;
    const base = DEFAULT_LAYOUT.find((t) => t.id === r.id)!;
    out.push({ id: r.id, span: r.span === 1 || r.span === 2 ? r.span : base.span, visible: typeof r.visible === "boolean" ? r.visible : base.visible });
  }
  for (const base of DEFAULT_LAYOUT) if (!out.some((t) => t.id === base.id)) out.push({ ...base });
  return out;
}

export const serializeLayout = (tiles: readonly TileState[]): SavedLayout => ({ v: 1, tiles: tiles.map((t) => ({ id: t.id, span: t.span, visible: t.visible })) });

export function sameLayout(a: readonly TileState[], b: readonly TileState[]): boolean {
  return a.length === b.length && a.every((t, i) => t.id === b[i]!.id && t.span === b[i]!.span && t.visible === b[i]!.visible);
}

export const patchTile = (layout: readonly TileState[], id: TileId, patch: Partial<Pick<TileState, "span" | "visible">>): TileState[] =>
  layout.map((t) => (t.id === id ? { ...t, ...patch } : t));

/** Takes `from` out and puts it at the place of `to` (so dragging onto a tile swaps their order, down or up). */
export function moveTile(layout: readonly TileState[], from: TileId, to: TileId): TileState[] {
  const a = layout.findIndex((t) => t.id === from);
  const b = layout.findIndex((t) => t.id === to);
  if (a < 0 || b < 0 || a === b) return [...layout];
  const next = [...layout];
  const [item] = next.splice(a, 1);
  next.splice(b, 0, item!);
  return next;
}

/** One step up or down among the tiles that are shown. */
export function nudgeTile(layout: readonly TileState[], id: TileId, dir: -1 | 1): TileState[] {
  const shown = layout.filter((t) => t.visible);
  const i = shown.findIndex((t) => t.id === id);
  const target = shown[i + dir];
  return i < 0 || !target ? [...layout] : moveTile(layout, id, target.id);
}

/** Shows a hidden tile at the end of the shown ones. */
export function showTile(layout: readonly TileState[], id: TileId): TileState[] {
  const item = layout.find((t) => t.id === id);
  if (!item) return [...layout];
  const rest = layout.filter((t) => t.id !== id);
  const lastShown = rest.map((t) => t.visible).lastIndexOf(true);
  rest.splice(lastShown + 1, 0, { ...item, visible: true });
  return rest;
}

/**
 * Spans as drawn. In a two-column grid with dense packing, narrow tiles pair up in order, so an odd number of them leaves the
 * last one alone next to an empty cell. That one is drawn wide, so the grid never has a hole. The saved span is not changed.
 */
export function drawnSpans(shown: readonly TileState[]): Map<TileId, 1 | 2> {
  const spans = new Map<TileId, 1 | 2>(shown.map((t) => [t.id, t.span]));
  const narrow = shown.filter((t) => t.span === 1);
  if (narrow.length % 2 === 1) spans.set(narrow[narrow.length - 1]!.id, 2);
  return spans;
}
