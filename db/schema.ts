import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, index, uniqueIndex, check } from "drizzle-orm/sqlite-core";

// --- Устройства (сканеры) -------------------------------------------------

export const devices = sqliteTable(
  "devices",
  {
    serial: text("serial").primaryKey(),
    model: text("model").notNull().default(""),
    status: text("status", { enum: ["free", "issued", "repair"] }).notNull().default("free"),
    holder: text("holder").notNull().default(""),
    holderKey: text("holder_key").notNull().default(""),
    shift: text("shift").notNull().default("—"),
    issuedAt: integer("issued_at", { mode: "timestamp_ms" }),
    lastMove: integer("last_move", { mode: "timestamp_ms" }),
    defect: text("defect").notNull().default(""),
    version: text("version").notNull().default("initial"),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    revision: integer("revision").notNull().default(0),
  },
  (t) => [index("devices_revision_idx").on(t.revision), index("devices_status_idx").on(t.status)],
);

// --- Нарушения срока возврата ------------------------------------------------

export const debtViolations = sqliteTable(
  "debt_violations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    violationKey: text("violation_key").notNull(),
    holder: text("holder").notNull(),
    holderKey: text("holder_key").notNull().default(""),
    serial: text("serial").notNull(),
    issuedAt: integer("issued_at", { mode: "timestamp_ms" }).notNull(),
    overdueHours: text("overdue_hours").notNull(),
    returnedAt: integer("returned_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
  },
  (t) => [uniqueIndex("debt_violations_key_unique").on(t.violationKey), index("debt_violations_holder_idx").on(t.holder)],
);

// --- Журнал движений -------------------------------------------------------

export const movements = sqliteTable(
  "movements",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: text("event_id").notNull(),
    serial: text("serial").notNull(),
    action: text("action").notNull(),
    worker: text("worker").notNull().default(""),
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" }).notNull(),
    operatorEmployeeId: text("operator_employee_id"),
    operatorSessionId: text("operator_session_id"),
    terminalId: text("terminal_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
  },
  (t) => [
    uniqueIndex("movements_event_id_unique").on(t.eventId),
    index("movements_serial_idx").on(t.serial),
    index("movements_occurred_idx").on(t.occurredAt),
  ],
);

// --- Идемпотентность операций ----------------------------------------------

export const operations = sqliteTable("operations", {
  id: text("id").primaryKey(),
  payload: text("payload", { mode: "json" }).notNull(),
  result: text("result", { mode: "json" }).notNull(),
  operatorEmployeeId: text("operator_employee_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
});

// --- Операторы, сессии, попытки входа ---------------------------------------

export const operators = sqliteTable("operators", {
  employeeId: text("employee_id").primaryKey(),
  displayName: text("display_name").notNull().default(""),
  pinHash: text("pin_hash").notNull(),
  role: text("role", { enum: ["owner", "operator"] }).notNull().default("operator"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  pinChangeRequired: integer("pin_change_required", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
});

export const operatorSessions = sqliteTable(
  "operator_sessions",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    terminalId: text("terminal_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("operator_sessions_token_unique").on(t.tokenHash)],
);

export const loginAttempts = sqliteTable(
  "login_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    employeeId: text("employee_id").notNull(),
    successful: integer("successful", { mode: "boolean" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
  },
  (t) => [index("login_attempts_employee_idx").on(t.employeeId, t.createdAt)],
);

// --- Аудит действий ---------------------------------------------------------

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventKey: text("event_key"),
    operatorEmployeeId: text("operator_employee_id"),
    operatorSessionId: text("operator_session_id"),
    terminalId: text("terminal_id"),
    action: text("action").notNull(),
    outcome: text("outcome").notNull().default("ok"),
    details: text("details", { mode: "json" }),
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
    capturedAt: integer("captured_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("audit_events_key_unique").on(t.eventKey),
    index("audit_operator_time_idx").on(t.operatorEmployeeId, t.occurredAt),
  ],
);

// --- Серверные снимки --------------------------------------------------------

export const backups = sqliteTable("backups", {
  name: text("name").primaryKey(),
  snapshot: text("snapshot", { mode: "json" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
  hiddenAt: integer("hidden_at", { mode: "timestamp_ms" }),
});

// --- Счётчик ревизий (дельта-синхронизация) ----------------------------------

export const counters = sqliteTable("counters", {
  id: text("id").primaryKey(),
  value: integer("value").notNull().default(0),
});

// --- Рабочие посты (heartbeat) ------------------------------------------------

export const terminals = sqliteTable("terminals", {
  terminalId: text("terminal_id").primaryKey(),
  label: text("label").notNull().default(""),
  lastEmployeeId: text("last_employee_id"),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull().default(sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`),
});

// A failed guard aborts the full D1 batch if the revision changed after validation.
export const revisionGuard = sqliteTable("revision_guard", {
  valid: integer("valid").notNull(),
}, (t) => [check("revision_guard_valid", sql`${t.valid} = 1`)]);
