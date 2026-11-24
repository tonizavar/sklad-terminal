import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";

const storage = new AsyncLocalStorage<ReturnType<typeof connect>>();

function connect(binding: D1Database) {
  return drizzle(binding, { schema });
}

export function withDb<T>(binding: D1Database, handle: () => T): T {
  return storage.run(connect(binding), handle);
}

export function getDb() {
  const db = storage.getStore();
  if (!db) throw new Error("Database binding is unavailable");
  return db;
}
