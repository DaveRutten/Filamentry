import { qrMatrix, type QrMatrix } from "./qr";
import { spoolUrl } from "./link";

/**
 * Label geometry. Everything is measured in printer dots at the format's own resolution (180 dpi for TZe tape,
 * 300 dpi for stickers and paper), so the QR modules are whole dots and a PNG is exactly as many pixels as the label has dots.
 */

export type FormatId = "tape9" | "tape12" | "tape18" | "tape24" | "dk62x29" | "a4";
export const FORMAT_IDS: FormatId[] = ["tape9", "tape12", "tape18", "tape24", "dk62x29", "a4"];

export interface FormatSpec {
  id: FormatId;
  kind: "tape" | "sticker" | "sheet";
  dpi: number;
  /** Tape: width of the tape in mm. */
  tapeMm?: number;
  /** Tape: printable height in dots across the tape (a little less than the tape is wide). */
  heightDots?: number;
  /** Sticker and sheet: size in mm. */
  widthMm?: number;
  heightMm?: number;
  ecc: "L" | "M";
}

// Printable heights follow the raster widths Brother documents for P-touch printers (to verify per tape and model).
export const FORMATS: Record<FormatId, FormatSpec> = {
  tape9: { id: "tape9", kind: "tape", dpi: 180, tapeMm: 9, heightDots: 50, ecc: "L" },
  tape12: { id: "tape12", kind: "tape", dpi: 180, tapeMm: 12, heightDots: 70, ecc: "L" },
  tape18: { id: "tape18", kind: "tape", dpi: 180, tapeMm: 18, heightDots: 112, ecc: "M" },
  tape24: { id: "tape24", kind: "tape", dpi: 180, tapeMm: 24, heightDots: 128, ecc: "M" },
  dk62x29: { id: "dk62x29", kind: "sticker", dpi: 300, widthMm: 62, heightMm: 29, ecc: "M" },
  a4: { id: "a4", kind: "sheet", dpi: 300, widthMm: 210, heightMm: 297, ecc: "M" },
};

export const A4_COLUMNS = 3;
export const A4_ROWS = 9;
/** A sheet is tiled with sticker-size cells, so one design serves both. */
const CELL: FormatSpec = FORMATS.dk62x29;
const QUIET = 2;
/** Below this module size (mm) a phone camera struggles. */
export const MIN_MODULE_MM = 0.17;

export const mmToDots = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
export const dotsToMm = (dots: number, dpi: number) => (dots / dpi) * 25.4;

export interface LabelData {
  code: string;
  brand: string;
  line: string;
  colorName: string;
  /** 1..4 "#rrggbb". */
  colors: string[];
  material: string;
  /** Grams on a full spool. */
  netWeight: number;
  /** Filament diameter in mm, for the "1,75" in the mark. */
  diameter: number;
}

export interface LabelOptions {
  baseUrl: string;
  /** The browser's origin, used when no base URL is set. */
  origin: string;
  /** Tape labels in a batch share one length. */
  minWidth?: number;
}

export type Item =
  | { t: "text"; x: number; y: number; size: number; family: "mono" | "sans"; weight: 500 | 600; text: string }
  | { t: "swatch"; x: number; y: number; size: number; colors: string[] }
  | { t: "mark"; x: number; y: number; w: number; h: number; size: number; left: string; right: string; dividerX: number };

export interface LabelLayout {
  width: number;
  height: number;
  url: string;
  qr: { x: number; y: number; mod: number; quiet: number; matrix: QrMatrix; size: number };
  /** Width of one QR module in mm. */
  moduleMm: number;
  items: Item[];
}

// ---- text measuring (rough: IBM Plex, with a little safety) ----

const NARROW = new Set("iljtfI.,:;'|!()[]/ \u00b7".split(""));
const WIDE = new Set("mwMW@%".split(""));

/** Width in dots. Plex Mono advances 0.6 em; Plex Sans is estimated per character class. */
export function textWidth(text: string, size: number, family: "mono" | "sans"): number {
  if (family === "mono") return text.length * 0.6 * size;
  let em = 0;
  for (const ch of text) em += NARROW.has(ch) ? 0.3 : WIDE.has(ch) ? 0.84 : ch >= "A" && ch <= "Z" ? 0.66 : ch >= "0" && ch <= "9" ? 0.58 : 0.54;
  return em * size * 1.04;
}

/** The longest start of `text` (plus an ellipsis) that fits in `maxW`. */
export function fitText(text: string, size: number, family: "mono" | "sans", maxW: number): string {
  if (textWidth(text, size, family) <= maxW) return text;
  let s = text;
  while (s.length > 1 && textWidth(`${s}\u2026`, size, family) > maxW) s = s.slice(0, -1);
  return `${s.trimEnd()}\u2026`;
}

