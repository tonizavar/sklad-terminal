import { readFileSync } from "fs";
for (const line of readFileSync(".env","utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
import mysql from "mysql2/promise";
const conn = await mysql.createConnection(process.env.DATABASE_URL);
const [rows] = await conn.execute(
  "SELECT serial, model, status, holder, issued_at, version, deleted_at, revision FROM devices ORDER BY serial"
);
const groups = new Map();
for (const r of rows) {
  const key = String(r.serial).replace(/^S/i, "").trim().toUpperCase();
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r);
}
const dupes = [...groups.entries()].filter(([, v]) => v.length > 1);
console.log(JSON.stringify({ total: rows.length, dupeGroups: dupes.length, dupeRecords: dupes.reduce((s, [,v]) => s + v.length - 1, 0) }));
for (const [key, list] of dupes) {
  console.log("\nKEY:", key);
  for (const r of list) console.log(" ", JSON.stringify(r));
}
await conn.end();
