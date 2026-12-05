import { randomInt } from "node:crypto";
import { z } from "zod";
import { asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter } from "../middleware";
import { ownerProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, loginAttempts, operators, operatorSessions, terminals } from "../../db/schema";
import { hashPin, verifyPin } from "../security";
import { EMPLOYEE_ID_PATTERN, PIN_PATTERN } from "../../contracts/types";

const idInput = z.string().trim().toUpperCase().regex(EMPLOYEE_ID_PATTERN, "INVALID_EMPLOYEE_ID");
const pinInput = z.string().regex(PIN_PATTERN, "PIN_REQUIRES_6_TO_12_DIGITS");

export const operatorsRouter = createRouter({
  list: ownerProcedure.query(async () => {
    const db = getDb();
    return db
      .select({
        employeeId: operators.employeeId,
        displayName: operators.displayName,
        role: operators.role,
        active: operators.active,
        createdAt: operators.createdAt,
      })
      .from(operators)
      .orderBy(asc(operators.employeeId));
  }),

  create: ownerProcedure
    .input(z.object({ employeeId: idInput, displayName: z.string().trim().max(100).default(""), pin: pinInput }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const [existing] = await db.select().from(operators).where(eq(operators.employeeId, input.employeeId)).limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "OPERATOR_EXISTS" });
      await db.insert(operators).values({
        employeeId: input.employeeId,
        displayName: input.displayName,
        pinHash: hashPin(input.pin),
        role: "operator",
        pinChangeRequired: true,
      });
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: "operator_create",
        details: { employeeId: input.employeeId },
      });
      return { status: "ok" as const };
    }),

  /** Сброс PIN владельцем: пароль сбрасывается, сотрудник задаёт новый при входе. */
  resetPin: ownerProcedure
    .input(z.object({ employeeId: idInput, temporaryPin: pinInput.optional() }))
    .mutation(async ({ input, ctx }) => getDb().transaction(async (db) => {
      const [target] = await db.select().from(operators).where(eq(operators.employeeId, input.employeeId)).for("update");
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "OPERATOR_NOT_FOUND" });
      if (target.role === "owner") throw new TRPCError({ code: "FORBIDDEN", message: "Здесь можно сбросить PIN сотрудников, но не владельца." });
      const temporaryPin = input.temporaryPin ?? String(randomInt(0, 1_000_000_000_000)).padStart(12, "0");
      if (verifyPin(temporaryPin, target.pinHash)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Временный PIN должен отличаться от предыдущего." });
      }
      const updated = await db
        .update(operators)
        .set({ pinHash: hashPin(temporaryPin), pinChangeRequired: true })
        .where(eq(operators.employeeId, input.employeeId));
      if (updated.rowCount === 0) throw new TRPCError({ code: "NOT_FOUND", message: "OPERATOR_NOT_FOUND" });
      await db
        .update(operatorSessions)
        .set({ revokedAt: new Date() })
        .where(eq(operatorSessions.employeeId, input.employeeId));
      await db.delete(loginAttempts).where(eq(loginAttempts.employeeId, input.employeeId));
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: "operator_reset_pin",
        details: { employeeId: input.employeeId },
      });
      return { status: "ok" as const, temporaryPin };
    })),

  setActive: ownerProcedure
    .input(z.object({ employeeId: idInput, active: z.boolean() }))
    .mutation(async ({ input, ctx }) => getDb().transaction(async (db) => {
      if (input.employeeId === ctx.session.employeeId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "CANNOT_DISABLE_CURRENT_OWNER" });
      }
      const updated = await db
        .update(operators)
        .set({ active: input.active })
        .where(eq(operators.employeeId, input.employeeId));
      if (updated.rowCount === 0) throw new TRPCError({ code: "NOT_FOUND", message: "OPERATOR_NOT_FOUND" });
      if (!input.active) {
        await db
          .update(operatorSessions)
          .set({ revokedAt: new Date() })
          .where(eq(operatorSessions.employeeId, input.employeeId));
      }
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: input.active ? "operator_enable" : "operator_disable",
        details: { employeeId: input.employeeId },
      });
      return { status: "ok" as const };
    })),

  /** Последние посты с признаком жизни. */
  terminals: ownerProcedure.query(async () => {
    const db = getDb();
    return db.select().from(terminals).orderBy(desc(terminals.lastSeenAt)).limit(500);
  }),

  renameTerminal: ownerProcedure
    .input(z.object({ terminalId: z.string().min(8).max(100), label: z.string().trim().max(100) }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await db.update(terminals).set({ label: input.label }).where(eq(terminals.terminalId, input.terminalId));
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: "terminal_rename",
        details: { terminalId: input.terminalId, label: input.label },
      });
      return { status: "ok" as const };
    }),
});
