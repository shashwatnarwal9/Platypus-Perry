# Decisions

Newest last. Departures from the spec are marked **Departure**; the user is told about each one first.

- **2026-12-22, toolchain.** As installed today: TypeScript 7.1 (native compiler), Hono 5, @hono/node-server 2, postgres.js 4, Vitest 5, Biome 2 for lint (formatter off). The spec pins no versions.
- **2026-12-22, timestamps.** postgres.js 4 lets the server type parameters, so every time column will be `timestamptz`.
- **2026-12-22, release command.** In Phase 0, `src/migrate.ts` (built to `dist/migrate.js`, as `fly.toml` expects) only proves that the release Machine reaches Postgres. Drizzle migrations replace it in Phase 1.
- **2026-12-22, unzip.** `fetch-pack` unzips with System32's bsdtar on Windows (Git Bash's GNU tar cannot read zip), `tar` on macOS and `unzip` on Linux.
- **2026-12-22, the spec stays local.** The spec of record is kept out of the repo; "section n" and "§n" in the code and docs cite its sections.
