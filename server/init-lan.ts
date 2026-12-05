import { readFileSync } from "node:fs";
import { Client } from "pg";
import { hashPin } from "./security";
import { EMPLOYEE_ID_PATTERN, PIN_PATTERN } from "../contracts/types";

const admin = process.env.TERMINAL_INIT_DB_URL;
const password = process.env.TERMINAL_DB_PASSWORD;
const ownerId = process.env.TERMINAL_OWNER_ID?.trim().toUpperCase();
const ownerPin = process.env.TERMINAL_OWNER_PIN;
if (!admin || !password || password.length < 24 || !ownerId || !EMPLOYEE_ID_PATTERN.test(ownerId) ||
    !ownerPin || !PIN_PATTERN.test(ownerPin)) {
  throw new Error("Set the initial database URL, a database password (24+ chars), and the owner ID/PIN.");
}
if (decodeURIComponent(new URL(admin).pathname) !== "/sklad_terminal_lan") {
  throw new Error("Refusing to initialize a database other than sklad_terminal_lan.");
}
const client = new Client({ connectionString: admin });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(402847, 1)");
  const preflight = await client.query(`SELECT to_regnamespace('sklad_terminal') AS existing_schema,
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sklad_terminal_app', 'sklad_terminal_login')) AS existing_role`);
  if (preflight.rows[0].existing_schema || preflight.rows[0].existing_role) {
    throw new Error("This is not a blank terminal PostgreSQL instance; nothing was changed.");
  }
  const { rows } = await client.query("SELECT format('CREATE ROLE sklad_terminal_login LOGIN NOINHERIT PASSWORD %L', $1::text) AS statement", [password]);
  await client.query(rows[0].statement);
  await client.query("CREATE ROLE sklad_terminal_app NOLOGIN");
  await client.query("GRANT sklad_terminal_app TO sklad_terminal_login");
  await client.query("REVOKE ALL ON DATABASE sklad_terminal_lan FROM PUBLIC");
  await client.query("GRANT CONNECT ON DATABASE sklad_terminal_lan TO sklad_terminal_login");
  await client.query("REVOKE ALL ON SCHEMA public FROM PUBLIC");
  await client.query(readFileSync("drizzle/postgres/0000_exotic_earthquake.sql", "utf8"));
  await client.query(readFileSync("drizzle/postgres/registration_requests.sql", "utf8"));
  await client.query("REVOKE ALL ON SCHEMA sklad_terminal FROM PUBLIC");
  await client.query("GRANT USAGE ON SCHEMA sklad_terminal TO sklad_terminal_app");
  await client.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA sklad_terminal TO sklad_terminal_app");
  await client.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA sklad_terminal TO sklad_terminal_app");
  await client.query(`INSERT INTO sklad_terminal.operators (employee_id, display_name, pin_hash, role, pin_change_required)
    VALUES ($1, $2, $3, 'owner', true)`, [ownerId, "Владелец", hashPin(ownerPin)]);
  await client.query("COMMIT");
  console.log("База и первый владелец созданы. Удалите параметры начальной настройки из окружения.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
