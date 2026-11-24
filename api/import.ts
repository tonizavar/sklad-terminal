import { timingSafeEqual, createHash } from "node:crypto";
import type { Context } from "hono";
import { getTableColumns, getTableName } from "drizzle-orm";
import type { Bindings } from "./boot";
import * as schema from "../db/schema";

const tables = [
  schema.auditEvents, schema.backups, schema.counters, schema.debtViolations,
  schema.devices, schema.loginAttempts, schema.movements, schema.operations,
  schema.operators, schema.terminals,
] as const;

const columnsByTable = new Map(tables.map((table) => [
  getTableName(table),
  new Set(Object.values(getTableColumns(table)).map((column) => column.name)),
]));

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function importRows(c: Context<{ Bindings: Bindings }>) {
  const secret = c.env.IMPORT_SECRET;
  const authorization = c.req.header("Authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return c.notFound();
  }

  const { table, columns, rows } = await c.req.json();
  const allowed = columnsByTable.get(table);
  if (
    !allowed || !Array.isArray(columns) || !columns.length ||
    !columns.every((column) => allowed.has(column)) ||
    !Array.isArray(rows) || !rows.length || rows.length > 75 ||
    !rows.every((row) => Array.isArray(row) && row.length === columns.length &&
      row.every((value) => value === null || typeof value === "string" || typeof value === "number"))
  ) {
    return c.json({ error: "Invalid import batch" }, 400);
  }
  const query = c.env.DB.prepare(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) ` +
      `VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT DO NOTHING`,
  );
  const results = await c.env.DB.batch(rows.map((row) => query.bind(...row)));
  return c.json({
    processed: rows.length,
    inserted: results.reduce((sum, result) => sum + result.meta.changes, 0),
  });
}
