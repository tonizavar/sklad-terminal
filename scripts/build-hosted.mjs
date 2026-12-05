import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { build } from "vite";

const endpoint = new URL(process.env.HOSTED_API_ENDPOINT ?? "");
if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
  !/^\/functions\/v1\/warehouse-terminal(?:-v[0-9]+)?$/.test(endpoint.pathname)) {
  throw new Error("Set HOSTED_API_ENDPOINT to the terminal HTTPS edge function URL.");
}
const buildId = process.env.APP_BUILD_ID ?? `hosted-${randomUUID()}`;
if (!/^[a-zA-Z0-9._-]{1,100}$/.test(buildId)) throw new Error("Invalid APP_BUILD_ID");
Object.assign(process.env, {
  APP_BUILD_ID: buildId,
  VITE_TERMINAL_LAN: "0",
  VITE_API_ORIGIN: endpoint.href,
  TERMINAL_HOSTED_CSP_API_ORIGIN: endpoint.origin,
  PAGES_BASE: "/sklad-terminal/terminal/",
});
await build();
const edge = spawnSync(process.execPath, ["scripts/build-edge.mjs"], { stdio: "inherit", env: process.env });
if (edge.status !== 0) throw new Error("The edge bundle was not built");
