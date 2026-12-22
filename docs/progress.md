# Progress

Updated 22 December 2026, at Gate 2 (code checks green; the deploy checks wait on Fly). Phase 3 has started.

## Gates

| Gate | Status |
|---|---|
| 0 Ground truth | Open. Waiting on the user for Fly (flyctl, account, card) and the NVIDIA key. Everything else is done |
| 1 Mock, client, ledger, feed | **Passed** 22 Dec: T01 to T05 and T07 to T13, contract suite on the mock and live, reviewer's 10 findings handled (below) |
| 2 Agent and hooks, deployed | Code checks **pass** 22 Dec (below), reviewer's 7 findings fixed. Open: T31 and `smoke` against the public URL (Fly), the bake-off (NVIDIA key) |
| 3 Hard set | In progress: harness done; half B being written by a fresh subagent; half A next |
| 4 Feed, outreach, reminder, web chat | Not started (T14 already passes) |
| 5 Console | Not started |
| 6 Brand config, docs, demo | Not started |
| 7 Freeze | Not started |

## Ready to push

Nothing has been pushed. Branch `main`, all local, waiting for the user's yes (the first push also creates the public repo):

- `c000559` .. `cb4d4fe`: Phase 0 and Phase 1 (see `git log`).
- `c0f0e7b` fix: Gate 1 review findings.
- `863b13d`, `313b00a`: Phase 2 (parser, engine, hooks, harness).
- The Gate 2 commit that follows this update.

## Owed by the user

Blocking:
1. Fly: install flyctl (`pwsh -Command "iwr https://fly.io/install.ps1 -useb | iex"`), `fly auth login`, a card on the account. Blocks Gate 0, deploys, T31 and `smoke` against the public URL.
2. NVIDIA key in `.env` as `LLM_API_KEY`. There is still no `.env` in `E:\Platypus-Perry` (checked by name only, never read; only `.env.example` is there, unchanged). So the test call has not run: no 401 or 403, just no key. It blocks the ping, the model bake-off, the `--force-llm` samples run and the LLM half of the agent. Until then the agent runs on the rules parser, which T25 requires to pass the samples anyway. The key also appeared in the chat, so it sits in this session's local transcript: worth regenerating after the submission.

Not blocking:
3. `gh auth login` (needed only for the first push).
4. Native Hindi and Tamil readers for `docs/templates-review.md`.
5. Desk contact text. Until then: "reply HELP and our team will talk to you here".
6. Comments on `docs/discovery.md` (not waiting for them).
7. Answers to the open questions below.

## Open questions for the user

