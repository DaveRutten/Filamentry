import { FINISHES, type Finish } from "../db/schema.js";
import { InventoryInvalid } from "../inventory/errors.js";
import { normHex } from "../catalog/derive.js";
import { currencyCode, parseNumber, parsePriceCents } from "./numbers.js";
import { emptyData, type ParsedLine } from "./types.js";

/** The columns of the example file, in order. Only the first three are required. */
export const CSV_COLUMNS = [
  "brand",
  "line",
  "material",
  "color_name",
  "color_hex",
  "finish",
  "diameter",
  "density",
  "net_weight",
  "spool_weight",
  "quantity",
  "remaining",
  "price",
  "currency",
  "location",
  "purchase_date",
  "shop",
  "order_no",
  "notes",
] as const;
type Column = (typeof CSV_COLUMNS)[number];

const ALIASES: Record<string, Column> = {
  brand: "brand",
  manufacturer: "brand",
  vendor: "brand",
  line: "line",
  productline: "line",
  material: "material",
  type: "material",
  colorname: "color_name",
  colourname: "color_name",
  color: "color_name",
  colour: "color_name",
  name: "color_name",
  colorhex: "color_hex",
  colourhex: "color_hex",
  hex: "color_hex",
  colorhexes: "color_hex",
  finish: "finish",
  diameter: "diameter",
  density: "density",
  netweight: "net_weight",
  weight: "net_weight",
  spoolweight: "spool_weight",
  emptyspoolweight: "spool_weight",
  tare: "spool_weight",
  quantity: "quantity",
  qty: "quantity",
  count: "quantity",
  aantal: "quantity",
  remaining: "remaining",
  remainingweight: "remaining",
  price: "price",
  currency: "currency",
  location: "location",
  purchasedate: "purchase_date",
  date: "purchase_date",
  shop: "shop",
  store: "shop",
  orderno: "order_no",
  ordernumber: "order_no",
  order: "order_no",
  notes: "notes",
  note: "notes",
  comment: "notes",
};

export const EXAMPLE_CSV = [
  CSV_COLUMNS.join(","),
  'Bambu Lab,PLA Basic,PLA,Jade White,#e8eae6,,1.75,1.24,1000,250,2,1000,19.99,EUR,Shelf A,2026-12-01,Bambu Lab Store,BL-12345,"Bought with the Black Friday deal"',
  "Prusament,,PETG,Prusa Orange,#ff6a13,,1.75,,1000,,1,650,29.99,EUR,Dry box,,,,Opened and half used",
  "Polymaker,PolyTerra,PLA,Charcoal Black,,matte,,,1000,,1,,,,,,,,Colour comes from the catalogue",
].join("\n") + "\n";

/** Picks the separator from the header line: semicolon (Excel in many locales), tab or comma. */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string) => first.split(c).length - 1;
  const [semi, tab, comma] = [count(";"), count("\t"), count(",")];
  if (semi > comma && semi >= tab) return ";";
  if (tab > comma && tab > semi) return "\t";
  return ",";
}

/** RFC 4180 style: quoted fields, "" for a quote, line breaks inside quotes. */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new InventoryInvalid("The CSV has a quote that never closes");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");

function toDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return null;
}

/** Turns CSV text into draft lines. Bad rows are kept as lines with their problems listed, never dropped. */
export function parseCsv(text: string): ParsedLine[] {
  const rows = parseCsvRows(text, detectDelimiter(text));
  const header = rows.shift();
  if (!header) throw new InventoryInvalid("The CSV is empty");
  const index = new Map<Column, number>();
  header.forEach((h, i) => {
    const col = ALIASES[key(h)];
    if (col && !index.has(col)) index.set(col, i);
  });
  const missing = (["brand", "material", "color_name"] as const).filter((c) => !index.has(c));
  if (missing.length > 0) throw new InventoryInvalid(`The CSV has no column for: ${missing.join(", ")}. Download the example file to see the columns.`);
  const get = (row: string[], c: Column) => (index.has(c) ? (row[index.get(c)!] ?? "").trim() : "");

  const out: ParsedLine[] = [];
  for (const row of rows) {
    if (row.every((f) => f.trim() === "")) continue;
    const d = emptyData();
    const issues: string[] = [];
    d.manufacturer = get(row, "brand");
    d.line = get(row, "line");
    d.material = get(row, "material");
    d.colorName = get(row, "color_name");
    if (!d.manufacturer) issues.push("Brand is missing");
    if (!d.material) issues.push("Material is missing");
    if (!d.colorName) issues.push("Colour name is missing");

    const hexes = get(row, "color_hex");
    if (hexes) {
      const list = hexes.split(/[\s|/;]+/).filter(Boolean);
      const parsed = list.map((h) => normHex(h));
      if (parsed.some((h) => h === null)) issues.push(`Colour "${hexes}" is not like #RRGGBB`);
      d.colors = parsed.filter((h): h is string => h !== null).slice(0, 4);
    }
    const finish = get(row, "finish").toLowerCase();
    if (finish) {
      if ((FINISHES as readonly string[]).includes(finish)) d.finish = finish as Finish;
      else issues.push(`Finish "${finish}" is not one of ${FINISHES.join(", ")}`);
    }
    const num = (c: Column, label: string, min: number, max: number): number | null => {
      const raw = get(row, c);
      if (!raw) return null;
      const n = parseNumber(raw);
      if (n === null || n < min || n > max) {
        issues.push(`${label} "${raw}" is not a usable number`);
        return null;
      }
      return n;
    };
    d.diameter = num("diameter", "Diameter", 1, 4);
    d.density = num("density", "Density", 0.5, 5);
    d.netWeight = num("net_weight", "Net weight", 1, 100_000);
    d.spoolWeight = num("spool_weight", "Spool weight", 0, 100_000);
    d.remaining = num("remaining", "Remaining", 0, 100_000);
    const qty = num("quantity", "Quantity", 1, 50);
    d.quantity = qty === null ? 1 : Math.round(qty);
    const price = get(row, "price");
    if (price) {
      const cents = parsePriceCents(price);
      if (cents === null) issues.push(`Price "${price}" is not a usable amount`);
      else d.priceCents = cents;
    }
    const cur = get(row, "currency");
    if (cur) {
      if (/^[A-Za-z]{3}$/.test(cur) || /^[€$£]$/.test(cur)) d.currency = currencyCode(cur);
      else issues.push(`Currency "${cur}" is not a 3-letter code`);
    }
    d.locationName = get(row, "location") || null;
    const date = get(row, "purchase_date");
    if (date) {
      const iso = toDate(date);
      if (iso) d.purchaseDate = iso;
      else issues.push(`Date "${date}" is not like 2026-12-23`);
    }
    d.shop = get(row, "shop") || null;
    d.orderNo = get(row, "order_no") || null;
    d.notes = get(row, "notes") || null;
    out.push({ raw: row.join(" | ").slice(0, 500), data: d, issues, confident: issues.length === 0 });
  }
  return out;
}
