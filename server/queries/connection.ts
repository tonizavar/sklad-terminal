import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { log } from "../lib/logger";
import * as schema from "../../db/schema";

const storage = new AsyncLocalStorage<ReturnType<typeof connect>>();
let pool: Pool | undefined;

function connect(client: PoolClient) {
  return drizzle(client, { schema });
}

export async function withDatabase<T>(handle: () => Promise<T>): Promise<T> {
  const connectionString = process.env.TERMINAL_LAN === "1" ? process.env.DATABASE_URL : process.env.SUPABASE_DB_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Database connection is not configured");
  if (!pool) {
    pool = new Pool({ connectionString, max: process.env.TERMINAL_LAN === "1" ? 8 : 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 5000 });
    pool.on("error", (error) => log.warn("Idle PostgreSQL connection closed", { code: (error as NodeJS.ErrnoException).code }));
  }
  const client = await pool.connect();
  try {
    await client.query("SET ROLE sklad_terminal_app");
    return await storage.run(connect(client), handle);
  } finally {
    client.release();
  }
}

export function getDb() {
  const database = storage.getStore();
  if (!database) throw new Error("Database context is not available");
  return database;
}
