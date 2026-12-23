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

// ---- sign-in ----

/** The one admin user. Single-user for now; the table shape allows more later. */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(), // scrypt$N$r$p$salt$hash, parameters stored with the hash
  oidcIssuer: text("oidc_issuer"),
  oidcSub: text("oidc_sub"),
  oidcLinkedAt: integer("oidc_linked_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Browser sessions. Only a SHA-256 of the cookie token is stored. */
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    ip: text("ip").notNull().default(""),
    method: text("method", { enum: ["password", "oidc", "setup"] }).notNull().default("password"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Single row (id = 1): password login mode and the optional OpenID Connect provider. */
export const authSettings = sqliteTable("auth_settings", {
  id: integer("id").primaryKey(),
  passwordMode: text("password_mode", { enum: ["always", "lan", "off"] }).notNull().default("always"),
  oidcIssuer: text("oidc_issuer").notNull().default(""),
  oidcClientId: text("oidc_client_id").notNull().default(""),
  oidcClientSecret: text("oidc_client_secret").notNull().default(""), // encrypted
  oidcLabel: text("oidc_label").notNull().default("Pocket ID"),
  /** Set after a complete OIDC sign-in or link worked once. Needed before password login can be turned off. */
  oidcVerifiedAt: integer("oidc_verified_at"),
});
