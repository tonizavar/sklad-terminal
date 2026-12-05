import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import api from "./boot";
import { withDatabase, getDb } from "./queries/connection";
import { sql } from "drizzle-orm";

function fail(reason: string): never { throw new Error(reason); }
const origin = new URL(process.env.TERMINAL_ORIGIN ?? "http://localhost:3000");
const bind = process.env.TERMINAL_BIND ?? "127.0.0.1";
const loopback = ["127.0.0.1", "::1"].includes(bind);
if (process.env.TERMINAL_LAN !== "1" || !process.env.DATABASE_URL) {
  fail("Expected TERMINAL_LAN=1 and a local DATABASE_URL.");
}
const databaseUrl = new URL(process.env.DATABASE_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname) ||
    decodeURIComponent(databaseUrl.pathname) !== "/sklad_terminal_lan" ||
    decodeURIComponent(databaseUrl.username) !== "sklad_terminal_login") {
  fail("The LAN server requires the dedicated local database and restricted login role.");
}
if (origin.href !== origin.origin + "/" || origin.username || origin.password) fail("TERMINAL_ORIGIN must be an origin, without a path.");
if (origin.protocol !== "https:" &&
    !(origin.protocol === "http:" && loopback && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) {
  fail("A trusted HTTPS certificate is mandatory for access from another workstation.");
}
if (readFileSync("dist/public/terminal-lan.txt", "utf8").trim() !== "1") fail("Run npm run build:lan first.");
process.env.TERMINAL_ORIGIN = origin.origin;
const port = Number(origin.port || (origin.protocol === "https:" ? 443 : 80));

const app = new Hono();
const loginWindows = new Map<string, { started: number; count: number }>();
app.use("*", async (c, next) => {
  if (c.req.header("host")?.toLowerCase() !== origin.host) return c.text("Invalid host", 421);
  if (c.req.method === "POST" && c.req.path.startsWith("/api/trpc/") &&
      c.req.path.slice("/api/trpc/".length).split(",").includes("auth.login")) {
    const now = Date.now();
    const ip = getConnInfo(c).remote.address ?? "unknown";
    for (const [key, record] of loginWindows) if (now - record.started >= 60_000) loginWindows.delete(key);
    if (!loginWindows.has(ip) && loginWindows.size >= 256) return c.text("Please retry later", 429);
    const record = loginWindows.get(ip) ?? { started: now, count: 0 };
    loginWindows.set(ip, record);
    if (++record.count > 30) return c.text("Please retry later", 429, { "Retry-After": "60" });
  }
  await next();
  const headers = c.res.headers;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  if (origin.protocol === "https:") headers.set("Strict-Transport-Security", "max-age=31536000");
  if (c.req.path.startsWith("/api/") || !c.req.path.startsWith("/assets/")) headers.set("Cache-Control", "no-store");
});
app.route("/", api);
app.get("/assets/*", serveStatic({ root: "./dist/public" }));
for (const name of ["sw.js", "build-id.txt", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "depot-dusk.webp"]) {
  app.get("/" + name, serveStatic({ path: "./dist/public/" + name }));
}
for (const path of ["/", "/index.html", "/login", "/register", "/equipment", "/people", "/change-pin", "/audit", "/reports", "/debts", "/backups"]) {
  app.get(path, serveStatic({ path: "./dist/public/index.html" }));
}

await withDatabase(async () => {
  await getDb().execute(sql`SELECT 1 FROM sklad_terminal.operators LIMIT 1`);
}).catch(() => fail("Local PostgreSQL is not ready. Check the service, database initialization, and runtime credentials."));
const options = { fetch: app.fetch, hostname: bind, port };
const server = origin.protocol === "https:"
  ? serve({ ...options, createServer, serverOptions: {
      cert: readFileSync(process.env.TERMINAL_TLS_CERT ?? fail("Set TERMINAL_TLS_CERT.")),
      key: readFileSync(process.env.TERMINAL_TLS_KEY ?? fail("Set TERMINAL_TLS_KEY.")),
      minVersion: "TLSv1.2",
    } })
  : serve(options);
server.on("listening", () => console.log(`Складской терминал: ${origin.origin}`));
