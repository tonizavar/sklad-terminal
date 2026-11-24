import { readdir, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Miniflare } from "miniflare";

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "3000" },
    strictPort: { type: "boolean" },
  },
});

const runtime = new Miniflare({
  modules: true,
  scriptPath: "dist/server/index.js",
  compatibilityDate: "2025-09-01",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "sklad-terminal" },
  d1Persist: ".wrangler/state",
  bindings: process.env.IMPORT_SECRET ? { IMPORT_SECRET: process.env.IMPORT_SECRET } : {},
  host: values.host,
  port: Number(values.port),
});

const db = await runtime.getD1Database("DB");
await db.prepare("CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)").run();
for (const name of (await readdir("drizzle")).filter((file) => file.endsWith(".sql")).sort()) {
  if (await db.prepare("SELECT name FROM local_migrations WHERE name = ?").bind(name).first()) continue;
  const content = await readFile(`drizzle/${name}`, "utf8");
  await db.batch([
    ...content.split("--> statement-breakpoint").map((part) => db.prepare(part.trim())),
    db.prepare("INSERT INTO local_migrations (name) VALUES (?)").bind(name),
  ]);
}
console.log(`Складской терминал: ${await runtime.ready}`);
