import { defineConfig } from "vitest/config";

// Every integration file starts its own PGlite (WASM Postgres) and migrates it; with ~18 files starting at once that
// takes longer than vitest's 10 s hook default. Tests keep the 5 s default unless they say otherwise.
export default defineConfig({ test: { hookTimeout: 60_000, env: { LOG: "off" } } });
