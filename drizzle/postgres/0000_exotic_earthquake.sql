CREATE SCHEMA "sklad_terminal";
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."audit_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_key" text,
	"operator_employee_id" text,
	"operator_session_id" text,
	"terminal_id" text,
	"action" text NOT NULL,
	"outcome" text DEFAULT 'ok' NOT NULL,
	"details" jsonb,
	"occurred_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL,
	"captured_at" bigint
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."backups" (
	"name" text PRIMARY KEY NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL,
	"hidden_at" bigint
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."counters" (
	"id" text PRIMARY KEY NOT NULL,
	"value" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."debt_violations" (
	"id" serial PRIMARY KEY NOT NULL,
	"violation_key" text NOT NULL,
	"holder" text NOT NULL,
	"holder_key" text DEFAULT '' NOT NULL,
	"serial" text NOT NULL,
	"issued_at" bigint NOT NULL,
	"overdue_hours" text NOT NULL,
	"returned_at" bigint,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."devices" (
	"serial" text PRIMARY KEY NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'free' NOT NULL,
	"holder" text DEFAULT '' NOT NULL,
	"holder_key" text DEFAULT '' NOT NULL,
	"shift" text DEFAULT '—' NOT NULL,
	"issued_at" bigint,
	"last_move" bigint,
	"defect" text DEFAULT '' NOT NULL,
	"version" text DEFAULT 'initial' NOT NULL,
	"deleted_at" bigint,
	"revision" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."login_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" text NOT NULL,
	"successful" boolean NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"serial" text NOT NULL,
	"action" text NOT NULL,
	"worker" text DEFAULT '' NOT NULL,
	"occurred_at" bigint NOT NULL,
	"operator_employee_id" text,
	"operator_session_id" text,
	"terminal_id" text,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."operations" (
	"id" text PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"operator_employee_id" text,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."operator_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"employee_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"terminal_id" text NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL,
	"expires_at" bigint NOT NULL,
	"revoked_at" bigint
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."operators" (
	"employee_id" text PRIMARY KEY NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"pin_hash" text NOT NULL,
	"role" text DEFAULT 'operator' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"pin_change_required" boolean DEFAULT false NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."revision_guard" (
	"valid" integer NOT NULL,
	CONSTRAINT "revision_guard_valid" CHECK ("sklad_terminal"."revision_guard"."valid" = 1)
);
--> statement-breakpoint
CREATE TABLE "sklad_terminal"."terminals" (
	"terminal_id" text PRIMARY KEY NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"last_employee_id" text,
	"last_seen_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "audit_events_key_unique" ON "sklad_terminal"."audit_events" USING btree ("event_key");--> statement-breakpoint
CREATE INDEX "audit_operator_time_idx" ON "sklad_terminal"."audit_events" USING btree ("operator_employee_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "debt_violations_key_unique" ON "sklad_terminal"."debt_violations" USING btree ("violation_key");--> statement-breakpoint
CREATE INDEX "debt_violations_holder_idx" ON "sklad_terminal"."debt_violations" USING btree ("holder");--> statement-breakpoint
CREATE INDEX "devices_revision_idx" ON "sklad_terminal"."devices" USING btree ("revision");--> statement-breakpoint
CREATE INDEX "devices_status_idx" ON "sklad_terminal"."devices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "login_attempts_employee_idx" ON "sklad_terminal"."login_attempts" USING btree ("employee_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "movements_event_id_unique" ON "sklad_terminal"."movements" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "movements_serial_idx" ON "sklad_terminal"."movements" USING btree ("serial");--> statement-breakpoint
CREATE INDEX "movements_occurred_idx" ON "sklad_terminal"."movements" USING btree ("occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "operator_sessions_token_unique" ON "sklad_terminal"."operator_sessions" USING btree ("token_hash");