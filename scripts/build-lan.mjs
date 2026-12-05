import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { build as buildClient } from "vite";
import { build } from "esbuild";

const buildId = process.env.APP_BUILD_ID || `lan-${randomUUID()}`;
if (!/^[a-zA-Z0-9._-]{1,100}$/.test(buildId)) throw new Error("Invalid APP_BUILD_ID");
Object.assign(process.env, { APP_BUILD_ID: buildId, PAGES_BASE: "/", VITE_TERMINAL_LAN: "1", VITE_API_ORIGIN: "" });
await buildClient();
await build({
  entryPoints: { lan: "server/lan.ts", "init-lan": "server/init-lan.ts" },
  outdir: "dist/server",
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  define: { __APP_BUILD_ID__: JSON.stringify(buildId) },
});
await mkdir("dist/public", { recursive: true });
await writeFile("dist/public/terminal-lan.txt", "1\n");
