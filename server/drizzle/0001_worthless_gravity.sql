CREATE TABLE `filaments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`manufacturer_id` integer NOT NULL,
	`line` text DEFAULT '' NOT NULL,
	`material` text NOT NULL,
	`color_name` text NOT NULL,
	`colors` text NOT NULL,
	`finish` text,
	`diameter` real DEFAULT 1.75 NOT NULL,
	`density` real,
	`net_weight` real DEFAULT 1000 NOT NULL,
	`spool_weight` real,
	`bambu_idx` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`manufacturer_id`) REFERENCES `manufacturers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `locations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'shelf' NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `locations_name_nocase` ON `locations` (lower("name"));--> statement-breakpoint
CREATE TABLE `manufacturers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`empty_spool_weight` real,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `manufacturers_name_nocase` ON `manufacturers` (lower("name"));--> statement-breakpoint
CREATE TABLE `spool_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`spool_id` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`delta_grams` real DEFAULT 0 NOT NULL,
	`gross_measured` real,
	`note` text,
	`source` text DEFAULT 'manual' NOT NULL,
	FOREIGN KEY (`spool_id`) REFERENCES `spools`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `spool_events_spool` ON `spool_events` (`spool_id`,`at`);--> statement-breakpoint
CREATE TABLE `spools` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`filament_id` integer NOT NULL,
	`initial_weight` real NOT NULL,
	`status` text NOT NULL,
	`location_id` integer,
	`rfid_uuid` text,
	`tag_uid` text,
	`purchase_date` text,
	`price_cents` integer,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`shop` text,
	`order_no` text,
	`opened_at` integer,
	`dried_at` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`emptied_at` integer,
	FOREIGN KEY (`filament_id`) REFERENCES `filaments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `spools_code_unique` ON `spools` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `spools_rfid_uuid` ON `spools` (`rfid_uuid`);--> statement-breakpoint
CREATE INDEX `spools_filament` ON `spools` (`filament_id`);--> statement-breakpoint
CREATE INDEX `spools_location` ON `spools` (`location_id`);