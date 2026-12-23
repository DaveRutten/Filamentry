import { InventoryInvalid } from "../inventory/errors.js";
import { normHex } from "../catalog/derive.js";
import { emptyData, type ParsedLine } from "./types.js";

export class ImportSourceError extends Error {}

type Fetch = typeof fetch;

interface SmVendor {
  id: number;
  name?: string | null;
}
interface SmFilament {
  id: number;
  name?: string | null;
  material?: string | null;
  color_hex?: string | null;
  multi_color_hexes?: string | null;
  density?: number | null;
  diameter?: number | null;
  weight?: number | null;
  spool_weight?: number | null;
  price?: number | null;
  vendor?: SmVendor | null;
}
interface SmSpool {
  id: number;
  filament?: SmFilament | null;
  remaining_weight?: number | null;
  used_weight?: number | null;
  initial_weight?: number | null;
  spool_weight?: number | null;
  location?: string | null;
  lot_nr?: string | null;
  comment?: string | null;
  archived?: boolean | null;
  price?: number | null;
  first_used?: string | null;
  last_used?: string | null;
}

export interface SpoolmanData {
  vendors: SmVendor[];
  filaments: SmFilament[];
  spools: SmSpool[];
}

const MAX_BODY = 30 * 1024 * 1024;

/** "http://host:7912/" or ".../api/v1" → the base URL. Only http(s), no credentials. */
export function spoolmanBase(input: string): URL {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    throw new InventoryInvalid("That is not a valid address. Use something like http://192.168.1.20:7912");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new InventoryInvalid("Only http and https addresses are supported");
  if (u.username || u.password) throw new InventoryInvalid("Do not put a user name or password in the address");
  u.search = "";
  u.hash = "";
  u.pathname = u.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  return u;
}

async function getJson(fetchImpl: Fetch, base: URL, endpoint: string): Promise<unknown[]> {
  const url = `${base.origin}${base.pathname.replace(/\/$/, "")}/api/v1/${endpoint}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  } catch {
    throw new ImportSourceError(`Spoolman could not be reached at ${base.host}. Check the address and that Filamentry can reach it.`);
  }
  if (!res.ok) throw new ImportSourceError(`Spoolman answered HTTP ${res.status} for ${endpoint}. Is this a Spoolman address?`);
  const text = await res.text();
  if (text.length > MAX_BODY) throw new ImportSourceError("Spoolman sent an unexpectedly large answer");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ImportSourceError(`Spoolman did not answer with JSON for ${endpoint}. Is this a Spoolman address?`);
  }
  if (!Array.isArray(json)) throw new ImportSourceError(`Spoolman answered ${endpoint} in an unexpected form`);
  return json;
}

/** Reads vendors, filaments and spools (archived ones too). No key is sent: Spoolman normally has none. */
export async function fetchSpoolman(baseUrl: string, fetchImpl: Fetch = fetch): Promise<{ base: URL; data: SpoolmanData }> {
  const base = spoolmanBase(baseUrl);
  const vendors = (await getJson(fetchImpl, base, "vendor")) as SmVendor[];
  const filaments = (await getJson(fetchImpl, base, "filament")) as SmFilament[];
  const spools = (await getJson(fetchImpl, base, "spool?allow_archived=true")) as SmSpool[];
  return { base, data: { vendors, filaments, spools } };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Spoolman spools → draft lines with the remaining weight. Filaments without a spool are counted, not imported. */
export function mapSpoolman(data: SpoolmanData): { lines: ParsedLine[]; filamentsWithoutSpool: number } {
  const vendors = new Map(data.vendors.map((v) => [v.id, v]));
  const filaments = new Map(data.filaments.map((f) => [f.id, f]));
  const used = new Set<number>();
  const lines: ParsedLine[] = [];
  for (const sp of data.spools) {
    const f = (sp.filament ? { ...filaments.get(sp.filament.id), ...sp.filament } : undefined) as SmFilament | undefined;
    const d = emptyData();
    const issues: string[] = [];
    if (f) used.add(f.id);
    const vendor = f?.vendor?.id !== undefined ? { ...vendors.get(f.vendor.id), ...f.vendor } : f?.vendor;
    d.manufacturer = (vendor?.name ?? "").trim();
    d.material = (f?.material ?? "").trim();
    d.colorName = (f?.name ?? "").trim();
    const multi = (f?.multi_color_hexes ?? "").split(",").map((h) => normHex(h)).filter((h): h is string => h !== null);
    const single = normHex(f?.color_hex);
    d.colors = (multi.length > 0 ? multi : single ? [single] : []).slice(0, 4);
    d.density = num(f?.density);
    d.diameter = num(f?.diameter);
    d.netWeight = num(f?.weight) ?? (num(sp.initial_weight) ?? null);
    d.spoolWeight = num(sp.spool_weight) ?? num(f?.spool_weight);
    const net = d.netWeight ?? 1000;
    const remaining = num(sp.remaining_weight) ?? (num(sp.used_weight) !== null ? net - num(sp.used_weight)! : null);
    d.remaining = remaining === null ? null : Math.max(0, Math.round(remaining * 10) / 10);
    const price = num(sp.price) ?? num(f?.price);
    d.priceCents = price === null ? null : Math.round(price * 100);
    d.locationName = (sp.location ?? "").trim() || null;
    const notes = [sp.lot_nr ? `Lot ${sp.lot_nr}` : "", sp.first_used ? `First used ${sp.first_used.slice(0, 10)}` : "", sp.last_used ? `Last used ${sp.last_used.slice(0, 10)}` : "", (sp.comment ?? "").trim()].filter(Boolean).join(" · ");
    d.notes = notes || null;
    d.archived = sp.archived === true;
    if (!d.manufacturer) issues.push("The Spoolman filament has no vendor");
    if (!d.material) issues.push("The Spoolman filament has no material");
    if (!d.colorName) issues.push("The Spoolman filament has no name");
    if (d.archived) issues.push("Archived in Spoolman: it will be archived here too");
    const label = [d.manufacturer, d.material, d.colorName].filter(Boolean).join(" ");
    lines.push({ raw: `Spoolman spool ${sp.id}: ${label}`.slice(0, 500), data: d, issues, confident: issues.length === 0 || (issues.length === 1 && d.archived) });
  }
  return { lines, filamentsWithoutSpool: data.filaments.filter((f) => !used.has(f.id)).length };
}
