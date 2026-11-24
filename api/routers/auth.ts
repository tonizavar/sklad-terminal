import { z } from "zod";
import { and, desc, eq, gt, count } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery } from "../middleware";
import { operatorProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, loginAttempts, operators, operatorSessions, terminals } from "../../db/schema";
import { hashPin, newSessionToken, sha256hex, verifyPin } from "../security";
import { EMPLOYEE_ID_PATTERN, PIN_PATTERN, type SessionProfile } from "../../contracts/types";

const SESSION_HOURS = 12;
const MAX_FAILURES = 5;
const WINDOW_MINUTES = 15;

const idInput = z
  .string()
  .trim()
  .toUpperCase()
  .regex(EMPLOYEE_ID_PATTERN, "INVALID_EMPLOYEE_ID");
const pinInput = z.string().regex(PIN_PATTERN, "PIN_REQUIRES_6_TO_12_DIGITS");
const terminalInput = z.string().trim().min(8).max(100);

function isDuplicateEntry(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current !== "object") return false;
    if ("code" in current && current.code === "ER_DUP_ENTRY") return true;
    if ("message" in current && String(current.message).includes("UNIQUE constraint failed")) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

function toProfile(row: typeof operators.$inferSelect, sessionId: string, terminalId: string, expiresAt: Date): SessionProfile {
  return {
    employeeId: row.employeeId,
    displayName: row.displayName,
    role: row.role,
    sessionId,
    terminalId,
    expiresAt: expiresAt.toISOString(),
    mustChangePin: row.pinChangeRequired === true,
  };
}

async function openSession(employeeId: string, terminalId: string) {
  const db = getDb();
  const token = newSessionToken();
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600 * 1000);
  await db.insert(operatorSessions).values({
    id: sessionId,
    employeeId,
    tokenHash: sha256hex(token),
    terminalId,
    expiresAt,
  });
  return { token, sessionId, expiresAt };
}

async function touchTerminal(terminalId: string, employeeId: string) {
  const db = getDb();
  await db
    .insert(terminals)
    .values({ terminalId, lastEmployeeId: employeeId, lastSeenAt: new Date() })
    .onConflictDoUpdate({ target: terminals.terminalId, set: { lastEmployeeId: employeeId, lastSeenAt: new Date() } });
}

