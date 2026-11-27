import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Один идентификатор попадает в браузерный бандл и в build-id.txt для API.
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
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "build-id.txt", source: buildId });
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
