import { z } from "zod";
import { and, desc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter } from "../middleware";
import { operatorProcedure, ownerProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, debtViolations, devices, movements, operators } from "../../db/schema";

const DAY_MS = 24 * 3600 * 1000;
const MAX_PERIOD_DAYS = 31;
const DEBT_VIOLATION_SYNC_MS = 5 * 60_000;
let lastDebtViolationSync = 0;

const periodInput = z.object({
  from: z.string(),
  to: z.string(),
});

function parsePeriod(input: { from: string; to: string }) {
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_PERIOD" });
  }
  if (to.getTime() - from.getTime() > MAX_PERIOD_DAYS * DAY_MS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "PERIOD_TOO_LONG" });
  }
  return { from, to };
}

export const reportsRouter = createRouter({
  /** Статистика выдач по сотрудникам: сколько раз брали, кто не брал вообще. */
  holderUsage: ownerProcedure.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        worker: movements.worker,
        action: movements.action,
        occurredAt: movements.occurredAt,
      })
      .from(movements)
      .where(
        or(
          sql`${movements.action} LIKE 'Выдача%'`,
          sql`${movements.action} LIKE 'Замена: выдан%'`,
          sql`${movements.action} LIKE 'Отмена: Выдача%'`,
          sql`${movements.action} LIKE 'Отмена: Замена: выдан%'`,
        ),
      );

    const issueCount = new Map<string, number>();
    const lastIssue = new Map<string, Date>();
    for (const row of rows) {
      const holder = row.worker.trim();
      if (!holder) continue;
      const undo = row.action.startsWith("Отмена:");
      const key = holder.toUpperCase();
      issueCount.set(key, (issueCount.get(key) ?? 0) + (undo ? -1 : 1));
      if (!undo && (!lastIssue.has(key) || row.occurredAt > lastIssue.get(key)!)) {
        lastIssue.set(key, row.occurredAt);
      }
    }

    const allOperators = await db
      .select({ employeeId: operators.employeeId, displayName: operators.displayName, active: operators.active })
      .from(operators);

    const result = allOperators.map((op) => {
      const key = op.employeeId.toUpperCase();
      const count = Math.max(0, issueCount.get(key) ?? 0);
      return {
        employeeId: op.employeeId,
        displayName: op.displayName || op.employeeId,
        active: op.active,
        issues: count,
        lastIssueAt: lastIssue.get(key) ?? null,
      };
    });

    return result.sort((a, b) => b.issues - a.issues || a.displayName.localeCompare(b.displayName, "ru"));
  }),

  /** Предпочтения сотрудников по моделям за всю сохранённую историю. */
  modelPreferences: ownerProcedure.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        worker: movements.worker,
        action: movements.action,
        model: devices.model,
        occurredAt: movements.occurredAt,
      })
      .from(movements)
      .leftJoin(devices, eq(devices.serial, movements.serial))
      .where(
        or(
          sql`${movements.action} LIKE 'Выдача%'`,
          sql`${movements.action} LIKE 'Замена: выдан%'`,
          sql`${movements.action} LIKE 'Отмена: Выдача%'`,
          sql`${movements.action} LIKE 'Отмена: Замена: выдан%'`,
        ),
      )
      .orderBy(movements.occurredAt);

    const grouped = new Map<string, {
      holder: string;
      zebra: number;
      point: number;
      meferi: number;
      lastIssuedAt: Date | null;
    }>();
    for (const row of rows) {
      const holder = row.worker.trim();
      const model = row.model?.trim().toLowerCase();
      if (!holder || (model !== "zebra" && model !== "point" && model !== "meferi")) continue;
      const key = holder.toUpperCase();
      const entry = grouped.get(key) ?? { holder, zebra: 0, point: 0, meferi: 0, lastIssuedAt: null };
      const undo = row.action.startsWith("Отмена:");
      const delta = undo ? -1 : 1;
      if (model === "zebra") entry.zebra += delta;
      else if (model === "point") entry.point += delta;
      else entry.meferi += delta;
      if (!undo && (!entry.lastIssuedAt || row.occurredAt > entry.lastIssuedAt)) {
        entry.lastIssuedAt = row.occurredAt;
      }
      grouped.set(key, entry);
    }

    return [...grouped.values()]
      .map((entry) => {
        const zebra = Math.max(0, entry.zebra);
        const point = Math.max(0, entry.point);
        const meferi = Math.max(0, entry.meferi);
        const best = Math.max(zebra, point, meferi);
        const leaders = [
          zebra === best ? "Zebra" as const : null,
          point === best ? "Point" as const : null,
          meferi === best ? "Meferi" as const : null,
        ].filter((item): item is "Zebra" | "Point" | "Meferi" => item !== null);
        return {
          ...entry,
          zebra,
          point,
          meferi,
          total: zebra + point + meferi,
          preferred: leaders.length === 1 ? leaders[0] : "Одинаково" as const,
        };
      })
      .filter((entry) => entry.total > 0)
      .sort((a, b) => b.total - a.total || a.holder.localeCompare(b.holder, "ru"));
  }),

  /** Движения за период (до 31 суток). */
  movements: operatorProcedure
    .input(
      periodInput.extend({
        serial: z.string().trim().max(60).optional(),
        limit: z.number().int().min(1).max(1000).default(500),
      }),
    )
    .query(async ({ input }) => {
      const { from, to } = parsePeriod(input);
      const db = getDb();
      const conditions = [gte(movements.occurredAt, from), lt(movements.occurredAt, to)];
      if (input.serial) conditions.push(eq(movements.serial, input.serial));
      const rows = await db
        .select({
          id: movements.id,
          serial: movements.serial,
          action: movements.action,
          worker: movements.worker,
          occurredAt: movements.occurredAt,
          operatorEmployeeId: movements.operatorEmployeeId,
          operatorName: operators.displayName,
          terminalId: movements.terminalId,
        })
        .from(movements)
        .leftJoin(operators, eq(operators.employeeId, movements.operatorEmployeeId))
        .where(and(...conditions))
        .orderBy(desc(movements.occurredAt))
        .limit(input.limit);
      return rows;
    }),

  /** Журнал действий сотрудников — только создатель. */
  audit: ownerProcedure
    .input(
      periodInput.extend({
        employeeId: z.string().trim().toUpperCase().max(45).optional(),
        before: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(200).default(100),
      }),
    )
    .query(async ({ input }) => {
      const { from, to } = parsePeriod(input);
      const db = getDb();
      const conditions = [gte(auditEvents.occurredAt, from), lt(auditEvents.occurredAt, to)];
      if (input.employeeId) conditions.push(eq(auditEvents.operatorEmployeeId, input.employeeId));
      if (input.before) conditions.push(sql`${auditEvents.id} < ${input.before}`);
      return db
        .select({
          id: auditEvents.id,
          operatorEmployeeId: auditEvents.operatorEmployeeId,
          operatorName: operators.displayName,
          terminalId: auditEvents.terminalId,
          action: auditEvents.action,
          outcome: auditEvents.outcome,
          details: auditEvents.details,
          occurredAt: auditEvents.occurredAt,
          capturedAt: auditEvents.capturedAt,
        })
        .from(auditEvents)
        .leftJoin(operators, eq(operators.employeeId, auditEvents.operatorEmployeeId))
        .where(and(...conditions))
        .orderBy(desc(auditEvents.id))
        .limit(input.limit);
    }),

  /** Фиксация клиентских действий (экспорт, печать) в аудите. */
  recordAction: ownerProcedure
    .input(
      z.object({
        action: z.enum(["report_export", "fleet_export", "debts_export", "print_act"]),
        details: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (JSON.stringify(input.details).length > 10000) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_ACTION" });
      }
      const db = getDb();
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: input.action,
        details: input.details,
      });
      return { status: "ok" as const };
    }),

  /** Сохранённая история нарушений получателя для предупреждения при выдаче. */
  holderViolations: operatorProcedure
    .input(z.object({ holder: z.string().trim().min(1).max(200) }))
    .query(async ({ input }) => {
      const db = getDb();
      const rows = await db
        .select()
        .from(debtViolations)
        .where(eq(debtViolations.holderKey, input.holder.toUpperCase()))
        .orderBy(desc(debtViolations.id))
        .limit(100);
      return { count: rows.length, latest: rows[0] ?? null };
    }),

  /** Сводная история: сколько просрочек зафиксировано у каждого сотрудника. */
  violationSummary: operatorProcedure.query(async () => {
    const db = getDb();
    const holderKey = debtViolations.holderKey;
    const grouped = db.select({
      count: sql<number>`COUNT(*)`.as("violation_count"),
      latestId: sql<number>`MAX(${debtViolations.id})`.as("latest_id"),
    }).from(debtViolations).groupBy(holderKey).as("grouped");
    const rows = await db.select({ latest: debtViolations, count: grouped.count })
      .from(debtViolations).innerJoin(grouped, eq(debtViolations.id, grouped.latestId));
    return rows.map(({ latest, count }) => ({ holder: latest.holder, count: Number(count), latest }))
      .sort((a, b) => b.count - a.count || a.holder.localeCompare(b.holder, "ru"));
  }),

  /**
   * Реестр должников: сканеры на руках дольше порога.
   * Порог по часам БД (TIMESTAMPDIFF), вычисление просрочки — на клиенте от serverTime:
   * issued_at у старых записей был записан часами постов и может уходить в будущее,
   * сравнение только через SQL даёт ложные попадания.
   */
  debts: operatorProcedure.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        serial: devices.serial,
        model: devices.model,
        holder: devices.holder,
        shift: devices.shift,
        issuedAt: devices.issuedAt,
      })
      .from(devices)
      .where(and(eq(devices.status, "issued"), isNull(devices.deletedAt)))
      .orderBy(devices.issuedAt);
    const serverNow = new Date();
    const nowMs = serverNow.getTime();
    if (
      nowMs - lastDebtViolationSync >= DEBT_VIOLATION_SYNC_MS &&
      rows.some((row) => row.issuedAt && nowMs - row.issuedAt.getTime() > 14 * 3600000)
    ) {
      lastDebtViolationSync = nowMs;
      // Фиксируем нарушения не чаще раза в 5 минут, чтобы частый опрос постов не нагружал БД записью.
      await db.execute(sql`
        INSERT INTO sklad_terminal.debt_violations (violation_key, holder, holder_key, serial, issued_at, overdue_hours)
        SELECT serial || ':' || to_char(to_timestamp(issued_at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               holder, holder_key, serial, issued_at, round((${nowMs}::bigint - issued_at) / 3600000.0, 1)::text
        FROM sklad_terminal.devices WHERE status = 'issued' AND deleted_at IS NULL AND issued_at < ${nowMs - 14 * 3600000}
        ON CONFLICT(violation_key) DO UPDATE SET holder = excluded.holder,
          holder_key = excluded.holder_key, overdue_hours = excluded.overdue_hours
        WHERE (debt_violations.holder, debt_violations.holder_key, debt_violations.overdue_hours)
              IS DISTINCT FROM (excluded.holder, excluded.holder_key, excluded.overdue_hours)
      `);
    }
    return { rows, serverTime: serverNow.toISOString() };
  }),

  /** Текущий парк для экспорта (все активные устройства). */
  fleet: ownerProcedure.query(async () => {
    const db = getDb();
    return db
      .select()
      .from(devices)
      .where(sql`${devices.deletedAt} IS NULL`)
      .orderBy(devices.serial);
  }),
});
