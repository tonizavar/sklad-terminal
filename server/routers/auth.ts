import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq, gt, count, isNull, ne } from "drizzle-orm";
import { createRouter, publicQuery } from "../middleware";
import { operatorProcedure, setLanSessionCookie } from "../session";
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

type DbTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function openSession(db: DbTransaction, employeeId: string, terminalId: string) {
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

async function touchTerminal(terminalId: string, employeeId: string, db: ReturnType<typeof getDb> | DbTransaction = getDb()) {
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
    .mutation(async ({ input, ctx }) => getDb().transaction(async (db) => {
      // The row lock serializes logins and PIN resets for this account.
      const [operator] = await db.select().from(operators)
        .where(and(eq(operators.employeeId, input.employeeId), eq(operators.active, true)))
        .for("update");
      if (!operator) return { status: "invalid" as const };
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
      if (!verifyPin(input.pin, operator.pinHash)) {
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
      const { token, sessionId, expiresAt } = await openSession(db, input.employeeId, input.terminalId);
      await db.insert(auditEvents).values({
        operatorEmployeeId: input.employeeId,
        operatorSessionId: sessionId,
        terminalId: input.terminalId,
        action: "login",
      });
      await touchTerminal(input.terminalId, input.employeeId, db);
      return { status: "ok" as const, token, profile: toProfile(operator, sessionId, input.terminalId, expiresAt), serverTime: new Date().toISOString() };
    }).then((result) => {
      if (result.status !== "ok" || process.env.TERMINAL_LAN !== "1") return result;
      setLanSessionCookie(ctx.resHeaders, result.token, SESSION_HOURS * 3600);
      return { ...result, token: null };
    })),

  /** Сотрудник задаёт себе новый PIN после сброса владельцем. */
  changePin: operatorProcedure
    .input(z.object({ newPin: pinInput }))
    .mutation(async ({ input, ctx }) => getDb().transaction(async (db) => {
      const [operator] = await db.select().from(operators)
        .where(eq(operators.employeeId, ctx.session.employeeId)).for("update");
      const [session] = await db.select({ id: operatorSessions.id }).from(operatorSessions)
        .where(and(eq(operatorSessions.id, ctx.session.sessionId), isNull(operatorSessions.revokedAt),
          gt(operatorSessions.expiresAt, new Date())));
      if (!operator?.active || !session) throw new TRPCError({ code: "UNAUTHORIZED" });
      if (verifyPin(input.newPin, operator.pinHash)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Новый PIN должен отличаться от текущего." });
      }
      await db
        .update(operators)
        .set({ pinHash: hashPin(input.newPin), pinChangeRequired: false })
        .where(eq(operators.employeeId, ctx.session.employeeId));
      await db.update(operatorSessions).set({ revokedAt: new Date() })
        .where(and(eq(operatorSessions.employeeId, ctx.session.employeeId), ne(operatorSessions.id, ctx.session.sessionId)));
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: "pin_changed",
      });
      return { status: "ok" as const };
    })),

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
