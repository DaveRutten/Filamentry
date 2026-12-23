CREATE TABLE `auth_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`password_mode` text DEFAULT 'always' NOT NULL,
	`oidc_issuer` text DEFAULT '' NOT NULL,
	`oidc_client_id` text DEFAULT '' NOT NULL,
	`oidc_client_secret` text DEFAULT '' NOT NULL,
	`oidc_label` text DEFAULT 'Pocket ID' NOT NULL,
	`oidc_verified_at` integer
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`user_agent` text DEFAULT '' NOT NULL,
	`ip` text DEFAULT '' NOT NULL,
	`method` text DEFAULT 'password' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`display_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`oidc_issuer` text,
	`oidc_sub` text,
	`oidc_linked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);