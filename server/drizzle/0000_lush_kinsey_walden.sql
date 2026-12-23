CREATE TABLE `bambu_account` (
	`id` integer PRIMARY KEY NOT NULL,
	`region` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`uid` text DEFAULT '' NOT NULL,
	`token` text DEFAULT '' NOT NULL,
	`obtained_at` integer,
	`expires_at` integer,
	`needs_login` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `key_wrap` (
	`id` integer PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`salt` text NOT NULL,
	`nonce` text NOT NULL,
	`ciphertext` text NOT NULL,
	`tag` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `printers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`host` text DEFAULT '' NOT NULL,
	`serial` text NOT NULL,
	`access_code` text DEFAULT '' NOT NULL,
	`connection` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
