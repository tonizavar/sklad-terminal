import { sql } from "drizzle-orm";
import { pgSchema, text, integer, serial, jsonb, boolean, customType, index, uniqueIndex, check } from "drizzle-orm/pg-core";

export const warehouse = pgSchema("sklad_terminal");

const epochMilliseconds = customType<{ data: Date; driverData: string }>({
  dataType: () => "bigint",
  toDriver: (value) => String(value.getTime()),
  fromDriver: (value) => new Date(Number(value)),
});
const databaseTime = sql`(floor(extract(epoch from clock_timestamp()) * 1000)::bigint)`;

// --- Устройства (сканеры) -------------------------------------------------

export const devices = warehouse.table(
  "devices",
  {
    serial: text("serial").primaryKey(),
    model: text("model").notNull().default(""),
    status: text("status", { enum: ["free", "issued", "repair"] }).notNull().default("free"),
    holder: text("holder").notNull().default(""),
    holderKey: text("holder_key").notNull().default(""),
    shift: text("shift").notNull().default("—"),
    issuedAt: epochMilliseconds("issued_at"),
    lastMove: epochMilliseconds("last_move"),
    defect: text("defect").notNull().default(""),
    version: text("version").notNull().default("initial"),
    deletedAt: epochMilliseconds("deleted_at"),
    revision: integer("revision").notNull().default(0),
  },
  (t) => [index("devices_revision_idx").on(t.revision), index("devices_status_idx").on(t.status)],
);

// --- Нарушения срока возврата ------------------------------------------------

export const debtViolations = warehouse.table(
  "debt_violations",
  {
    id: serial("id").primaryKey(),
    violationKey: text("violation_key").notNull(),
    holder: text("holder").notNull(),
    holderKey: text("holder_key").notNull().default(""),
    serial: text("serial").notNull(),
    issuedAt: epochMilliseconds("issued_at").notNull(),
    overdueHours: text("overdue_hours").notNull(),
    returnedAt: epochMilliseconds("returned_at"),
    createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
  },
  (t) => [uniqueIndex("debt_violations_key_unique").on(t.violationKey), index("debt_violations_holder_idx").on(t.holder)],
);

// --- Журнал движений -------------------------------------------------------

export const movements = warehouse.table(
  "movements",
  {
    id: serial("id").primaryKey(),
    eventId: text("event_id").notNull(),
    serial: text("serial").notNull(),
    action: text("action").notNull(),
    worker: text("worker").notNull().default(""),
    occurredAt: epochMilliseconds("occurred_at").notNull(),
    operatorEmployeeId: text("operator_employee_id"),
    operatorSessionId: text("operator_session_id"),
    terminalId: text("terminal_id"),
    createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
  },
  (t) => [
    uniqueIndex("movements_event_id_unique").on(t.eventId),
    index("movements_serial_idx").on(t.serial),
    index("movements_occurred_idx").on(t.occurredAt),
  ],
);

// --- Идемпотентность операций ----------------------------------------------

export const operations = warehouse.table("operations", {
  id: text("id").primaryKey(),
  payload: jsonb("payload").notNull(),
  result: jsonb("result").notNull(),
  operatorEmployeeId: text("operator_employee_id"),
  createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
});

// --- Операторы, сессии, попытки входа ---------------------------------------

export const operators = warehouse.table("operators", {
  employeeId: text("employee_id").primaryKey(),
  displayName: text("display_name").notNull().default(""),
  pinHash: text("pin_hash").notNull(),
  role: text("role", { enum: ["owner", "operator"] }).notNull().default("operator"),
  active: boolean("active").notNull().default(true),
  pinChangeRequired: boolean("pin_change_required").notNull().default(false),
  createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
});

export const operatorSessions = warehouse.table(
  "operator_sessions",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    terminalId: text("terminal_id").notNull(),
    createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
    expiresAt: epochMilliseconds("expires_at").notNull(),
    revokedAt: epochMilliseconds("revoked_at"),
  },
  (t) => [uniqueIndex("operator_sessions_token_unique").on(t.tokenHash)],
);

export const loginAttempts = warehouse.table(
  "login_attempts",
  {
    id: serial("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    successful: boolean("successful").notNull(),
    createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
  },
  (t) => [index("login_attempts_employee_idx").on(t.employeeId, t.createdAt)],
);

// --- Аудит действий ---------------------------------------------------------

export const auditEvents = warehouse.table(
  "audit_events",
  {
    id: serial("id").primaryKey(),
    eventKey: text("event_key"),
    operatorEmployeeId: text("operator_employee_id"),
    operatorSessionId: text("operator_session_id"),
    terminalId: text("terminal_id"),
    action: text("action").notNull(),
    outcome: text("outcome").notNull().default("ok"),
    details: jsonb("details"),
    occurredAt: epochMilliseconds("occurred_at").notNull().default(databaseTime),
    capturedAt: epochMilliseconds("captured_at"),
  },
  (t) => [
    uniqueIndex("audit_events_key_unique").on(t.eventKey),
    index("audit_operator_time_idx").on(t.operatorEmployeeId, t.occurredAt),
  ],
);

// --- Серверные снимки --------------------------------------------------------

export const backups = warehouse.table("backups", {
  name: text("name").primaryKey(),
  snapshot: jsonb("snapshot").notNull(),
  createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
  hiddenAt: epochMilliseconds("hidden_at"),
});

// --- Счётчик ревизий (дельта-синхронизация) ----------------------------------

export const counters = warehouse.table("counters", {
  id: text("id").primaryKey(),
  value: integer("value").notNull().default(0),
});

// --- Рабочие посты (heartbeat) ------------------------------------------------

export const terminals = warehouse.table("terminals", {
  terminalId: text("terminal_id").primaryKey(),
  label: text("label").notNull().default(""),
  lastEmployeeId: text("last_employee_id"),
  lastSeenAt: epochMilliseconds("last_seen_at").notNull().default(databaseTime),
});

// A failed guard rolls back the transaction if the revision changed after validation.
export const revisionGuard = warehouse.table("revision_guard", {
  valid: integer("valid").notNull(),
}, (t) => [check("revision_guard_valid", sql`${t.valid} = 1`)]);

export const registrationRequests = warehouse.table("registration_requests", {
  employeeId: text("employee_id").primaryKey(),
  displayName: text("display_name").notNull(),
  pinHash: text("pin_hash").notNull(),
  createdAt: epochMilliseconds("created_at").notNull().default(databaseTime),
});
