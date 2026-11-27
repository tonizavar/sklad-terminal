import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../../db/schema";

const storage = new AsyncLocalStorage<ReturnType<typeof connect>>();
let pool: Pool | undefined;

function connect(client: PoolClient) {
  return drizzle(client, { schema });
}

export async function withDatabase<T>(handle: () => Promise<T>): Promise<T> {
  const connectionString = process.env.SUPABASE_DB_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Database connection is not configured");
  pool ??= new Pool({ connectionString, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 5000 });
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
