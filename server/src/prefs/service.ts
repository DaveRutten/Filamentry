import { z } from "zod";
import type { Repo, UserPrefsRow } from "../db/repo.js";
import { THEMES, type NotificationKind } from "../db/schema.js";
import { LOW_STOCK } from "../inventory/weights.js";

export const START_PAGES = ["overview", "inventory", "printers", "prints", "import"] as const;
export const DEFAULT_START_PAGE = "overview";
export const DEFAULT_CURRENCY = "EUR";
export const DEFAULT_LOW_STOCK_GRAMS = LOW_STOCK.grams;
const MAX_LAYOUT_JSON = 20_000;

const currencyCodes = (() => {
  try {
    return new Set(Intl.supportedValuesOf("currency"));
  } catch {
    return null;
  }
})();

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Currency must be a three-letter code")
  .transform((s) => s.toUpperCase())
  .refine((c) => !currencyCodes || currencyCodes.has(c), "Unknown currency");

export const prefsPatch = z
  .object({
    theme: z.enum(THEMES),
    grain: z.boolean(),
    gradient: z.boolean(),
    startPage: z.enum(START_PAGES),
    currency,
    notifications: z.object({ print: z.boolean(), stock: z.boolean(), import: z.boolean(), printer: z.boolean() }).partial().strict(),
    lowStockGrams: z.number().int().min(0).max(5000),
    overviewLayout: z
      .unknown()
      .refine((v) => v === null || JSON.stringify(v ?? null).length <= MAX_LAYOUT_JSON, "The layout is too large"),
  })
  .partial()
  .strict();
export type PrefsPatch = z.infer<typeof prefsPatch>;

export interface PrefsView {
  theme: (typeof THEMES)[number];
  grain: boolean;
  gradient: boolean;
  startPage: string;
  currency: string;
  notifications: Record<NotificationKind, boolean>;
  lowStockGrams: number;
  overviewLayout: unknown;
}

export function toView(row: UserPrefsRow | null): PrefsView {
  return {
    theme: row?.theme ?? "system",
    grain: row?.grain ?? true,
    gradient: row?.gradient ?? true,
    startPage: row?.startPage ?? DEFAULT_START_PAGE,
    currency: row?.currency ?? DEFAULT_CURRENCY,
    notifications: {
      print: row?.notifyPrints ?? true,
      stock: row?.notifyStock ?? true,
      import: row?.notifyImport ?? true,
      printer: row?.notifyPrinter ?? true,
    },
    lowStockGrams: row?.lowStockGrams ?? DEFAULT_LOW_STOCK_GRAMS,
    overviewLayout: row?.overviewLayout ?? null,
  };
}

/** Per-user preferences, stored on the server so they follow the user to every browser. */
export class PrefsService {
  constructor(private readonly repo: Repo) {}

  get(userId: string): PrefsView {
    return toView(this.repo.getPrefs(userId));
  }

  update(userId: string, patch: PrefsPatch): PrefsView {
    const row: Partial<Omit<UserPrefsRow, "userId">> = {};
    // The column default is the old start page: a first row starts on the overview unless the patch says otherwise.
    if (patch.startPage === undefined && !this.repo.getPrefs(userId)) row.startPage = DEFAULT_START_PAGE;
    if (patch.theme !== undefined) row.theme = patch.theme;
    if (patch.grain !== undefined) row.grain = patch.grain;
    if (patch.gradient !== undefined) row.gradient = patch.gradient;
    if (patch.startPage !== undefined) row.startPage = patch.startPage;
    if (patch.currency !== undefined) row.currency = patch.currency;
    if (patch.lowStockGrams !== undefined) row.lowStockGrams = patch.lowStockGrams;
    if (patch.overviewLayout !== undefined) row.overviewLayout = patch.overviewLayout;
    const n = patch.notifications;
    if (n?.print !== undefined) row.notifyPrints = n.print;
    if (n?.stock !== undefined) row.notifyStock = n.stock;
    if (n?.import !== undefined) row.notifyImport = n.import;
    if (n?.printer !== undefined) row.notifyPrinter = n.printer;
    return toView(this.repo.upsertPrefs(userId, row));
  }

  /** The preferences that decide which notifications are created: the first (and for now only) user's. */
  owner(): PrefsView {
    const u = this.repo.firstUser();
    return u ? this.get(u.id) : toView(null);
  }
}