export const fmtNet = (g: number) => (g >= 1000 && g % 100 === 0 ? `${g / 1000} kg`.replace(".", ",") : `${Math.round(g)} g`);
const fmtDiameter = (d: number) => String(Math.round(d * 100) / 100).replace(".", ",").padEnd(1, "0");

// ---- one label ----

interface Line {
  kind: "code" | "text" | "color" | "mark";
  text: string;
  size: number;
  h: number;
  gap: number;
}

/** Reference sizes per tape height; the whole block is then scaled to fit. */
function lines(data: LabelData, avail: number, kind: FormatSpec["kind"]): Line[] {
  const brand = [data.brand, data.line].filter(Boolean).join(" ");
  const net = `${data.material} \u00b7 ${fmtNet(data.netWeight)}`;
  const text = (s: string, size: number, gap: number): Line => ({ kind: "text", text: s, size, h: size * 1.1, gap });
  const code = (size: number, gap: number): Line => ({ kind: "code", text: data.code, size, h: size * 1.05, gap });
  const mark = (size: number, gap: number): Line => ({ kind: "mark", text: "", size, h: size * 1.6, gap });
  if (kind === "tape" && avail < 60) return [code(24, 3), text(`${data.colorName} \u00b7 ${data.material}`, 14, 0)];
  if (kind === "tape" && avail < 90) return [code(26, 4), text(brand, 15, 4), text(`${data.colorName} \u00b7 ${data.material} \u00b7 ${fmtNet(data.netWeight)}`, 15, 0)];
  if (kind === "tape" && avail < 120) return [code(32, 3), text(brand, 17, 3), { kind: "color", text: data.colorName, size: 17, h: 17 * 1.1, gap: 3 }, text(net, 17, 3), mark(13, 0)];
  return [code(40, 6), text(brand, 20, 6), { kind: "color", text: data.colorName, size: 20, h: 22, gap: 6 }, text(net, 20, 6), mark(15, 0)];
}

const markWidth = (size: number, left: string, right: string) => {
  const pad = size * 0.5;
  return pad + textWidth(left, size, "mono") + pad + textWidth(right, size, "mono") + pad;
};

export function buildLabel(data: LabelData, spec: FormatSpec, opts: LabelOptions): LabelLayout {
  const tape = spec.kind === "tape";
  const height = tape ? spec.heightDots! : mmToDots(spec.heightMm!, spec.dpi);
  const margin = tape ? 8 : 20;
  const gap = tape ? 8 : 16;
  const availH = tape ? height : height - 2 * margin;

  const url = spoolUrl(opts.baseUrl, data.code, opts.origin);
  const matrix = qrMatrix(url, spec.ecc);
  const cellsAcross = matrix.n + 2 * QUIET;
  const mod = Math.max(1, Math.floor(availH / cellsAcross));
  const qrSize = mod * cellsAcross;
  const qrX = margin;
  const qrY = Math.floor((height - qrSize) / 2);

  const textX = qrX + qrSize + gap;
  const maxW = tape ? Infinity : mmToDots(spec.widthMm!, spec.dpi) - margin - textX;
  const cap = (s: string) => (tape && s.length > 40 ? `${s.slice(0, 39).trimEnd()}\u2026` : s);

  const ref = lines(data, availH, spec.kind);
  const refTotal = ref.reduce((a, l) => a + l.h + l.gap, 0);
  const k = Math.min(availH / refTotal, tape ? 1 : 1.75);
  const items: Item[] = [];
  const blockH = refTotal * k;
  let top = Math.floor((height - blockH) / 2);
  let right = 0;
  const colorsInk = data.colors.length ? data.colors : ["#8a8f98"];

  for (const l of ref) {
    const size = Math.round(l.size * k * 10) / 10;
    const lh = l.h * k;
    const baseline = top + size * 0.82;
    if (l.kind === "code") {
      const s = Math.min(size, maxW / (data.code.length * 0.6));
      items.push({ t: "text", x: textX, y: baseline + (size - s) * 0.5, size: s, family: "mono", weight: 600, text: data.code });
      right = Math.max(right, textWidth(data.code, s, "mono"));
    } else if (l.kind === "text") {
      const text = fitText(cap(l.text), size, "sans", maxW);
      items.push({ t: "text", x: textX, y: baseline, size, family: "sans", weight: 500, text });
      right = Math.max(right, textWidth(text, size, "sans"));
    } else if (l.kind === "color") {
      const sw = Math.round(size * 0.95);
      const off = sw + size * 0.4;
      const text = fitText(cap(l.text), size, "sans", maxW - off);
      items.push({ t: "swatch", x: textX, y: top + (lh - sw) / 2, size: sw, colors: colorsInk });
      items.push({ t: "text", x: textX + off, y: baseline, size, family: "sans", weight: 500, text });
      right = Math.max(right, off + textWidth(text, size, "sans"));
    } else {
      const w = markWidth(size, "FILAMENTRY", fmtDiameter(data.diameter));
      if (w <= maxW) {
        const pad = size * 0.5;
        items.push({ t: "mark", x: textX, y: top, w, h: lh, size, left: "FILAMENTRY", right: fmtDiameter(data.diameter), dividerX: textX + pad + textWidth("FILAMENTRY", size, "mono") + pad });
        right = Math.max(right, w);
      }
    }
    top += lh + l.gap * k;
  }

  const width = tape ? Math.max(opts.minWidth ?? 0, Math.ceil(textX + right + margin)) : mmToDots(spec.widthMm!, spec.dpi);
  return { width, height, url, qr: { x: qrX, y: qrY, mod, quiet: QUIET, matrix, size: qrSize }, moduleMm: dotsToMm(mod, spec.dpi), items };
}