1. The GitHub repo is `shashwatnarwal9/Platypus-Perry`; the spec says `platypus-perry`. Rename, or keep?
2. §9.3 gives every `preferred_language: hi` customer a Devanagari opener, including Delhi, Mumbai and Jaipur. Fatima says half the north replies in Hinglish. Keep §9.3 (replies switch to the customer's script anyway)?
3. The spec in the public repo, or kept local?

Questions for Ritu are in `docs/discovery.md`.

## Phase 0

- [x] Pack read; discovery draft (`docs/discovery.md`, under 900 words, unit-tested); TMS probe (`docs/tms-contract.md`); NVIDIA `GET /v1/models`; scaffold.
- [ ] Create the Fly app and Postgres (`dellivery-ndr-rescue`, `dellivery-ndr-rescue-db`, region `sin`), attach. Needs item 1 above.
- [ ] First deploy; the hello page reaches Postgres.
- [ ] `node --env-file=.env scripts/llm-ping.mjs`. Needs item 2 above.
- [ ] `fly status` shows one Machine, still running 10 minutes after the last request.
- [ ] Measure a 55 s silent request through Fly's proxy, with and without keep-alive; write it down; remove `/slow`.
- [ ] Reviewer at the gate.

## Phase 1 (Gate 1 passed)

| Piece | Where | Checked by |
|---|---|---|
| Mock TMS | `test/mock-tms/server.ts` | the contract suite |
| Contract suite | `test/contract/tms.contract.test.ts` | 18/18 on the mock (`npm run verify`). Live (`npm run test:contract -- --live`), 22 Dec after the Gate 1 fixes: 17/18 in the full run; the 429 check had started its burst in our first seconds and straddled the TMS's minute boundary (1.7 s behind ours), so it now starts between :05 and :40 and passed when run again alone |
| Slot rules (IST, window, Sunday, last call) | `src/core/slots.ts` | `test/unit/slots.test.ts` |
| Schema and migrations | `src/server/schema.ts`, `drizzle/` | every integration test migrates a fresh database |
| Keys at rest, keyed hashes | `src/server/crypto.ts` | `test/unit/crypto.test.ts` |
| Rate limiter | `src/server/rate.ts` | `test/integration/rate.test.ts` |
| TMS client | `src/server/tms.ts` | T01, T07 (three cases, one with the TMS clock 1.7 s behind), T08, refusals never retried (400, 401, 404, 409, 422), attempts cut at the deadline, pincode cache |
| Write ledger | `src/server/ledger.ts` | T02 to T05, T09, T10 (slot and AWB), T11, T12, send order, no-ops, refusals to decide, superseding, row 22 opt-out, one deadline per turn |
| Feed reader | `src/server/feed.ts` | T13 (with a forward-reading control that does miss NDRs), T14, a poll that fails part-way |

Real Postgres: `TEST_DATABASE_URL=postgres://test@localhost:55432/postgres npx vitest run test/integration` on a throwaway PostgreSQL 17.6 cluster on this laptop: 4 files, 31 tests passed, T08 and T11 among them, every test database dropped afterwards. On PGlite those two are serialised and prove nothing about locks.

Mutation checks: payload-hash keys fail T09; no verify step fails both T10s; a poll that ignores `mustReach` fails its test; a client that retries a 409 fails the refusal test.

### Gate 1 review (10 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | A new decision didn't cancel an older write still pending on the same AWB; the due job could send it afterwards | Fixed: `decide()` marks those rows `superseded` (re-attempt and RTO replace each other; address replaces address), with a timeline event. `execute()` re-reads each row before sending. Test added |
| 2 | After a failed write, the opt-out in the same proposal was skipped | Fixed: the opt-out always goes out, after the instruction, whether it was refused or is pending. Two tests |
| 3 | Deciding an opt-out set the phase to `writing` | Fixed: an opt-out phase stays. Test added |
| 4 | An attempt could run 5 s past the turn deadline; write and reconcile GET each got their own 55 s | Fixed: every attempt is cut at the deadline, none starts with under 250 ms left, and `execute()` sets one deadline for the whole proposal. Two tests |
| 5 | T08 and T11 prove nothing on PGlite | Already done: both pass on real Postgres 17.6 (above) |
| 6 | The contract suite didn't check the status after a re-attempt that follows an RTO | Probed live (5 calls): `REATTEMPT_SCHEDULED` with the new `next_attempt`. The suite asserts it now; `docs/tms-contract.md` records it |
| 7 | Closing our own minute on every 429 turned a 2 s Retry-After at a minute boundary into a 58 s wait | Fixed in `tms.ts` (`SKEW_MARGIN_MS`); `docs/decisions.md` corrected. Test with a mock TMS 1.7 s behind |
| 8 | T07 couldn't tell Retry-After from "wait for our next minute"; the refusal test covered only 422 | Fixed with the skewed-clock test and a refusal test for 400, 401, 404, 409 and 422 |
| 9 | A poll that failed part-way left the missed page to the hourly sweep | Fixed: `poll()` returns `incompleteAt`, and the next poll reads down to it (`mustReach`). The poll job stores it (Phase 4) |
| 10 | The code read `APP_SECRET`; §17 names `APP_ENCRYPTION_KEY` | Renamed everywhere, `.env.example` too |

## Phase 2 (code checks green)

| Check | Result, 22 Dec |
|---|---|
| `npm run eval -- samples` | **1200/1200** (300 each on Monday, Thursday, Friday, Saturday), 0 unsafe, rules only (no key yet). Reply language 1112/1116: the 4 are CONV225 on each day, a customer labelled Hinglish who typed only STOP, so the goodbye stays in the opener's English, as §9.3 says for STOP |
| `npm run eval -- chaos` | **224/224** writing conversations, 0 duplicates, 0 unsafe; seed 7 injected 103 failed reads and 80 lost write responses. Seeds 11 and 23 also clean |
| T06, T15 to T28, T32, T34 | pass: `npm run verify` exit 0, 20 files, 299 tests (lint 1 old info in `probe-tms.mjs`) |
| `smoke` | 12/12 against a local server and the **live sandbox TMS** (4 languages, one pincode from another city, 2 opt-outs); not yet against the public URL |
| T31, `smoke` on the public URL | wait on Fly |
| Bake-off, NVIDIA ping, `samples --force-llm` | wait on the key |

Mutation checks (each made a test fail, then was reverted): no fallback after a 429; no Zod check on the model's JSON; no address mode in the masker (T24 only fails without the capitalised-word layer too); T19's street check at 2 characters; the due job's resume loop off; the drain left out of SIGTERM; the Sunday rule off in the harness (47 Saturday misses); the reminder flag never set (3 reminders).

### Gate 2 review (7 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | A yes to "Should we stop messaging you?" went through the ordinary write path: "Done. Which day and time?", no opt-out recorded, reminders kept coming. Unsafe | Fixed: that yes opts out through the same path as STOP, and the engine sends any confirmed opt-out there. Tests in T20 and T34 |
| 2 | Repeating a day we can't do (Sunday, an over slot, beyond +3) booked the counter-proposal without a yes; so did "No, Thursday evening". Unsafe | Fixed: the same details again count as yes only to a plain proposal, and never with a no. Three tests |
| 3 | "delivery stop karo" opted out on rules alone | Fixed: bare stop words opt out only as the whole message; "delivery stop karo" is a cancellation. T21 has 3 more phrases; the 5 stop words alone still opt out. Decision logged |
| 4 | Only the first name from the TMS was masked | Fixed: the full name is masked. T24 case with the surname alone |
| 5 | A reply the promise guard blocked left its proposal pending; "Choti Chaupar" tripped the guard | Fixed: a safe line and the desk instead, proposal dropped; the short guard words match whole words. Two tests |
| 6 | T34 couldn't fail on "nothing is written on a guess" | Fixed: a case with a proposal pending, no budget and three unsure replies, then an unsure opt-out |
| 7 | `canMessage()` was checked only at the start of a turn | Fixed: checked again before every message. T28 case: STOP on one parcel while the other's turn waits on the model |
| + | Found while fixing: a budget of 0 still granted the first call of each minute | Fixed, with a rate test |

Every fix started as a failing test (10 failed for the reasons the reviewer gave, then passed).

## Phase 3 (in progress)

- `npm run eval -- hard` (`test/eval/hard.ts`): gold is the ordered TMS writes, the desk flag and what the last message does; a per-row clock and NDR; silence as `{"wait_min": n}`. The judge has its own test (`test/integration/hard-judge.test.ts`, two mutations caught).
- Half B, 88 conversations: a fresh subagent writing from a brief that holds only spec §9.3 to §9.7, the world facts and the format (`test/fixtures/hard_set_b.jsonl`). It sees no code.
- Half A, 72 conversations: mine (`test/fixtures/hard_set_a.jsonl`), gold written before any run.

## Re-probe

Thursday 24 December IST: the re-attempt window then includes a Sunday, so the Sunday error code can be recorded (the mock guesses `BAD_DATE`).

## Next step

Phase 3: write half A, run `hard` on both halves, explain every miss, fix what is the agent's fault, then T24 on the hard set. Deploy, T31 and public `smoke` as soon as Fly is ready; the bake-off and `--force-llm` as soon as the key is in `.env`.
