import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The console and the customer pages (section 12 and the UI spec): one app, built into dist/web and served by Hono.
// `npm run dev:web` serves it on :5173 with the API proxied to `npm run dev` on :8080. npm runs it from the repo root,
// which the paths below start from.
export default defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": dirname(fileURLToPath(import.meta.url)) } },
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:8080" } },
});
