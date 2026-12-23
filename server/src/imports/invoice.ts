import { currencyCode, parseNumber } from "./numbers.js";
import { emptyData, type ParsedLine } from "./types.js";

export type InvoiceLine = ParsedLine & { signal: boolean };

export interface InvoiceResult {
  lines: ParsedLine[];
  /** Lines left out because they are totals, shipping, dates or contact details. */
  ignored: number;
}

const MATERIALS =
  "PLA-CF|PLA-GF|PETG-CF|PETG-GF|PET-CF|PET-GF|PA6-CF|PA6-GF|PA12-CF|PAHT-CF|PPS-CF|ABS-GF|ABS-CF|ASA-CF|PLA\\+|PETG|PET-G|PCTG|PLA|ABS|ASA|TPU|TPE|PAHT|PA12|PA6|PA11|PA|PC|PVA|HIPS|PET|PP";
const MATERIAL_RE = new RegExp(`(?<![A-Za-z0-9])(${MATERIALS})(?![A-Za-z0-9])`, "i");
const QUALIFIER = "Basic|Matte|Silk\\+?|Sparkle|Metal(?:lic)?|Marble|Galaxy|Glow|Aero|Lite|Translucent|Tough\\+?|HF|Wood|Pro|Rapid|Impact|90A|95A|85A|75A";
const QUALIFIER_RE = new RegExp(`^[\\s\\-–—,:/|]*(${QUALIFIER})(?![A-Za-z0-9])`, "i");
/** Product names that only Bambu Lab uses, so a line without a brand is still recognised. */
const BAMBU_ONLY = /^(basic|sparkle|metal|marble|galaxy|glow|aero|lite|tough\+?|hf)$/i;

