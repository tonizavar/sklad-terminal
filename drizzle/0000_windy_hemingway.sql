CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_key` text,
	`operator_employee_id` text,
	`operator_session_id` text,
	`terminal_id` text,
	`action` text NOT NULL,
	`outcome` text DEFAULT 'ok' NOT NULL,
	`details` text,
	`occurred_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`captured_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_events_key_unique` ON `audit_events` (`event_key`);--> statement-breakpoint
CREATE INDEX `audit_operator_time_idx` ON `audit_events` (`operator_employee_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `backups` (
	`name` text PRIMARY KEY NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`hidden_at` integer
);
--> statement-breakpoint
CREATE TABLE `counters` (
	`id` text PRIMARY KEY NOT NULL,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `debt_violations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`violation_key` text NOT NULL,
	`holder` text NOT NULL,
	`holder_key` text DEFAULT '' NOT NULL,
	`serial` text NOT NULL,
	`issued_at` integer NOT NULL,
	`overdue_hours` text NOT NULL,
	`returned_at` integer,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `debt_violations_key_unique` ON `debt_violations` (`violation_key`);--> statement-breakpoint
CREATE INDEX `debt_violations_holder_idx` ON `debt_violations` (`holder`);--> statement-breakpoint
CREATE TABLE `devices` (
	`serial` text PRIMARY KEY NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'free' NOT NULL,
	`holder` text DEFAULT '' NOT NULL,
	`holder_key` text DEFAULT '' NOT NULL,
	`shift` text DEFAULT '—' NOT NULL,
	`issued_at` integer,
	`last_move` integer,
	`defect` text DEFAULT '' NOT NULL,
	`version` text DEFAULT 'initial' NOT NULL,
	`deleted_at` integer,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `devices_revision_idx` ON `devices` (`revision`);--> statement-breakpoint
CREATE INDEX `devices_status_idx` ON `devices` (`status`);--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`employee_id` text NOT NULL,
	`successful` integer NOT NULL,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `login_attempts_employee_idx` ON `login_attempts` (`employee_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`serial` text NOT NULL,
	`action` text NOT NULL,
	`worker` text DEFAULT '' NOT NULL,
	`occurred_at` integer NOT NULL,
	`operator_employee_id` text,
	`operator_session_id` text,
	`terminal_id` text,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `movements_event_id_unique` ON `movements` (`event_id`);--> statement-breakpoint
CREATE INDEX `movements_serial_idx` ON `movements` (`serial`);--> statement-breakpoint
CREATE INDEX `movements_occurred_idx` ON `movements` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `operations` (
	`id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`result` text NOT NULL,
	`operator_employee_id` text,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `operator_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`terminal_id` text NOT NULL,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `operator_sessions_token_unique` ON `operator_sessions` (`token_hash`);--> statement-breakpoint
CREATE TABLE `operators` (
	`employee_id` text PRIMARY KEY NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`pin_hash` text NOT NULL,
	`role` text DEFAULT 'operator' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`pin_change_required` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `revision_guard` (
	`valid` integer NOT NULL,
	CONSTRAINT "revision_guard_valid" CHECK("revision_guard"."valid" = 1)
);
--> statement-breakpoint
CREATE TABLE `terminals` (
	`terminal_id` text PRIMARY KEY NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`last_employee_id` text,
	`last_seen_at` integer DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)) NOT NULL
);