// ---- pages ----

export interface Guide { x: number; y: number; w: number; h: number }
export interface Page {
  format: FormatId;
  dpi: number;
  /** Size in dots. */
  width: number;
  height: number;
  placed: { x: number; y: number; layout: LabelLayout }[];
  /** Cut guides: a rectangle, or a line when w or h is 0. */
  guides: Guide[];
}

export const pageMm = (p: Page) => ({ w: dotsToMm(p.width, p.dpi), h: dotsToMm(p.height, p.dpi) });

/** The pages to print: one label per page for tape and stickers (tape labels share the longest length), a grid per page for A4. */
export function buildPages(labels: LabelData[], format: FormatId, opts: Omit<LabelOptions, "minWidth">): Page[] {
  const spec = FORMATS[format];
  if (spec.kind === "sheet") {
    const w = mmToDots(spec.widthMm!, spec.dpi);
    const h = mmToDots(spec.heightMm!, spec.dpi);
    const cw = mmToDots(CELL.widthMm!, CELL.dpi);
    const ch = mmToDots(CELL.heightMm!, CELL.dpi);
    const ox = Math.floor((w - A4_COLUMNS * cw) / 2);
    const oy = Math.floor((h - A4_ROWS * ch) / 2);
    const per = A4_COLUMNS * A4_ROWS;
    const pages: Page[] = [];
    for (let i = 0; i < labels.length || i === 0; i += per) {
      const slice = labels.slice(i, i + per);
      pages.push({
        format, dpi: spec.dpi, width: w, height: h,
        placed: slice.map((d, j) => ({ x: ox + (j % A4_COLUMNS) * cw, y: oy + Math.floor(j / A4_COLUMNS) * ch, layout: buildLabel(d, CELL, opts) })),
        guides: slice.map((_, j) => ({ x: ox + (j % A4_COLUMNS) * cw, y: oy + Math.floor(j / A4_COLUMNS) * ch, w: cw, h: ch })),
      });
    }
    return pages;
  }
  const first = labels.map((d) => buildLabel(d, spec, opts));
  const minWidth = spec.kind === "tape" ? Math.max(0, ...first.map((l) => l.width)) : 0;
  const layouts = spec.kind === "tape" ? labels.map((d) => buildLabel(d, spec, { ...opts, minWidth })) : first;
  return layouts.map((layout) => ({ format, dpi: spec.dpi, width: layout.width, height: layout.height, placed: [{ x: 0, y: 0, layout }], guides: [] }));
}

const JOIN_GAP = 8;

/** One image for a download: tape labels side by side, stickers on top of each other, A4 pages stay apart. */
export function joinPages(pages: Page[]): Page[] {
  const first = pages[0];
  if (!first || pages.length < 2 || FORMATS[first.format].kind === "sheet") return pages;
  const across = FORMATS[first.format].kind === "tape";
  const gap = across ? JOIN_GAP : 12;
  const placed: Page["placed"] = [];
  const guides: Guide[] = [];
  let at = 0;
  pages.forEach((p, i) => {
    if (i > 0) {
      guides.push(across ? { x: at + gap / 2, y: 0, w: 0, h: first.height } : { x: 0, y: at + gap / 2, w: first.width, h: 0 });
      at += gap;
    }
    for (const q of p.placed) placed.push(across ? { ...q, x: q.x + at } : { ...q, y: q.y + at });
    at += across ? p.width : p.height;
  });
  return [{ format: first.format, dpi: first.dpi, width: across ? at : first.width, height: across ? first.height : at, placed, guides }];
}

/** Pixel size of the PNG of a page at its own dpi. */
export const pagePixels = (p: Page) => ({ width: p.width, height: p.height });

export function labelData(s: { code: string; filament: { manufacturer: { name: string }; line: string; material: string; colorName: string; colors: string[]; netWeight: number; diameter: number } }): LabelData {
  const f = s.filament;
  return { code: s.code, brand: f.manufacturer.name, line: f.line, colorName: f.colorName, colors: f.colors, material: f.material, netWeight: f.netWeight, diameter: f.diameter };
}
