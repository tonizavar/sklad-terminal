import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter } from "../middleware";
import { operatorProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, counters, debtViolations, devices, movements, operations, revisionGuard } from "../../db/schema";
import { scannerModelForSerial, scannerSerialError, MAX_DEVICE_OPERATION_SIZE, SERIAL_PATTERN, type ApplyResult, type DeviceState } from "../../contracts/types";

const deviceStateSchema = z.object({
  serial: z.string().regex(SERIAL_PATTERN),
  model: z.string().max(100).default(""),
  status: z.enum(["free", "issued", "repair"]),
  holder: z.string().max(200).default(""),
  shift: z.string().max(20).default("—"),
  issuedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  lastMove: z.string().nullable().default(null),
  defect: z.string().max(2000).default(""),
  version: z.string().max(255),
  deletedAt: z.string().nullable().default(null),
});

const changeSchema = z.object({
  serial: z.string().regex(SERIAL_PATTERN),
  before: deviceStateSchema.nullable(),
  after: deviceStateSchema.nullable(),
  action: z.string().min(1).max(2200),
  worker: z.string().max(200).default(""),
  ts: z.string().max(60),
});

function toState(row: typeof devices.$inferSelect): DeviceState {
  return {
    serial: row.serial,
    model: row.model,
    status: row.status,
    holder: row.holder,
    shift: row.shift,
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    lastMove: row.lastMove ? row.lastMove.toISOString() : null,
    defect: row.defect,
    version: row.version,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

function normalizeHolder(holder: string): string {
  return holder.trim().toUpperCase();
}

function classifyAction(before: DeviceState | null, after: DeviceState | null): string {
  if (!after) return "retire";
  if (!before) return "register";
  if (after.status === "repair" && before.status !== "repair") return "repair";
  if (before.status === "repair" && after.status !== "repair") return "repair_complete";
  if (before.status === "issued" && after.status === "free") return "return";
  if (after.status === "issued" && normalizeHolder(before.holder) !== normalizeHolder(after.holder)) return "issue";
  return "device_update";
}

export const devicesRouter = createRouter({
  /** Полный снимок или дельта по курсору ревизии (включая списанные). */
  pull: operatorProcedure.input(z.object({ after: z.number().int().min(0).default(0) })).query(async ({ input }) => {
    return getDb().transaction(async (db) => {
      const [counter] = await db.select({ value: counters.value }).from(counters).where(eq(counters.id, "device_revision"));
      const cursor = counter?.value ?? 0;
      const after = input.after > cursor ? 0 : input.after;
      const rows = await db.select().from(devices).where(after === 0 ? undefined : gt(devices.revision, after)).orderBy(asc(devices.serial));
      return {
        cursor,
        full: after === 0,
        devices: rows.map((r) => ({ ...toState(r), revision: r.revision })),
      };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }),

  /** История устройства. */
  history: operatorProcedure
    .input(z.object({ serial: z.string().regex(SERIAL_PATTERN), limit: z.number().int().min(1).max(200).default(50) }))
    .query(async ({ input }) => {
      const db = getDb();
      return db
        .select()
        .from(movements)
        .where(eq(movements.serial, input.serial))
        .orderBy(desc(movements.id))
        .limit(input.limit);
    }),

  /**
   * Атомарная операция: проверка версий → применение → журнал → аудит.
   * Повтор с тем же идентификатором возвращает прежний результат.
   */
  applyOperation: operatorProcedure
    .input(
      z.object({
        id: z.string().min(8).max(200),
        terminalId: z.string().min(8).max(100),
        employeeId: z.string().optional(),
        changes: z.array(changeSchema).min(1).max(MAX_DEVICE_OPERATION_SIZE),
      }),
    )
    .mutation(async ({ input, ctx }): Promise<ApplyResult> => {
      const db = getDb();
      if (input.employeeId && input.employeeId !== ctx.session.employeeId) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Войдите под учётной записью оператора этой операции." });
      }
      if (input.terminalId !== ctx.session.terminalId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Terminal does not match session" });
      }
      const serials = input.changes.map((c) => c.serial);
      if (input.changes.some((c) => (c.before && c.before.serial !== c.serial) ||
          (c.after && c.after.serial !== c.serial))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Серийный номер не совпадает с записью устройства." });
      }
      if (new Set(serials).size !== serials.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Duplicate serial" });
      }
      // Права: регистрация нового устройства и списание — только создатель.
      if (ctx.session.role !== "owner") {
        for (const c of input.changes) {
          if (
            c.before === null ||
            c.after === null ||
            c.before.status === "repair" ||
            c.after.status === "repair"
          ) {
            throw new TRPCError({ code: "FORBIDDEN", message: "OWNER_REQUIRED" });
          }
        }
      }
      // Сервер повторно проверяет формат: обойти защиту прямым запросом нельзя.
      for (const c of input.changes) {
        if (c.before === null && (!c.after || !scannerModelForSerial(c.serial))) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: scannerSerialError(c.serial) ?? "Сканер не может быть зарегистрирован",
          });
        }
      }
      const payload = { changes: input.changes, terminal: input.terminalId, operator: ctx.session.employeeId };

      for (let attempt = 0; attempt < 4; attempt++) {
        const [[counter], [previous]] = await Promise.all([
          db.select().from(counters).where(eq(counters.id, "device_revision")),
          db.select().from(operations).where(eq(operations.id, input.id)).limit(1),
        ]);
        if (previous) {
          if (previous.payload === null) {
            throw new TRPCError({ code: "CONFLICT", message: "Операция уже записана в архиве без исходных данных." });
          }
          if (!isDeepStrictEqual(previous.payload, payload)) {
            throw new TRPCError({ code: "CONFLICT", message: "Operation identifier reused" });
          }
          return previous.result as ApplyResult;
        }

        const base = counter?.value ?? 0;
        const firstRevision = base + 1;
        const writes: { getSQL: () => ReturnType<typeof sql> }[] = [
          db.insert(revisionGuard).values({
            valid: sql`CASE WHEN COALESCE((SELECT value FROM sklad_terminal.counters WHERE id = 'device_revision'), 0) = ${base} THEN 1 ELSE 0 END`,
          }),
          db.delete(revisionGuard),
          db.insert(counters)
            .values({ id: "device_revision", value: base + input.changes.length })
            .onConflictDoUpdate({ target: counters.id, set: { value: base + input.changes.length } }),
        ];
        const mismatches: string[] = [];
        const rows = await db.select().from(devices).where(inArray(devices.serial, serials));
        const currentRows = new Map(rows.map((row) => [row.serial, row]));
        for (const c of input.changes) {
          const row = currentRows.get(c.serial);
          if (row && ctx.session.role !== "owner" && (row.deletedAt || row.status === "repair")) {
            throw new TRPCError({ code: "FORBIDDEN", message: "OWNER_REQUIRED" });
          }
          if (c.after === null && row && (row.status !== "free" || row.deletedAt)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Удалить можно только свободный сканер. Сначала примите его или верните из ремонта.",
            });
          }
          const expected = c.before;
          if (expected === null) {
            if (row) mismatches.push(c.serial);
          } else if (!row || row.version !== expected.version) {
            mismatches.push(c.serial);
          }
          // Один сотрудник — один сканер на руках (вне этой же операции).
          const desired = c.after;
          if (desired && desired.status === "issued") {
            const holder = normalizeHolder(desired.holder);
            if (!holder) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Укажите сотрудника для выдачи сканера.",
              });
            }
            const duplicates = await db
              .select({ serial: devices.serial })
              .from(devices)
              .where(
                or(
                  eq(devices.serial, holder),
                  and(
                    eq(devices.status, "issued"),
                    isNull(devices.deletedAt),
                    eq(devices.holderKey, holder),
                    ne(devices.serial, c.serial),
                  ),
                ),
              );
            if (serials.includes(holder) || duplicates.some((device) => device.serial === holder)) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "Это номер сканера. Отсканируйте бейдж сотрудника." });
            }
            for (const dup of duplicates) {
              const covered = input.changes.find((x) => x.serial === dup.serial);
              const freed =
                covered &&
                (covered.after === null ||
                  covered.after.status !== "issued" ||
                  normalizeHolder(covered.after.holder) !== holder);
              if (!freed) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: `У сотрудника «${desired.holder.trim()}» уже есть сканер ${dup.serial}. Сначала примите его на склад.`,
                });
              }
            }
            // Два устройства внутри одной операции одному получателю — тоже конфликт.
            const twin = input.changes.find(
              (x) =>
                x.serial !== c.serial &&
                x.after !== null &&
                x.after.status === "issued" &&
                normalizeHolder(x.after.holder) === holder,
            );
            if (twin) {
              throw new TRPCError({
                code: "CONFLICT",
                message: `Сотруднику «${desired.holder.trim()}» нельзя выдать несколько сканеров в одной операции.`,
              });
            }
          }
        }

        let result: ApplyResult;
        if (mismatches.length > 0) {
          result = { status: "conflict", serials: [...new Set(mismatches)] };
          writes.push(db.insert(auditEvents).values({
            eventKey: `${input.id}:conflict`,
            operatorEmployeeId: ctx.session.employeeId,
            operatorSessionId: ctx.session.sessionId,
            terminalId: input.terminalId,
            action: "device_operation",
            outcome: "conflict",
            details: result,
          }));
        } else {
          const now = new Date();
          const newDevices: (typeof devices.$inferInsert)[] = [];
          const movementRows: (typeof movements.$inferInsert)[] = [];
          const auditRows: (typeof auditEvents.$inferInsert)[] = [];
          for (const [index, c] of input.changes.entries()) {
            const row = currentRows.get(c.serial);
            const realBefore = row ? toState(row) : null;
            const desired = c.after
              ? {
                  ...c.after, serial: c.serial,
                  model: realBefore
                    ? ctx.session.role === "owner" ? c.after.model : realBefore.model
                    : scannerModelForSerial(c.serial)!,
                  defect: realBefore && ctx.session.role !== "owner" ? realBefore.defect : c.after.defect,
                }
              : null;
            const version = `${input.id}:${c.serial}`;
            const revision = firstRevision + index;
            let issuedAt: Date | null = desired?.status === "issued" ? now : null;
            if (desired?.status === "issued" && realBefore?.status === "issued"
                && normalizeHolder(desired.holder) === normalizeHolder(realBefore.holder) && row?.issuedAt) {
              issuedAt = row.issuedAt;
            }
            if (desired?.status === "issued" && realBefore?.status === "free" && c.action.startsWith("Отмена:")) {
              const [prior] = await db.select({ details: auditEvents.details }).from(auditEvents)
                .where(eq(auditEvents.eventKey, realBefore.version)).limit(1);
              const priorState = deviceStateSchema.nullable().safeParse((prior?.details as { before?: unknown } | null)?.before);
              const original = priorState.success ? priorState.data : null;
              if (original?.status === "issued" && original.issuedAt && normalizeHolder(original.holder) === normalizeHolder(desired.holder)) {
                issuedAt = new Date(original.issuedAt);
                writes.push(db.update(debtViolations).set({ returnedAt: null })
                  .where(eq(debtViolations.violationKey, `${c.serial}:${original.issuedAt}`)));
              }
            }
            if (desired === null) {
              writes.push(db
                .update(devices)
                .set({ deletedAt: now, version, lastMove: now, revision })
                .where(eq(devices.serial, c.serial)));
            } else {
              const values = {
                serial: c.serial,
                model: desired.model,
                status: desired.status,
                holder: desired.status === "issued" ? desired.holder : "",
                holderKey: desired.status === "issued" ? normalizeHolder(desired.holder) : "",
                shift: desired.status === "issued" ? desired.shift : "—",
                issuedAt,
                lastMove: now,
                defect: desired.defect,
                version,
                deletedAt: null,
                revision,
              };
              if (c.before === null) {
                newDevices.push(values);
              } else {
                writes.push(db.update(devices)
                  .set(values)
                  .where(eq(devices.serial, c.serial)));
              }
            }
            const occurredAt = now;
            if (
              realBefore?.status === "issued" &&
              realBefore.issuedAt &&
              c.after?.status === "free" &&
              !c.action.startsWith("Передача от") &&
              occurredAt.getTime() - new Date(realBefore.issuedAt).getTime() > 14 * 3600000
            ) {
              writes.push(db.insert(debtViolations).values({
                violationKey: `${c.serial}:${new Date(realBefore.issuedAt).toISOString()}`,
                holder: realBefore.holder,
                holderKey: normalizeHolder(realBefore.holder),
                serial: c.serial,
                issuedAt: new Date(realBefore.issuedAt),
                overdueHours: ((occurredAt.getTime() - new Date(realBefore.issuedAt).getTime()) / 3600000).toFixed(1),
                returnedAt: occurredAt,
              }).onConflictDoUpdate({ target: debtViolations.violationKey, set: { returnedAt: occurredAt } }));
            }
            movementRows.push({
              eventId: `${input.id}:${c.serial}`,
              serial: c.serial,
              action: c.action,
              worker: c.worker,
              occurredAt,
              operatorEmployeeId: ctx.session.employeeId,
              operatorSessionId: ctx.session.sessionId,
              terminalId: input.terminalId,
            });
            const realAfter = desired === null ? null : { ...desired, issuedAt: issuedAt?.toISOString() ?? null, version, lastMove: now.toISOString(), deletedAt: null };
            auditRows.push({
              eventKey: `${input.id}:${c.serial}`,
              operatorEmployeeId: ctx.session.employeeId,
              operatorSessionId: ctx.session.sessionId,
              terminalId: input.terminalId,
              action: classifyAction(realBefore, realAfter),
              details: { serial: c.serial, before: realBefore, after: realAfter, operationId: input.id },
              capturedAt: occurredAt,
            });
          }
          if (newDevices.length) writes.push(db.insert(devices).values(newDevices));
          writes.push(db.insert(movements).values(movementRows), db.insert(auditEvents).values(auditRows));
          result = { status: "applied" };
        }
        writes.push(db.insert(operations).values({
          id: input.id,
          payload,
          result,
          operatorEmployeeId: ctx.session.employeeId,
        }));
        try {
          await db.transaction(async (tx) => {
            await tx.execute(sql`lock table sklad_terminal.counters in share row exclusive mode`);
            for (const write of writes) {
              // Use the query builder's original SQL and typed parameter bindings.
              await tx.execute(write.getSQL());
            }
          });
          return result;
        } catch (error) {
          const cause = error instanceof Error ? error.cause : null;
          if (!cause || typeof cause !== "object" || !("constraint" in cause) ||
              cause.constraint !== "revision_guard_valid") throw error;
        }
      }
      throw new TRPCError({ code: "CONFLICT", message: "Повторите операцию: состояние склада изменилось." });
    }),
});

