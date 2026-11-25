import { readdir, readFile, mkdir, copyFile, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { build as viteBuild } from "vite";
import { build } from "esbuild";

const project = JSON.parse(await readFile(".openai/hosting.json", "utf8"));
const buildId = process.env.APP_BUILD_ID ?? crypto.randomUUID();
process.env.APP_BUILD_ID = buildId;
await viteBuild();

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};
const assets = Object.fromEntries(await Promise.all(
  (await readdir("dist/public", { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map(async ({ parentPath, name }) => {
      const path = `${parentPath}/${name}`;
      return [path.slice("dist/public".length), {
        body: (await readFile(path)).toString("base64"),
        contentType: mime[extname(name)] ?? "application/octet-stream",
      }];
    }),
));

await build({
  entryPoints: ["api/worker.ts"],
  outfile: "dist/server/index.js",
  bundle: true,
  format: "esm",
  minify: true,
  external: ["node:*"],
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
    __ENABLE_LEGACY_IMPORT__: JSON.stringify(process.env.ENABLE_LEGACY_IMPORT === "1"),
  },
  plugins: [{
    name: "sites-assets",
    setup(plugin) {
      plugin.onResolve({ filter: /^virtual:sites-assets$/ }, () => ({ path: "assets", namespace: "sites" }));
      plugin.onLoad({ filter: /^assets$/, namespace: "sites" }, () => ({
        contents: `export const assets = ${JSON.stringify(assets)};`,
      }));
    },
  }],
});
await mkdir("dist/.openai", { recursive: true });
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");
await writeFile("dist/server/wrangler.json", JSON.stringify({
  name: "sklad-terminal",
  main: "./index.js",
  compatibility_date: "2025-09-01",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: [{
    binding: project.d1,
    database_name: "sklad-terminal",
    database_id: "00000000-0000-4000-8000-000000000000",
    migrations_dir: "../../drizzle",
  }],
}, null, 2));
