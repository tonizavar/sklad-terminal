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
      name: "hosted-terminal-csp",
      transformIndexHtml() {
        const api = process.env.TERMINAL_HOSTED_CSP_API_ORIGIN;
        if (!api) return [];
        const origin = new URL(api);
        if (origin.protocol !== "https:" || origin.origin !== api) throw new Error("Invalid hosted API origin");
        return [
          { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content:
            `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${origin.origin}; font-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'` }, injectTo: "head-prepend" },
          { tag: "meta", attrs: { name: "referrer", content: "no-referrer" }, injectTo: "head-prepend" },
        ];
      },
    },
    {
      name: "app-build-id",
      transformIndexHtml() {
        return [{ tag: "meta", attrs: { name: "terminal-build", content: buildId }, injectTo: "head" }];
      },
      generateBundle(_options, bundle) {
        this.emitFile({ type: "asset", fileName: "build-id.txt", source: buildId });
        const staticFiles = [
          "index.html", "dock-at-dusk.webp", "manifest.webmanifest",
          "icon-192.png", "icon-512.png", "icon-maskable-512.png",
          "fonts/onest-cyrillic.woff2", "fonts/onest-latin.woff2",
          "fonts/jetbrains-mono-cyrillic.woff2", "fonts/jetbrains-mono-latin.woff2",
          ...Object.keys(bundle).filter((file) => /\.(?:js|css|webp)$/.test(file)),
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
  // Многострочные CSS-строки библиотек попадают в JS для Pages.
  // Экранированные переводы строк сохраняют их содержимое при переносе между ОС.
  esbuild: { supported: { "template-literal": false } },
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router"],
          controls: ["@radix-ui/react-dropdown-menu", "@radix-ui/react-dialog", "@radix-ui/react-alert-dialog"],
          query: ["@tanstack/react-query", "@trpc/react-query", "@trpc/client"],
        },
      },
    },
  },
});
