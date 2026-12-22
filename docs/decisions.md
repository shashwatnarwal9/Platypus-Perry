# Decisions

Newest last. Departures from the spec are marked **Departure**; the user is told about each one first.

- **2026-12-22, toolchain.** As installed today: TypeScript 7.1 (native compiler), Hono 5, @hono/node-server 2, postgres.js 4, Vitest 5, Biome 2 for lint (formatter off). The spec pins no versions.
- **2026-12-22, timestamps.** postgres.js 4 lets the server type parameters, so every time column will be `timestamptz`.
- **2026-12-22, release command.** In Phase 0, `src/migrate.ts` (built to `dist/migrate.js`, as `fly.toml` expects) only proves that the release Machine reaches Postgres. Drizzle migrations replace it in Phase 1.
- **2026-12-22, unzip.** `fetch-pack` unzips with System32's bsdtar on Windows (Git Bash's GNU tar cannot read zip), `tar` on macOS and `unzip` on Linux.
- **2026-12-22, the spec stays local.** The spec of record is kept out of the repo; "section n" and "§n" in the code and docs cite its sections.
- **2026-12-22, Phase 1 before Gate 0.** The user allowed Phase 1 to start while Gate 0 waits on Fly and the NVIDIA key. **Departure** (approved): §18 says phases wait for the gate before.
- **2026-12-22, Phase 1 stack.** drizzle-orm 0.45, drizzle-kit 0.31 (migrations in `drizzle/`, applied by the release command), Zod 4.6, PGlite 0.6. `npm audit` reports 4 moderate advisories, all in esbuild pulled in by drizzle-kit: dev only, never shipped.
- **2026-12-22, rate limiter clock.** The §8 SQL is kept, but the minute comes from the injected clock instead of `now()`, so tests can freeze time; Machines are NTP-synced. Known ceiling: our clock and the TMS's differ (this laptop ran 1.7 s ahead), so a burst at a minute boundary can still draw a 429. Corrected after the Gate 1 review: closing our own minute on every 429 made that worse (a 2 s Retry-After became a 58 s wait). Now a 429 whose Retry-After ends more than 5 s before our minute does is waited out without closing our minute; a longer one still closes it, because the evaluators share the key and our count can be low. Tested with a mock TMS running 1.7 s behind.
- **2026-12-22, contract suite pacing.** The live run paces with a 60 s sliding window (27 calls), not local clock minutes, because the TMS counts by its own clock. Pacing by local minutes tripped 429s.
- **2026-12-22, `test:contract`.** A small wrapper script, because vitest refuses unknown flags such as `--live`.
- **2026-12-22, mock Sunday code.** The mock refuses Sundays with `BAD_DATE`, a guess until the Thursday 24 Dec re-probe records the real code.
- **2026-12-22, ledger details.** No-ops are judged on the last known shipment state, without an extra GET. Writes of one decision stop at the first that isn't finished (a re-attempt never goes before its address), and after a failure the rest are marked `failed` with `SKIPPED`. `resumePending` leaves rows touched in the last minute alone, because a turn may still be sending them.
