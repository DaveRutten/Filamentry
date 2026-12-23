import type { Finish } from "../db/schema.js";

/** What a draft line knows about the spools to add. Everything can be edited in the inbox. */
export interface ImportLineData {
  manufacturer: string;
  line: string;
  material: string;
  colorName: string;
  /** "#rrggbb", 1..4. */
  colors: string[];
  finish: Finish | null;
  diameter: number | null;
  density: number | null;
  netWeight: number | null;
  spoolWeight: number | null;
  /** Spools to add (1..50). */
  quantity: number;
  /** Net grams left on each spool; null means full. */
  remaining: number | null;
  /** Per spool. */
  priceCents: number | null;
  currency: string;
  /** A location name from the source; created when confirming if it does not exist yet. */
  locationName: string | null;
  purchaseDate: string | null;
  shop: string | null;
  orderNo: string | null;
  notes: string | null;
  /** Archived in the source: the spool is archived right after it is added. */
  archived: boolean;
  /** The catalogue entry the fields were filled from, for display. */
  catalogLabel: string | null;
}

export type Confidence = "sure" | "check";

/** A line as a parser or source mapping produces it, before it is stored. */
export interface ParsedLine {
  /** The source text of the line (one invoice line, a CSV row, a short description of a Spoolman spool). Never names or addresses. */
  raw: string;
  data: ImportLineData;
  /** Why the line needs a look. */
  issues: string[];
  /** The parser is confident about brand, material and colour. */
  confident: boolean;
}

export function emptyData(): ImportLineData {
  return {
    manufacturer: "",
    line: "",
    material: "",
    colorName: "",
    colors: [],
    finish: null,
    diameter: null,
    density: null,
    netWeight: null,
    spoolWeight: null,
    quantity: 1,
    remaining: null,
    priceCents: null,
    currency: "EUR",
    locationName: null,
    purchaseDate: null,
    shop: null,
    orderNo: null,
    notes: null,
    archived: false,
    catalogLabel: null,
  };
}
