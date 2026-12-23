CREATE TABLE `print_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`printer_id` text,
	`printer_name` text NOT NULL,
	`title` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`state` text NOT NULL,
	`percent` real,
	`layer` integer,
	`total_layers` integer,
	`last_seen_at` integer NOT NULL,
	`source` text DEFAULT 'live' NOT NULL,
	`usage_status` text NOT NULL,
	`total_grams` real,
	`cost_time` integer,
	`dedupe_key` text,
	`cloud_status` integer,
	`slots_seen` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`printer_id`) REFERENCES `printers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `print_jobs_dedupe` ON `print_jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `print_jobs_started` ON `print_jobs` (`started_at`);--> statement-breakpoint
CREATE INDEX `print_jobs_printer` ON `print_jobs` (`printer_id`);--> statement-breakpoint
CREATE TABLE `print_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` text NOT NULL,
	`spool_id` text,
	`ams_id` integer,
	`slot_id` integer NOT NULL,
	`grams` real,
	`method` text NOT NULL,
	`material` text,
	`color` text,
	`booked` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `print_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`spool_id`) REFERENCES `spools`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `print_usage_job` ON `print_usage` (`job_id`);--> statement-breakpoint
CREATE INDEX `print_usage_spool` ON `print_usage` (`spool_id`);--> statement-breakpoint
CREATE TABLE `slot_assignments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`printer_id` text NOT NULL,
	`ams_id` integer,
	`slot_id` integer NOT NULL,
	`spool_id` text NOT NULL,
	`assigned_at` integer NOT NULL,
	`ended_at` integer,
	`source` text NOT NULL,
	`tray_type` text,
	`tray_color` text,
	`tray_uuid` text,
	FOREIGN KEY (`printer_id`) REFERENCES `printers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`spool_id`) REFERENCES `spools`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `slot_assignments_active_spool` ON `slot_assignments` (`spool_id`) WHERE "slot_assignments"."ended_at" is null;--> statement-breakpoint
CREATE INDEX `slot_assignments_printer` ON `slot_assignments` (`printer_id`);--> statement-breakpoint
ALTER TABLE `printers` ADD `auto_connect` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Printers that exist before this version were connected by hand; keep following them after a restart.
UPDATE `printers` SET `auto_connect` = 1;
