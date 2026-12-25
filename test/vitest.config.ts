import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Every integration file starts its own PGlite (WASM Postgres) and migrates it; with ~18 files starting at once that
// takes longer than vitest's 10 s hook default. While they all run, a turn or a second world can take more than 5 s
// too (seen on this machine), so tests get 20 s. The `@` alias is the web app's (src/web/vite.config.ts), for test/web.
// `npm test` passes this file to vitest with --config; test paths stay relative to the repo folder.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../src/web", import.meta.url)) } },
  test: { hookTimeout: 60_000, testTimeout: 20_000, env: { LOG: "off" } },
});