export const authRouter = createRouter({
  /** Публичный статус: заведён ли создатель. */
  status: publicQuery.query(async () => {
    const db = getDb();
    const [row] = await db.select({ total: count() }).from(operators).where(eq(operators.role, "owner"));
    return { configured: (row?.total ?? 0) > 0 };
  }),

  /** Первичная настройка: создаёт первого создателя. Работает один раз. */
  setup: publicQuery
    .input(
      z.object({
        employeeId: idInput,
        pin: pinInput,
        displayName: z.string().trim().max(100).default(""),
        terminalId: terminalInput,
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const [existing] = await db.select({ total: count() }).from(operators).where(eq(operators.role, "owner"));
      if ((existing?.total ?? 0) > 0) {
        throw new TRPCError({ code: "FORBIDDEN", message: "SETUP_ALREADY_DONE" });
      }
      await db.insert(operators).values({
        employeeId: input.employeeId,
        displayName: input.displayName || "Создатель",
        pinHash: hashPin(input.pin),
        role: "owner",
      });
      await db.insert(auditEvents).values({
        operatorEmployeeId: input.employeeId,
        terminalId: input.terminalId,
        action: "owner_setup",
      });
      const { token, sessionId, expiresAt } = await openSession(input.employeeId, input.terminalId);
      await touchTerminal(input.terminalId, input.employeeId);
      const [row] = await db.select().from(operators).where(eq(operators.employeeId, input.employeeId)).limit(1);
      return { status: "ok" as const, token, profile: toProfile(row, sessionId, input.terminalId, expiresAt), serverTime: new Date().toISOString() };
    }),

  /** Первый вход сотрудника: сам создаёт оператора и сразу получает сессию. */
  register: publicQuery
    .input(
      z.object({
        employeeId: idInput,
        displayName: z.string().trim().min(2, "Укажите фамилию и имя").max(100),
        pin: pinInput,
        terminalId: terminalInput,
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const [existing] = await db.select({ employeeId: operators.employeeId }).from(operators).where(eq(operators.employeeId, input.employeeId)).limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "OPERATOR_EXISTS" });
      try {
        await db.insert(operators).values({
          employeeId: input.employeeId,
          displayName: input.displayName,
          pinHash: hashPin(input.pin),
          role: "operator",
          active: true,
        });
      } catch (error) {
        if (isDuplicateEntry(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "OPERATOR_EXISTS" });
        }
        throw error;
      }
      const { token, sessionId, expiresAt } = await openSession(input.employeeId, input.terminalId);
      await db.insert(auditEvents).values({
        operatorEmployeeId: input.employeeId,
        operatorSessionId: sessionId,
        terminalId: input.terminalId,
        action: "operator_self_register",
        details: { employeeId: input.employeeId },
      });
      await touchTerminal(input.terminalId, input.employeeId);
      const [operator] = await db.select().from(operators).where(eq(operators.employeeId, input.employeeId)).limit(1);
      return {
        status: "ok" as const,
        token,
        profile: toProfile(operator, sessionId, input.terminalId, expiresAt),
        serverTime: new Date().toISOString(),
      };
    }),

  /** Вход по ID и PIN с ограничением попыток. */
  login: publicQuery
    .input(z.object({ employeeId: idInput, pin: z.string().max(12), terminalId: terminalInput }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const windowStart = new Date(Date.now() - WINDOW_MINUTES * 60 * 1000);
      const [lastSuccess] = await db
        .select({ at: loginAttempts.createdAt })
        .from(loginAttempts)
        .where(and(eq(loginAttempts.employeeId, input.employeeId), eq(loginAttempts.successful, true)))
        .orderBy(desc(loginAttempts.createdAt))
        .limit(1);
      const failures = await db
        .select({ total: count() })
        .from(loginAttempts)
        .where(
          and(
            eq(loginAttempts.employeeId, input.employeeId),
            eq(loginAttempts.successful, false),
            gt(loginAttempts.createdAt, lastSuccess?.at ?? windowStart),
            gt(loginAttempts.createdAt, windowStart),
          ),
        );
      if ((failures[0]?.total ?? 0) >= MAX_FAILURES) {
        return { status: "locked" as const };
      }
      const [operator] = await db
        .select()
        .from(operators)
        .where(and(eq(operators.employeeId, input.employeeId), eq(operators.active, true)))
        .limit(1);
      if (!operator || !verifyPin(input.pin, operator.pinHash)) {
        await db.insert(loginAttempts).values({ employeeId: input.employeeId, successful: false });
        await db.insert(auditEvents).values({
          operatorEmployeeId: input.employeeId,
          terminalId: input.terminalId,
          action: "login",
          outcome: "denied",
        });
        return { status: "invalid" as const };
      }
      await db.insert(loginAttempts).values({ employeeId: input.employeeId, successful: true });
      const { token, sessionId, expiresAt } = await openSession(input.employeeId, input.terminalId);
      await db.insert(auditEvents).values({
        operatorEmployeeId: input.employeeId,
        operatorSessionId: sessionId,
        terminalId: input.terminalId,
        action: "login",
      });
      await touchTerminal(input.terminalId, input.employeeId);
      return { status: "ok" as const, token, profile: toProfile(operator, sessionId, input.terminalId, expiresAt), serverTime: new Date().toISOString() };
    }),

  /** Сотрудник задаёт себе новый PIN после сброса владельцем. */
  changePin: operatorProcedure
    .input(z.object({ newPin: pinInput }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await db
        .update(operators)
        .set({ pinHash: hashPin(input.newPin), pinChangeRequired: false })
        .where(eq(operators.employeeId, ctx.session.employeeId));
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: "pin_changed",
      });
      return { status: "ok" as const };
    }),

  /** Текущая сессия + серверное время (калибровка часов поста). */
  session: operatorProcedure.query(({ ctx }) => {
    const { token: _token, ...profile } = ctx.session;
    return { profile, serverTime: new Date().toISOString() };
  }),

  logout: operatorProcedure.mutation(async ({ ctx }) => {
    const db = getDb();
    await db
      .update(operatorSessions)
      .set({ revokedAt: new Date() })
      .where(eq(operatorSessions.id, ctx.session.sessionId));
    await db.insert(auditEvents).values({
      operatorEmployeeId: ctx.session.employeeId,
      operatorSessionId: ctx.session.sessionId,
      terminalId: ctx.session.terminalId,
      action: "logout",
    });
    return { status: "ok" as const };
  }),

  /** Признак жизни поста раз в минуту. */
  heartbeat: operatorProcedure.mutation(async ({ ctx }) => {
    await touchTerminal(ctx.session.terminalId, ctx.session.employeeId);
    return { serverTime: new Date().toISOString() };
  }),
});
