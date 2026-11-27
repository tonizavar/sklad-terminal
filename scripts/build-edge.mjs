import { build } from "esbuild";

await build({
  entryPoints: ["server/boot.ts"],
  outfile: "supabase/functions/warehouse-terminal/server.mjs",
  bundle: true,
  minify: true,
  platform: "node",
  format: "esm",
  external: ["pg"],
  define: { __APP_BUILD_ID__: JSON.stringify(process.env.APP_BUILD_ID ?? "dev") },
});
