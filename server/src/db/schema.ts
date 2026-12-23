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
  /** Connect on startup. Set by Connect, cleared by Disconnect. */
  autoConnect: integer("auto_connect", { mode: "boolean" }).notNull().default(false),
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

// ---- printer slots and usage ----

export const ASSIGNMENT_SOURCES = ["rfid", "manual", "suggestion-confirmed"] as const;
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number];

/**
 * Which spool sits in which slot. A row stays "active" (endedAt null) until the spool is taken out or the tray
 * changes; ended rows are the slot history. The tray fields are the fingerprint used to notice a swap.
 */
export const slotAssignments = sqliteTable(
  "slot_assignments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    printerId: text("printer_id")
      .notNull()
      .references(() => printers.id, { onDelete: "cascade" }),
    /** AMS unit id; null = the external spool holder. */
    amsId: integer("ams_id"),
    slotId: integer("slot_id").notNull(),
    spoolId: text("spool_id")
      .notNull()
      .references(() => spools.id, { onDelete: "cascade" }),
    assignedAt: integer("assigned_at").notNull(),
    endedAt: integer("ended_at"),
    source: text("source", { enum: ASSIGNMENT_SOURCES }).notNull(),
    trayType: text("tray_type"),
    /** "#RRGGBB" */
    trayColor: text("tray_color"),
    trayUuid: text("tray_uuid"),
  },
  (t) => [
    uniqueIndex("slot_assignments_active_spool").on(t.spoolId).where(sql`${t.endedAt} is null`),
    index("slot_assignments_printer").on(t.printerId),
  ],
);

export const JOB_STATES = ["running", "finished", "failed", "cancelled", "unknown"] as const;
export type JobState = (typeof JOB_STATES)[number];
/**
 * pending: ended, usage not resolved yet (waiting for the cloud task). booked: usage events written.
 * unknown: no cloud data, grams are filled in by hand. not_booked: imported past job, nothing booked.
 * skipped: the user decided not to book it.
 */
export const USAGE_STATUSES = ["pending", "booked", "unknown", "not_booked", "skipped"] as const;
export type UsageStatus = (typeof USAGE_STATUSES)[number];
export const JOB_SOURCES = ["live", "backfill"] as const;
export type JobSource = (typeof JOB_SOURCES)[number];

export interface SlotSeen {
  amsId: number | null;
  slotId: number;
  /** The spool in that slot when the slot was first used in this job. */
  spoolId: string | null;
}

export const printJobs = sqliteTable(
  "print_jobs",
  {
    id: text("id").primaryKey(),
    /** Null after the printer was removed; the name below stays. */
    printerId: text("printer_id").references(() => printers.id, { onDelete: "set null" }),
    printerName: text("printer_name").notNull(),
    title: text("title").notNull(),
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at"),
    state: text("state", { enum: JOB_STATES }).notNull(),
    percent: real("percent"),
    layer: integer("layer"),
    totalLayers: integer("total_layers"),
    lastSeenAt: integer("last_seen_at").notNull(),
    source: text("source", { enum: JOB_SOURCES }).notNull().default("live"),
    usageStatus: text("usage_status", { enum: USAGE_STATUSES }).notNull(),
    /** Grams for the whole print from the cloud task (slicer). */
    totalGrams: real("total_grams"),
    /** Seconds, from the cloud task. */
    costTime: integer("cost_time"),
    /** Cloud task id, or "deviceId:startTime" when the task has no id. Unique, so a job is never booked twice. */
    dedupeKey: text("dedupe_key"),
    /** Raw numeric status of the cloud task (meaning to verify). */
    cloudStatus: integer("cloud_status"),
    /** Slots seen in use while the job ran (JSON). */
    slotsSeen: text("slots_seen", { mode: "json" }).$type<SlotSeen[]>().notNull().default(sql`'[]'`),
  },
  (t) => [uniqueIndex("print_jobs_dedupe").on(t.dedupeKey), index("print_jobs_started").on(t.startedAt), index("print_jobs_printer").on(t.printerId)],
);

export const USAGE_METHODS = ["slicer", "slicer-scaled", "gcode", "manual"] as const;
export type UsageMethod = (typeof USAGE_METHODS)[number];

export const printUsage = sqliteTable(
  "print_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: text("job_id")
      .notNull()
      .references(() => printJobs.id, { onDelete: "cascade" }),
    /** Null = used a slot without a known spool ("unassigned"). */
    spoolId: text("spool_id").references(() => spools.id, { onDelete: "set null" }),
    amsId: integer("ams_id"),
    slotId: integer("slot_id").notNull(),
    /** Null = unknown, to be filled in by hand. */
    grams: real("grams"),
    method: text("method", { enum: USAGE_METHODS }).notNull(),
    /** Slicer filament type and colour, for display when no spool is known. */
    material: text("material"),
    color: text("color"),
    /** True while a `used` event for exactly `grams` exists on `spoolId`. */
    booked: integer("booked", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("print_usage_job").on(t.jobId), index("print_usage_spool").on(t.spoolId)],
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

// ---- preferences and notifications ----

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

/** Per-user preferences. A user without a row has the defaults. */
export const userPrefs = sqliteTable("user_prefs", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  theme: text("theme", { enum: THEMES }).notNull().default("system"),
  grain: integer("grain", { mode: "boolean" }).notNull().default(true),
  gradient: integer("gradient", { mode: "boolean" }).notNull().default(true),
  /** Route name without "#/". The column default is the old "inventory"; PrefsService writes "overview" for new rows. */
  startPage: text("start_page").notNull().default("inventory"),
  /** ISO 4217 code. Display only: nothing is converted. */
  currency: text("currency").notNull().default("EUR"),
  notifyPrints: integer("notify_prints", { mode: "boolean" }).notNull().default(true),
  notifyStock: integer("notify_stock", { mode: "boolean" }).notNull().default(true),
  notifyImport: integer("notify_import", { mode: "boolean" }).notNull().default(true),
  notifyPrinter: integer("notify_printer", { mode: "boolean" }).notNull().default(true),
  /** A spool counts as running low below this many grams (or below 15 % of its net weight). */
  lowStockGrams: integer("low_stock_grams").notNull().default(150),
  /** Opaque JSON of the overview tiles. Owned by the web app. */
  overviewLayout: text("overview_layout", { mode: "json" }).$type<unknown>(),
  updatedAt: integer("updated_at").notNull(),
});

export const NOTIFICATION_KINDS = ["print", "stock", "import", "printer"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NOTIFICATION_LEVELS = ["info", "good", "warning", "error"] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];
export const NOTIFICATION_LINKS = ["spool", "job", "import", "printer", "prints"] as const;
export type NotificationLink = (typeof NOTIFICATION_LINKS)[number];

/**
 * Notifications of the installation. `userId` is null for the single-user case: everyone who signs in sees them.
 * Texts are i18n keys with parameters, translated in the web app. `createdAt` moves forward when the same
 * subject (`dedupeKey`) is notified again while the notification is unread.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    level: text("level", { enum: NOTIFICATION_LEVELS }).notNull(),
    titleKey: text("title_key").notNull(),
    bodyKey: text("body_key"),
    params: text("params", { mode: "json" }).$type<Record<string, string | number>>().notNull(),
    linkType: text("link_type", { enum: NOTIFICATION_LINKS }),
    linkId: text("link_id"),
    dedupeKey: text("dedupe_key"),
    createdAt: integer("created_at").notNull(),
    readAt: integer("read_at"),
    archivedAt: integer("archived_at"),
  },
  (t) => [index("notifications_created").on(t.createdAt), index("notifications_dedupe").on(t.dedupeKey)],
);
