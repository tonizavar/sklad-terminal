import { z } from "zod";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter } from "../middleware";
import { ownerProcedure } from "../session";
import { getDb } from "../queries/connection";
import { auditEvents, backups, devices, movements, operators } from "../../db/schema";

import { packSnapshot, unpackSnapshot } from "../lib/snapshot";

const RETENTION_DAYS = 30;

async function createSnapshot() {
  const db = getDb();
  const [fleet, history, audit, staff] = await db.transaction((tx) => Promise.all([
    tx.select().from(devices).where(isNull(devices.deletedAt)),
    tx.select().from(movements),
    tx.select().from(auditEvents),
    tx.select({
      employeeId: operators.employeeId,
      displayName: operators.displayName,
      role: operators.role,
      active: operators.active,
    }).from(operators),
  ]), { isolationLevel: "repeatable read", accessMode: "read only" });
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    devices: fleet,
    movements: history,
    auditEvents: audit,
    operators: staff,
  };
}

export const backupsRouter = createRouter({
  /** Создать снимок; не чаще одного за 15 минут возвращает существующий. */
  create: ownerProcedure.mutation(async ({ ctx }) => {
    const db = getDb();
    const [recent] = await db
      .select({ name: backups.name, createdAt: backups.createdAt })
      .from(backups)
      .where(isNull(backups.hiddenAt))
      .orderBy(desc(backups.createdAt))
      .limit(1);
    if (recent && Date.now() - recent.createdAt.getTime() < 15 * 60 * 1000) {
      return { name: recent.name, createdAt: recent.createdAt, reused: true };
    }
    const snapshot = await createSnapshot();
    const name = `backup-${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID()}.json`;
    await db.insert(backups).values({ name, snapshot: packSnapshot(snapshot) });
    await db.delete(backups).where(lt(backups.createdAt, new Date(Date.now() - RETENTION_DAYS * 24 * 3600 * 1000)));
    await db.insert(auditEvents).values({
      operatorEmployeeId: ctx.session.employeeId,
      operatorSessionId: ctx.session.sessionId,
      terminalId: ctx.session.terminalId,
      action: "backup_create",
      details: { name },
    });
    return { name, createdAt: new Date(), reused: false };
  }),

  list: ownerProcedure.query(async () => {
    const db = getDb();
    const rows = await db
      .select({
        name: backups.name,
        createdAt: backups.createdAt,
        size: sql<number>`octet_length(${backups.snapshot}::text)`,
      })
      .from(backups)
      .where(isNull(backups.hiddenAt))
      .orderBy(desc(backups.createdAt))
      .limit(100);
    return rows;
  }),

  download: ownerProcedure.input(z.object({ name: z.string().max(255) })).query(async ({ input, ctx }) => {
    const db = getDb();
    const [row] = await db.select().from(backups).where(and(eq(backups.name, input.name), isNull(backups.hiddenAt))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "BACKUP_NOT_FOUND" });
    await db.insert(auditEvents).values({
      operatorEmployeeId: ctx.session.employeeId,
      operatorSessionId: ctx.session.sessionId,
      terminalId: ctx.session.terminalId,
      action: "backup_download",
      details: { name: input.name },
    });
    return unpackSnapshot(row.snapshot);
  }),

  remove: ownerProcedure.input(z.object({ name: z.string().max(255) })).mutation(async ({ input, ctx }) => {
    const db = getDb();
    await db.update(backups).set({ hiddenAt: new Date() }).where(eq(backups.name, input.name));
    await db.insert(auditEvents).values({
      operatorEmployeeId: ctx.session.employeeId,
      operatorSessionId: ctx.session.sessionId,
      terminalId: ctx.session.terminalId,
      action: "backup_delete",
      details: { name: input.name },
    });
    return { status: "ok" as const };
  }),
});
