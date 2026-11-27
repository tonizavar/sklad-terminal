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
