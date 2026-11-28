import { readFileSync } from "node:fs";
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Один идентификатор связывает текущую страницу, опубликованный build-id и кэш.
const buildId = process.env.APP_BUILD_ID ?? process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "dev";

// https://vite.dev/config/
export default defineConfig({
  base: process.env.PAGES_BASE ?? "/",
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
  plugins: [
    {
      name: "app-build-id",
      generateBundle(_options, bundle) {
        this.emitFile({ type: "asset", fileName: "build-id.txt", source: buildId });
        const staticFiles = [
          "index.html", "depot-dusk.webp", "manifest.webmanifest", "icon-192.png",
          ...Object.keys(bundle).filter((file) => /\.(?:js|css)$/.test(file)),
        ];
        const worker = readFileSync(path.join(__dirname, "scripts/service-worker.js"), "utf8")
          .replace('"sklad-pages-terminal-__BUILD_ID__"', JSON.stringify("sklad-pages-terminal-" + buildId))
          .replace("__STATIC_FILES__", JSON.stringify(staticFiles));
        this.emitFile({ type: "asset", fileName: "sw.js", source: worker });
      },
    },
    react(),
  ],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      "db": path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router"],
          query: ["@tanstack/react-query", "@trpc/react-query", "@trpc/client"],
        },
      },
    },
  },
});
