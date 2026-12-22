# Progress

Updated 22 December 2026, during Phase 1 (started before Gate 0 with the user's yes).

## Gates

| Gate | Status |
|---|---|
| 0 Ground truth | In progress. Blocked on Fly (flyctl, account, card) and the NVIDIA key |
| 1 Mock, client, ledger, feed | All Gate 1 tests pass on PGlite; the contract suite passes on the mock and live. Waiting for a real Postgres to run T08 and T11 with real locks |
| 2 Agent and hooks, deployed | Not started |
| 3 Hard set | Not started |
| 4 Feed, outreach, reminder, web chat | Not started (T14 already passes) |
| 5 Console | Not started |
| 6 Brand config, docs, demo | Not started |
| 7 Freeze | Not started |

## Phase 0

- [x] Pack read: README, brief and transcript in full. The JSONL statistics match §5 exactly.
- [x] Discovery draft: `docs/discovery.md`, under 900 words (a unit test checks it).
- [x] TMS probe: `docs/tms-contract.md`. 106 calls, 0 failed checks, 3 small differences from §4.
- [x] NVIDIA `GET /v1/models`: 33 models, including all six named in §9.2.
- [x] Scaffold: Hono server with `/healthz`, a hello page that runs one database query, temporary `/slow`; release command; Dockerfile; `fly.toml` from §6.
- [ ] User: install flyctl, `fly auth login`, card on the account; install gh, `gh auth login`.
- [ ] Create the Fly app and Postgres (`dellivery-ndr-rescue`, `dellivery-ndr-rescue-db`, region `sin`), attach.
- [ ] First deploy, after the user's yes. The hello page reaches Postgres.
- [ ] User: NVIDIA key in `.env` as `LLM_API_KEY`; then `node --env-file=.env scripts/llm-ping.mjs`.
- [ ] `fly status` shows exactly one Machine, still running 10 minutes after the last request.
- [ ] Measure a 55 s silent request through Fly's proxy, with and without keep-alive; write it down; remove `/slow`.
- [ ] Reviewer at the gate.

## Phase 1

| Piece | Where | Checked by |
|---|---|---|
| Mock TMS | `test/mock-tms/server.ts` | the contract suite |
| Contract suite | `test/contract/tms.contract.test.ts` | 18/18 on the mock (`npm run verify`), 18/18 live (`npm run test:contract -- --live`) |
| Slot rules (IST, window, Sunday, last call) | `src/core/slots.ts` | `test/unit/slots.test.ts` |
| Schema and migrations | `src/server/schema.ts`, `drizzle/` | every integration test migrates a fresh database |
| Keys at rest, keyed hashes | `src/server/crypto.ts` | `test/unit/crypto.test.ts` |
| Rate limiter | `src/server/rate.ts` | `test/integration/rate.test.ts` (12 background, then 18 interactive, then none) |
| TMS client | `src/server/tms.ts` | T01, T07 (both), T08, refusals never retried, pincode cache |
| Write ledger | `src/server/ledger.ts` | T02, T03, T04, T05, T09, T10 (slot and AWB), T11, T12, send order, no-ops, refusals to decide |
| Feed reader | `src/server/feed.ts` | T13 (with a forward-reading control that does miss NDRs), T14 |

Mutation checks: making idempotency keys a payload hash fails T09; switching off the verify step fails both T10s.

Still to do for Gate 1:
- [ ] T08 and T11 against a real Postgres (`TEST_DATABASE_URL`). On PGlite they pass but are serialised, so they prove nothing about locks. Needs Docker Desktop running, or the Fly database through `fly mpg proxy`.
- [ ] Reviewer at the gate.

## Open questions for the user

1. The GitHub repo is `shashwatnarwal9/Platypus-Perry`; the spec says `platypus-perry`. Rename, or keep?
2. Is that repo public yet?
3. §9.3 gives every `preferred_language: hi` customer a Devanagari opener, including Delhi, Mumbai and Jaipur. Fatima says half the north replies in Hinglish. Keep §9.3 (replies switch to the customer's script anyway)?
4. Desk contact text. Until then: "reply HELP and our team will talk to you here".
5. Later: native Hindi and Tamil readers for `docs/templates-review.md`.
6. The spec in the public repo, or kept local?

Questions for Ritu are in `docs/discovery.md`.

## Re-probe

Thursday 24 December IST: the re-attempt window then includes a Sunday, so the Sunday error code can be recorded (the mock guesses `BAD_DATE`).

## Next step

Run T08 and T11 on a real Postgres as soon as one exists, then the reviewer, to close Gate 1. Phase 2 (agent and hooks) waits for Gate 1; Gate 0's Fly work can happen in parallel once the account is ready.
