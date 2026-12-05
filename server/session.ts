import { parse, serialize } from "hono/utils/cookie";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { operators, operatorSessions } from "../db/schema";
import { sha256hex } from "./security";
import type { SessionProfile } from "../contracts/types";

export type ResolvedSession = SessionProfile & { token: string };

const LAN_COOKIE = "__Host-sklad_session";

export function setLanSessionCookie(headers: Headers, token: string, maxAge: number) {
  headers.append("Set-Cookie", serialize(LAN_COOKIE, token, {
    httpOnly: true, secure: true, sameSite: "Strict", path: "/", maxAge,
  }));
}

/** В локальном режиме браузер предъявляет защищённую cookie. */
export async function resolveSession(req: Request): Promise<ResolvedSession | null> {
  const token = process.env.TERMINAL_LAN === "1"
    ? parse(req.headers.get("cookie") ?? "", LAN_COOKIE)[LAN_COOKIE]
    : req.headers.get("x-operator-session");
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const db = getDb();
  const rows = await db
    .select({ s: operatorSessions, o: operators })
    .from(operatorSessions)
    .innerJoin(operators, eq(operators.employeeId, operatorSessions.employeeId))
    .where(
      and(
        eq(operatorSessions.tokenHash, sha256hex(token)),
        isNull(operatorSessions.revokedAt),
        gt(operatorSessions.expiresAt, new Date()),
        eq(operators.active, true),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    token,
    employeeId: row.o.employeeId,
    displayName: row.o.displayName,
    role: row.o.role,
    sessionId: row.s.id,
    terminalId: row.s.terminalId,
    expiresAt: row.s.expiresAt.toISOString(),
    mustChangePin: row.o.pinChangeRequired,
  };
}

/** Процедура для любого вошедшего сотрудника. */
export const operatorProcedure = publicQuery.use(async ({ ctx, next, path }) => {
  const session = await resolveSession(ctx.req);
  if (!session) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "OPERATOR_LOGIN_REQUIRED" });
  }
  if (session.mustChangePin && !["auth.changePin", "auth.session", "auth.logout", "auth.heartbeat"].includes(path)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "PIN_CHANGE_REQUIRED" });
  }
  return next({ ctx: { ...ctx, session } });
});

/** Процедура только для создателя. */
export const ownerProcedure = operatorProcedure.use(async ({ ctx, next }) => {
  if (ctx.session.role !== "owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "OWNER_REQUIRED" });
  }
  return next();
});
