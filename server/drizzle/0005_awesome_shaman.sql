CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`level` text NOT NULL,
	`title_key` text NOT NULL,
	`body_key` text,
	`params` text NOT NULL,
	`link_type` text,
	`link_id` text,
	`dedupe_key` text,
	`created_at` integer NOT NULL,
	`read_at` integer,
	`archived_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_created` ON `notifications` (`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_dedupe` ON `notifications` (`dedupe_key`);--> statement-breakpoint
CREATE TABLE `user_prefs` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`grain` integer DEFAULT true NOT NULL,
	`gradient` integer DEFAULT true NOT NULL,
	`start_page` text DEFAULT 'inventory' NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`notify_prints` integer DEFAULT true NOT NULL,
	`notify_stock` integer DEFAULT true NOT NULL,
	`notify_import` integer DEFAULT true NOT NULL,
	`notify_printer` integer DEFAULT true NOT NULL,
	`low_stock_grams` integer DEFAULT 150 NOT NULL,
	`overview_layout` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
