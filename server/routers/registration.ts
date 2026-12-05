import { z } from "zod";
import { asc, count, eq, gt, lte, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery } from "../middleware";
import { ownerProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, operators, registrationRequests } from "../../db/schema";
import { hashPin } from "../security";
import { EMPLOYEE_ID_PATTERN, PIN_PATTERN } from "../../contracts/types";

const id = z.string().trim().toUpperCase().regex(EMPLOYEE_ID_PATTERN);
const TTL_MS = 2 * 24 * 3600000;
const MAX_PENDING = 100;
const MAX_RECENT = 30;

export const registrationRouter = createRouter({
  submit: publicQuery.input(z.object({
    employeeId: id,
    displayName: z.string().trim().min(2).max(100),
    pin: z.string().regex(PIN_PATTERN),
  })).mutation(({ input }) => getDb().transaction(async (db) => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(402847, 2)`);
    const now = Date.now();
    await db.delete(registrationRequests).where(lte(registrationRequests.createdAt, new Date(now - TTL_MS)));
    const [existing] = await db.select({ id: operators.employeeId }).from(operators)
      .where(eq(operators.employeeId, input.employeeId)).limit(1);
    const [pending] = await db.select({ id: registrationRequests.employeeId }).from(registrationRequests)
      .where(eq(registrationRequests.employeeId, input.employeeId)).limit(1);
    // One response for existing and pending IDs. Never replace a previously chosen PIN.
    if (existing || pending) return { status: "received" as const };
    const [all] = await db.select({ total: count() }).from(registrationRequests);
    const [recent] = await db.select({ total: count() }).from(registrationRequests)
      .where(gt(registrationRequests.createdAt, new Date(now - 15 * 60_000)));
    if (all.total >= MAX_PENDING || recent.total >= MAX_RECENT) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Слишком много заявок. Попробуйте позже." });
    }
    await db.insert(registrationRequests).values({ employeeId: input.employeeId, displayName: input.displayName, pinHash: hashPin(input.pin) });
    return { status: "received" as const };
  })),
  pending: ownerProcedure.query(() => getDb().select({
    employeeId: registrationRequests.employeeId,
    displayName: registrationRequests.displayName,
    createdAt: registrationRequests.createdAt,
  }).from(registrationRequests)
    .where(gt(registrationRequests.createdAt, new Date(Date.now() - TTL_MS)))
    .orderBy(asc(registrationRequests.createdAt))
    .limit(MAX_PENDING)),
  review: ownerProcedure.input(z.object({ employeeId: id, approve: z.boolean() }))
    .mutation(({ input, ctx }) => getDb().transaction(async (db) => {
      const [request] = await db.select().from(registrationRequests)
        .where(eq(registrationRequests.employeeId, input.employeeId)).for("update");
      if (!request || request.createdAt.getTime() <= Date.now() - TTL_MS) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Заявка уже обработана или устарела." });
      }
      if (input.approve) {
        const [created] = await db.insert(operators).values({
          employeeId: request.employeeId, displayName: request.displayName,
          pinHash: request.pinHash, role: "operator", active: true, pinChangeRequired: false,
        }).onConflictDoNothing().returning({ id: operators.employeeId });
        if (!created) throw new TRPCError({ code: "CONFLICT", message: "Сотрудник с этим ID уже существует." });
      }
      await db.delete(registrationRequests).where(eq(registrationRequests.employeeId, request.employeeId));
      await db.insert(auditEvents).values({
        operatorEmployeeId: ctx.session.employeeId,
        operatorSessionId: ctx.session.sessionId,
        terminalId: ctx.session.terminalId,
        action: input.approve ? "registration_approved" : "registration_rejected",
        details: { employeeId: request.employeeId },
      });
      return { status: "ok" as const };
    })),
});