const IGNORE_START =
  /^\s*(?:sub\s*-?\s*total|subtotal|total|totaal|subtotaal|shipping|verzend\w*|btw|vat|tax|discount|korting|order\s*(?:no|nr|number|nummer|date|datum|#)|bestel\w*|invoice|factuur\w*|payment|betaal\w*|thank|bedankt|dank|delivery|bezorg\w*|address|adres|billing|tel|phone|telefoon|e-?mail|customer|klant|date|datum|name|naam)\b/i;
const PERSONAL = /@|\b\d{4}\s?[A-Z]{2}\b|\b\d{5}(?:-\d{4})?\b\s+[A-Za-z]|\+\d{2}[\s\d-]{8,}|\b0\d{1,3}[\s-]?\d{6,}\b|^\s*(?:https?:\/\/|www\.)/;

const PRICE_LEAD_RE = /(€|EUR|\$|USD|£|GBP)\s*(\d[\d.,]*)/gi;
const PRICE_TRAIL_RE = /(?<![\w.,])(\d[\d.,]*[.,]\d{2}|\d{1,5})\s*(€|EUR|\$|USD|£|GBP)(?![A-Za-z])/gi;
const WEIGHT_RE = /(?<![\w.,])(\d+(?:[.,]\d+)?)\s*(kg|kgs|g|gr|gram|grams)(?![A-Za-z])/i;
const DIAMETER_RE = /(?<![\w.,])(1[.,]75|2[.,]85|3[.,]00?)\s*mm(?![A-Za-z])/i;
const QTY_RES = [
  /(?<![A-Za-z0-9])(?:qty|quantity|aantal|amount|stuks?|pcs)\.?\s*[:=]?\s*(\d{1,3})(?![\d])/i,
  /(?<![A-Za-z0-9])[x×]\s*(\d{1,3})(?![A-Za-z0-9])/i,
  /(?<![\w.,])(\d{1,3})\s*[x×](?![A-Za-z0-9])/i,
  /(?<![\w.,])(\d{1,3})\s*(?:pcs|stuks?|st\.?|pieces)(?![A-Za-z])/i,
];
const REFILL_RE = /\b(?:refill|refills|navulling|navul\w*|zonder\s+spoel|without\s+spool|no\s+spool)\b/i;
const WITH_SPOOL_RE = /\b(?:with\s+spool|met\s+spoel)\b/i;
const FILLER_RE = /\b(?:filament|filaments|spool|spoel|spools|with|without|met|zonder|refill|navulling)\b/gi;

const HAS_PRICE = /[€$£]|\b(?:EUR|USD|GBP)\b/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function titleQualifier(q: string): string {
  const u = q.toUpperCase();
  if (u === "HF" || /^\d+A$/.test(u)) return u;
  return q.charAt(0).toUpperCase() + q.slice(1).toLowerCase();
}

function normMaterial(m: string): string {
  const u = m.toUpperCase();
  return u === "PET-G" ? "PETG" : u;
}

/** Merges a product that is spread over several lines (name, colour, quantity, price) into one. */
function toEntries(text: string): string[][] {
  const blocks = text.replace(/\r/g, "").split(/\n\s*\n/);
  const out: string[][] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const withMaterial = lines.filter((l) => MATERIAL_RE.test(l));
    // A product on several lines: the line with the material has no price of its own; the others are fragments.
    if (lines.length > 1 && withMaterial.length === 1 && !HAS_PRICE.test(withMaterial[0]!) && lines.every((l) => !IGNORE_START.test(l) && !PERSONAL.test(l))) out.push(lines);
    else for (const l of lines) out.push([l]);
  }
  return out;
}

function findBrand(text: string, brands: { name: string; re: RegExp }[]): { name: string; re: RegExp } | null {
  for (const b of brands) if (b.re.test(text)) return b;
  return null;
}

export function brandMatchers(names: string[]): { name: string; re: RegExp }[] {
  const all = [...names];
  if (!names.some((n) => n.toLowerCase() === "bambu lab")) all.push("Bambu Lab");
  return all
    .filter((n) => n.trim().length >= 3)
    .map((name) => {
      const words = name.trim().split(/\s+/).map(escapeRe);
      const alt = [words.join("[\\s\\-_]*")];
      if (name.toLowerCase() === "bambu lab") alt.push("bambu(?:\\s*lab)?", "bbl");
      return { name, re: new RegExp(`(?<![A-Za-z0-9])(?:${alt.join("|")})(?![A-Za-z0-9])`, "i") };
    })
    .sort((a, b) => b.name.length - a.name.length);
}

/** Parses one order line (or a merged block). Always returns a line: unknown parts end up as issues. */
export function parseInvoiceLine(raw: string, brands: { name: string; re: RegExp }[]): InvoiceLine {
  const d = emptyData();
  const issues: string[] = [];
  let s = ` ${raw.replace(/\s+/g, " ")} `;

  // Prices: the first one is the unit price unless the second is quantity × the first.
  const prices: number[] = [];
  let currency: string | null = null;
  const take = (n: string, c: string) => {
    const v = parseNumber(n.replace(/[.,]+$/, ""));
    if (v !== null) {
      prices.push(v);
      currency ??= currencyCode(c);
    }
    return " ";
  };
  s = s.replace(PRICE_LEAD_RE, (_m, c: string, n: string) => take(n, c));
  s = s.replace(PRICE_TRAIL_RE, (_m, n: string, c: string) => take(n, c));

  // Quantity.
  let qty = 1;
  let qtyFound = false;
  for (const re of QTY_RES) {
    const m = re.exec(s);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 50) {
        qty = n;
        qtyFound = true;
        s = s.replace(m[0], " ");
        break;
      }
    }
  }
  d.quantity = qty;
  if (prices.length > 0) {
    let unit = prices[0]!;
    const second = prices[1];
    if (second !== undefined && qty > 1) {
      if (Math.abs(second - unit * qty) < 0.02) unit = prices[0]!;
      else if (Math.abs(unit - second * qty) < 0.02) unit = second;
    }
    d.priceCents = Math.round(unit * 100);
    d.currency = currency ?? "EUR";
  }

  const dia = DIAMETER_RE.exec(s);
  if (dia) {
    d.diameter = Number(dia[1]!.replace(",", ".").replace(/^3\.0?0?$/, "3"));
    s = s.replace(dia[0], " ");
  }
  const w = WEIGHT_RE.exec(s);
  if (w) {
    const n = parseNumber(w[1]);
    if (n !== null) {
      d.netWeight = Math.round(/^k/i.test(w[2]!) ? n * 1000 : n);
      s = s.replace(w[0], " ");
    }
  }
  const refill = REFILL_RE.test(s);
  if (refill) d.notes = "Refill (no spool)";
  else if (WITH_SPOOL_RE.test(s)) d.notes = null;
  // Article numbers and codes in brackets, "SKU: ..." and "#12345".
  s = s.replace(/[([][^)\]]{0,30}[)\]]/g, " ").replace(/\b(?:sku|art(?:ikel)?\.?\s*(?:nr|no)?|item)\s*[:#]?\s*[\w-]+/gi, " ").replace(/#\d+/g, " ");

  const brand = findBrand(s, brands);
  let manufacturer = "";
  if (brand) {
    manufacturer = brand.name;
    s = s.replace(brand.re, " ");
  }

  const mm = MATERIAL_RE.exec(s);
  let colour = s;
  if (mm) {
    d.material = normMaterial(mm[1]!);
    colour = s.slice(0, mm.index) + " \u0000 " + s.slice(mm.index + mm[0].length);
    // Qualifiers right after the material: "PLA Basic", "PETG HF", "TPU 95A HF".
    const quals: string[] = [];
    let after = colour.slice(colour.indexOf("\u0000") + 1);
    for (let i = 0; i < 2; i++) {
      const q = QUALIFIER_RE.exec(after);
      if (!q) break;
      quals.push(titleQualifier(q[1]!));
      after = after.slice(q[0].length);
    }
    d.line = quals.length > 0 ? `${d.material} ${quals.join(" ")}` : "";
    colour = colour.slice(0, colour.indexOf("\u0000")) + " " + after;
    if (!manufacturer && quals.some((q) => BAMBU_ONLY.test(q))) manufacturer = "Bambu Lab";
  }
  d.manufacturer = manufacturer;

  colour = colour.replace(FILLER_RE, " ").replace(/\b(?:mm)\b/gi, " ");
  const parts = colour
    .split(/\s*[/|·•;]\s*|\s+[-–—]\s+|\s*,\s*/)
    .map((p) => p.replace(/^[\s\-–—:.*]+|[\s\-–—:.*]+$/g, "").replace(/\s+/g, " "))
    .filter((p) => p && !/^[\d.,\s]+$/.test(p));
  d.colorName = parts.join(" ");

  if (!d.material) issues.push("No material found");
  if (!d.manufacturer) issues.push("No brand found");
  if (!d.colorName) issues.push("No colour found");
  if (!/[A-Za-z]/.test(raw)) issues.push("Not recognised");
  const confident = issues.length === 0;
  const signal = prices.length > 0 || qtyFound || d.netWeight !== null || d.material !== "" || d.manufacturer !== "";
  return { raw: raw.slice(0, 500), data: d, issues, confident, signal };
}

/** Pasted order or invoice text → draft lines. */
export function parseInvoiceText(text: string, brandNames: string[]): InvoiceResult {
  const brands = brandMatchers(brandNames);
  const lines: ParsedLine[] = [];
  let ignored = 0;
  for (const entry of toEntries(text)) {
    const joined = entry.join(" / ");
    if (entry.length === 1 && (IGNORE_START.test(joined) || PERSONAL.test(joined))) {
      ignored++;
      continue;
    }
    if (!/[A-Za-z0-9]/.test(joined)) continue; // separator lines such as "-----"
    const parsed = parseInvoiceLine(joined, brands);
    if (!parsed.signal) {
      ignored++; // no price, weight, quantity, material or brand: not an order line (may be a name or other text)
      continue;
    }
    parsed.raw = entry.join("\n").slice(0, 500);
    lines.push(parsed);
  }
  return { lines, ignored };
}
