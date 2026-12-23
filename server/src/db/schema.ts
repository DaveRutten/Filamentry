import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** Small key/value table: key check value, recovery acknowledgement. */
export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const keyWrap = sqliteTable("key_wrap", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull(),
  salt: text("salt").notNull(),
  nonce: text("nonce").notNull(),
  ciphertext: text("ciphertext").notNull(),
  tag: text("tag").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const printers = sqliteTable("printers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  host: text("host").notNull().default(""),
  serial: text("serial").notNull(),
  accessCode: text("access_code").notNull().default(""), // encrypted
  connection: text("connection", { enum: ["lan", "cloud"] }).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Single row (id = 1): the linked Bambu Lab cloud account. */
export const bambuAccount = sqliteTable("bambu_account", {
  id: integer("id").primaryKey(),
  region: text("region", { enum: ["global", "china"] }).notNull(),
  email: text("email").notNull().default(""), // encrypted
  uid: text("uid").notNull().default(""),
  token: text("token").notNull().default(""), // encrypted
  obtainedAt: integer("obtained_at"),
  expiresAt: integer("expires_at"),
  needsLogin: integer("needs_login", { mode: "boolean" }).notNull().default(false),
});

// ---- inventory ----

export const manufacturers = sqliteTable(
  "manufacturers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    /** Empty spool weight in grams, used when a filament has no own value. */
    emptySpoolWeight: real("empty_spool_weight"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("manufacturers_name_nocase").on(sql`lower(${t.name})`)],
);

export const FINISHES = ["glossy", "matte", "silk", "carbon", "translucent", "other"] as const;
export type Finish = (typeof FINISHES)[number];

export const filaments = sqliteTable("filaments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  manufacturerId: integer("manufacturer_id")
    .notNull()
    .references(() => manufacturers.id),
  /** Product line, e.g. "PLA Basic". */
  line: text("line").notNull().default(""),
  material: text("material").notNull(),
  colorName: text("color_name").notNull(),
  /** JSON array of 1..4 "#RRGGBB" strings; two or more mean dual colour or gradient. */
  colors: text("colors", { mode: "json" }).$type<string[]>().notNull(),
  finish: text("finish", { enum: FINISHES }),
  diameter: real("diameter").notNull().default(1.75),
  /** g/cm³ */
  density: real("density"),
  /** Net filament weight in grams. */
  netWeight: real("net_weight").notNull().default(1000),
  /** Empty spool in grams; null falls back to the manufacturer, then to a default. */
  spoolWeight: real("spool_weight"),
  /** Bambu `tray_info_idx`, e.g. "GFG02". */
  bambuIdx: text("bambu_idx"),
  createdAt: integer("created_at").notNull(),
});

export const LOCATION_KINDS = ["shelf", "drybox", "other"] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export const locations = sqliteTable(
  "locations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    kind: text("kind", { enum: LOCATION_KINDS }).notNull().default("shelf"),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("locations_name_nocase").on(sql`lower(${t.name})`)],
);

export const SPOOL_STATUSES = ["sealed", "open", "empty", "archived"] as const;
export type SpoolStatus = (typeof SPOOL_STATUSES)[number];

export const spools = sqliteTable(
  "spools",
  {
    id: text("id").primaryKey(),
    /** "F-0001": increasing, never reused. The counter lives in `meta`. */
    code: text("code").notNull().unique(),
    filamentId: integer("filament_id")
      .notNull()
      .references(() => filaments.id),
    /** Net grams at registration. Never edited to change the remaining weight: use events. */
    initialWeight: real("initial_weight").notNull(),
    status: text("status", { enum: SPOOL_STATUSES }).notNull(),
    locationId: integer("location_id").references(() => locations.id, { onDelete: "set null" }),
    /** Bambu `tray_uuid`. */
    rfidUuid: text("rfid_uuid"),
    tagUid: text("tag_uid"),
    purchaseDate: text("purchase_date"),
    priceCents: integer("price_cents"),
    currency: text("currency").notNull().default("EUR"),
    shop: text("shop"),
    orderNo: text("order_no"),
    openedAt: integer("opened_at"),
    driedAt: integer("dried_at"),
    notes: text("notes"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    emptiedAt: integer("emptied_at"),
  },
  (t) => [uniqueIndex("spools_rfid_uuid").on(t.rfidUuid), index("spools_filament").on(t.filamentId), index("spools_location").on(t.locationId)],
);

export const EVENT_KINDS = ["created", "weighed", "adjusted", "used", "emptied", "restored", "moved", "opened", "dried"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENT_SOURCES = ["manual", "import", "printer"] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export const spoolEvents = sqliteTable(
  "spool_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    spoolId: text("spool_id")
      .notNull()
      .references(() => spools.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    kind: text("kind", { enum: EVENT_KINDS }).notNull(),
    /** Grams added to the remaining weight (negative = used). 0 for events that do not change the weight. */
    deltaGrams: real("delta_grams").notNull().default(0),
    /** Gross scale reading, only for `weighed`. */
    grossMeasured: real("gross_measured"),
    note: text("note"),
    source: text("source", { enum: EVENT_SOURCES }).notNull().default("manual"),
  },
  (t) => [index("spool_events_spool").on(t.spoolId, t.at)],
);

// ---- import inbox ----

export const IMPORT_KINDS = ["csv", "spoolman", "text"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const IMPORT_STATUSES = ["open", "done", "discarded"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** One import: a batch of draft lines waiting for review. Nothing here is a spool yet. */
export const imports = sqliteTable("imports", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: IMPORT_KINDS }).notNull(),
  /** File name, Spoolman host or empty. Never a name or address from an invoice. */
  label: text("label").notNull().default(""),
  status: text("status", { enum: IMPORT_STATUSES }).notNull(),
  /** Lines of pasted text that were left out (totals, shipping, contact details). */
  ignored: integer("ignored").notNull().default(0),
  note: text("note"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const LINE_STATUSES = ["draft", "confirmed", "discarded"] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];
export const CONFIDENCES = ["sure", "check"] as const;

export const importLines = sqliteTable(
  "import_lines",
  {
    id: text("id").primaryKey(),
    importId: text("import_id")
      .notNull()
      .references(() => imports.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    status: text("status", { enum: LINE_STATUSES }).notNull(),
    confidence: text("confidence", { enum: CONFIDENCES }).notNull(),
    /** The source text of the line, kept so unrecognised lines can be filled in by hand. */
    raw: text("raw").notNull().default(""),
    data: text("data", { mode: "json" }).$type<import("../imports/types.js").ImportLineData>().notNull(),
    /** Why the line needs a look, from parsing. */
    issues: text("issues", { mode: "json" }).$type<string[]>().notNull(),
    /** Chosen existing filament; null means a new filament made from `data`. */
    matchFilamentId: integer("match_filament_id").references(() => filaments.id, { onDelete: "set null" }),
    locationId: integer("location_id").references(() => locations.id, { onDelete: "set null" }),
    /** Spools made when the line was confirmed. */
    spoolIds: text("spool_ids", { mode: "json" }).$type<string[]>().notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("import_lines_import").on(t.importId, t.position)],
);
