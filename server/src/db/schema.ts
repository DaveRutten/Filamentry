import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
