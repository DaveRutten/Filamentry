import { dotsToMm, type Item, type LabelLayout, type Page } from "./layout";

export interface RenderOptions {
  /** Fill the colour swatch with the filament colour; otherwise it is drawn in black and white. */
  color: boolean;
  /** Prefix for ids inside the SVG, so two copies in one page do not clash. */
  idPrefix?: string;
  /** @font-face rules to embed (exports only; on screen the page's own fonts are used). */
  fontCss?: string;
  /** Size the SVG in mm (default) or leave it to CSS. */
  sizeInMm?: boolean;
}

const MONO = "'IBM Plex Mono', ui-monospace, 'Courier New', monospace";
const SANS = "'IBM Plex Sans', system-ui, 'Segoe UI', Arial, sans-serif";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => String(Math.round(n * 100) / 100);

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
};
const safeHex = (c: string) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : "#8a8f98");

/** All dark modules as one path: a horizontal run per row. */
function qrPath(l: LabelLayout): string {
  const { matrix, mod, quiet, x, y } = l.qr;
  const ox = x + quiet * mod;
  const oy = y + quiet * mod;
  let d = "";
  matrix.cells.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) { c++; continue; }
      let e = c;
      while (e < row.length && row[e]) e++;
      d += `M${ox + c * mod} ${oy + r * mod}h${(e - c) * mod}v${mod}h${-(e - c) * mod}z`;
      c = e;
    }
  });
  return d;
}

function swatch(it: Extract<Item, { t: "swatch" }>, id: string, o: RenderOptions, hatchId: string): { defs: string; body: string } {
  const stroke = Math.max(1, it.size * 0.09);
  const colors = it.colors.map(safeHex);
  const r = it.size * 0.18;
  const frame = (fill: string) => `<rect x="${num(it.x + stroke / 2)}" y="${num(it.y + stroke / 2)}" width="${num(it.size - stroke)}" height="${num(it.size - stroke)}" rx="${num(r)}" fill="${fill}" stroke="#000" stroke-width="${num(stroke)}"/>`;
  if (o.color) {
    if (colors.length === 1) return { defs: "", body: frame(colors[0]!) };
    const stops = colors.map((c, i) => `<stop offset="${num(i / (colors.length - 1))}" stop-color="${c}"/>`).join("");
    return { defs: `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`, body: frame(`url(#${id})`) };
  }
  // Black only: dark colours become solid, light ones stay empty, in between is hatched.
  const mean = colors.reduce((a, c) => a + lum(c), 0) / colors.length;
  return { defs: "", body: frame(mean < 105 ? "#000" : mean > 190 ? "#fff" : `url(#${hatchId})`) };
}

function itemSvg(it: Item, key: string, o: RenderOptions, hatchId: string): { defs: string; body: string } {
  if (it.t === "text") {
    const fam = it.family === "mono" ? MONO : SANS;
    return { defs: "", body: `<text x="${num(it.x)}" y="${num(it.y)}" font-family="${fam}" font-weight="${it.weight}" font-size="${num(it.size)}" fill="#000">${esc(it.text)}</text>` };
  }
  if (it.t === "swatch") return swatch(it, key, o, hatchId);
  const sw = Math.max(1, it.size * 0.1);
  const mid = it.y + it.h / 2 + it.size * 0.34;
  const pad = it.size * 0.5;
  const body =
    `<rect x="${num(it.x + sw / 2)}" y="${num(it.y + sw / 2)}" width="${num(it.w - sw)}" height="${num(it.h - sw)}" rx="${num(it.size * 0.25)}" fill="none" stroke="#000" stroke-width="${num(sw)}"/>` +
    `<line x1="${num(it.dividerX)}" y1="${num(it.y)}" x2="${num(it.dividerX)}" y2="${num(it.y + it.h)}" stroke="#000" stroke-width="${num(sw)}"/>` +
    `<text x="${num(it.x + pad)}" y="${num(mid)}" font-family="${MONO}" font-weight="600" font-size="${num(it.size)}" fill="#000">${esc(it.left)}</text>` +
    `<text x="${num(it.dividerX + pad)}" y="${num(mid)}" font-family="${MONO}" font-weight="600" font-size="${num(it.size)}" fill="#000">${esc(it.right)}</text>`;
  return { defs: "", body };
}

/** One page as an SVG document. The label is always black on white, whatever the app theme. */
export function renderPageSvg(page: Page, o: RenderOptions): string {
  const prefix = o.idPrefix ?? "lbl";
  const hatchId = `${prefix}-hatch`;
  const hatch = Math.max(3, Math.round(page.dpi / 50));
  let defs = `<pattern id="${hatchId}" width="${hatch}" height="${hatch}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${num(hatch * 0.45)}" height="${hatch}" fill="#000"/></pattern>`;
  let body = `<rect width="${page.width}" height="${page.height}" fill="#fff"/>`;
  page.placed.forEach((p, i) => {
    let g = `<path d="${qrPath(p.layout)}" fill="#000" shape-rendering="crispEdges"/>`;
    p.layout.items.forEach((it, j) => {
      const r = itemSvg(it, `${prefix}-g${i}-${j}`, o, hatchId);
      defs += r.defs;
      g += r.body;
    });
    body += `<g transform="translate(${p.x} ${p.y})">${g}</g>`;
  });
  const dash = Math.max(3, Math.round(page.dpi / 40));
  for (const g of page.guides) {
    body += g.w === 0 || g.h === 0
      ? `<line x1="${g.x}" y1="${g.y}" x2="${g.x + g.w}" y2="${g.y + g.h}" stroke="#808080" stroke-width="1" stroke-dasharray="${dash} ${dash}"/>`
      : `<rect x="${g.x + 0.5}" y="${g.y + 0.5}" width="${g.w - 1}" height="${g.h - 1}" fill="none" stroke="#a0a0a0" stroke-width="1" stroke-dasharray="${dash} ${dash}"/>`;
  }
  const style = o.fontCss ? `<style>${o.fontCss}</style>` : "";
  const size = o.sizeInMm === false ? "" : ` width="${num(dotsToMm(page.width, page.dpi))}mm" height="${num(dotsToMm(page.height, page.dpi))}mm"`;
  return `<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="0 0 ${page.width} ${page.height}" text-rendering="geometricPrecision"><defs>${style}${defs}</defs>${body}</svg>`;
}
