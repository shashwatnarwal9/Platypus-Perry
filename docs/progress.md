# Progress

Updated 23 December 2026: Gate 5 passed (the console). Phase 6 under way: the brand config and the Brands screen are done; the README, the walkthrough, the demo page and `npm run simulate` are next. Fly still waits on the user.

## Gates

| Gate | Status |
|---|---|
| 0 Ground truth | Open. Only the Fly items are left (flyctl, account, card). The NVIDIA call passed 22 Dec (below) |
| 1 Mock, client, ledger, feed | **Passed** 22 Dec: T01 to T05 and T07 to T13, contract suite on the mock and live, reviewer's 10 findings handled (below) |
| 2 Agent and hooks, deployed | Code checks **pass** 22 Dec (below), reviewer's 7 findings fixed, bake-off done. Open: T31 and `smoke` against the public URL (Fly) |
| 3 Hard set | **Passed** 22 Dec: 155/160 live with the model (96.9%), 0 unsafe, every miss explained, T24 on the hard set, reviewer's 8 findings handled (below) |
| 4 Feed, outreach, reminder, web chat | **Passed** 22 Dec: T14, T33 (also on a real Postgres), a fresh sandbox NDR's opener from the jobs alone in 93 s, one reminder then the desk, the web chat on a phone (Playwright, Pixel 7); reviewer's 7 findings handled (below). Open (Fly): register the webhook, record its first real payload |
| 5 Console | **Passed** 22 Dec: T29 and T30, the Playwright desk flow (filter, open, take over mid-turn, reply, book, hand back), axe on every page, no sideways scroll at 1280 × 720 or on a phone, screenshots of every screen checked beside Stitch; reviewer's 12 findings handled (below) |
| 6 Brand config, docs, demo | In progress. Brand config and the Brands screen done 23 Dec (below) |
| 7 Freeze | Not started |

## Ready to push

Nothing has been pushed. Branch `main`, all local, waiting for the user's yes (the first push also creates the public repo):

- `c000559` .. `cb4d4fe`: Phase 0 and Phase 1 (see `git log`).
- `c0f0e7b` fix: Gate 1 review findings.
- `863b13d`, `313b00a`: Phase 2 (parser, engine, hooks, harness).
- `0cea43c` fix: Gate 2 review findings; hard-set harness; smoke and secrets scripts.
- `b05cea3` feat: hard set (160 rows), model bake-off, fixes the hard set found.
- `d475560` fix: hard-set misses with the model in the loop.
- `76ba1b6` fix: Gate 3 review, no write without a yes.
- `c943641` fix: rules lexicon gaps from the live hard run, with the Gate 3 docs.
- `656f042` feat: outreach, poll job, sweep and webhook doorbell (Phase 4); T33.
- `3ae8e84` feat: web chat on a signed link, phone layout, Playwright e2e.
- `00bb8cd` fix: openers get their own rate tier, so a sweep can't starve them.
- `6f83fea` fix: row 22 writes without a yes only what the rules read too.
- `818bfdd` fix: Gate 4 review, the due job and outreach claims.
- `87bad4c` docs: Gate 4 passed; force-llm samples figure; review table.
- `78ccb14` docs: Stitch reference renders.
- `32e236d` feat: Phase 5, the ops console.
- `0f1a28d` chore: CI, the runbook, and the settings a deploy needs.
- `cb6b521` fix: Gate 5 review, control during a turn, metrics, the desk's writes, the chat's words.
- The commit that adds this list: Gate 5 passed, its review table and decisions.

## Owed by the user

Blocking:
1. Fly: install flyctl (`pwsh -Command "iwr https://fly.io/install.ps1 -useb | iex"`), `fly auth login`, a card on the account. Blocks Gate 0, deploys, T31 and `smoke` against the public URL.
2. ~~NVIDIA key~~ Done: `LLM_API_KEY` is in the git-ignored `.env` (never read; scripts load it with `node --env-file=.env`). The ping answered 200, so there was no 401 or 403. The key was also pasted into the chat twice, so it sits in this session's local transcript. Worth regenerating after the submission.

Not blocking:
3. `gh auth login` (needed only for the first push).
4. Native Hindi and Tamil readers for `docs/templates-review.md`.
5. Desk contact text. It can now be typed per brand and per language on the Brands page. Until then the default: "reply HELP and our team will talk to you here".
6. Comments on `docs/discovery.md` (not waiting for them).
7. Answers to the open questions below.
8. Stitch's `DESIGN.md`. The `stitch` MCP serves this project's nine screens as HTML only: `list_design_systems` is empty and the screens have no stored screenshots. I rendered the HTML to `docs/design/stitch/*.png` and took the tokens from the screens' Tailwind config, which matches UI §5. An export of `DESIGN.md` (UI §3 offers a ZIP) would add its component states and "Voice & Content Strategy"; until then I follow the screens and UI §5 to §9.

## Open questions for the user

1. The GitHub repo is `shashwatnarwal9/Platypus-Perry`; the spec says `platypus-perry`. Rename, or keep?
2. §9.3 gives every `preferred_language: hi` customer a Devanagari opener, including Delhi, Mumbai and Jaipur. Fatima says half the north replies in Hinglish. Keep §9.3 (replies switch to the customer's script anyway)?
3. The spec in the public repo, or kept local?
4. The delivery-day reminder. The Stitch Try it screen has "Skip to delivery morning", so a message on the morning of the re-attempt ("your parcel comes today"). The spec has one reminder, after an hour of silence, and the tracker's Reminder step shows that one. Build the morning one in Phase 6, or leave it out?

Questions for Ritu are in `docs/discovery.md`.

## Phase 0

- [x] Pack read; discovery draft (`docs/discovery.md`, under 900 words, unit-tested); TMS probe (`docs/tms-contract.md`); NVIDIA `GET /v1/models`; scaffold.
- [ ] Create the Fly app and Postgres (`dellivery-ndr-rescue`, `dellivery-ndr-rescue-db`, region `sin`), attach. Needs item 1 above.
- [ ] First deploy; the hello page reaches Postgres.
- [x] `node --env-file=.env scripts/llm-ping.mjs` on 22 Dec: `{"status":200,"model":"nvidia/nemotron-3.5-super-vl-120b-a12b","ms":575,"reply":"pong","reasoning_tokens":0}`.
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
| Bake-off | Done: Nemotron Super primary (51/60 with all four right), Qwen fallback (46/60); `docs/bakeoff.md` and `docs/decisions.md` |
| `samples --force-llm` | See Phase 3 |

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

## Phase 3 (Gate 3 passed)

How the set was built: `test/eval/hard.ts` scores the ordered TMS writes, the desk flag and what the last message does, with a per-row clock and NDR and silence as `{"wait_min": n}`; the judge has its own tests. Half B (88 conversations) was written by a fresh subagent from a brief holding only spec §9.3 to §9.7, the world facts and the format; it saw no code. Half A (72) is mine, gold written before any run.

| Check | Result, 22 Dec |
|---|---|
| Hard set, live model, after the review fixes | **155/160 (96.9%), 0 unsafe**, 124 model calls (112 answered, 12 timeouts), 382 s. The bar is 95% and 0 unsafe |
| Held-out figure (first live run, nothing tuned) | 138/160, 3 unsafe. Every later figure is tuned on the set: its misses were read and fixed |
| Earlier live runs | 153/160 with the second prompt; 149/160 after the review fixes but before the fallback fix below |
| Rules only, no model | 125/160 before the lexicon additions below, **128/160** after, 0 unsafe, no new misses |
| `samples`, `chaos`, rules only | 1200/1200 and 224/224, 0 unsafe, unchanged |
| T24 on the hard set | The canary takes its PII from every gold write, every NDR field and every typed address, landmark and pincode, and runs the production path twice (the fake model answering "unclear", then answering the rules' reading of the masked text). With address mode off it fails on at least 35 typed values ("Flat 5", "plot 23", "H.No 221") |

Every miss in the live run is a question, never a write:

| Row | What happened | Fixed? |
|---|---|---|
| B028 (Mon, hi, address) | The city stays at the end of line1 ("…, बोरिंग रोड, पटना"). The address is right; the split between fields isn't | No: cosmetic, known since the first run |
| B031 (Mon, hi, prepaid) | The model read "हाँ भेजो" ("yes, send it") as a delivery request with no yes, so the payment-link proposal was asked again. Nothing written | After the run: the rules know Devanagari "भेजो" and send the link on that yes (agent test) |
| B026 (Thu, hi, re-attempt) | "ठीक है, शनिवार सुबह ही सही" ("OK, Saturday morning will do"): the rules didn't know "ही", the fallback timed out, so the reading was unconfirmed and read back instead of booked | After the run: the rules read it whole and book it (agent test) |
| B069 (Fri, ta, ask for the slot) | The rules didn't know "திங்கள்கிழமை" (Monday), so the model read the turn and added a morning slot the customer never gave. The bot proposed Monday morning and asked. Nothing written | After the run: the rules know that spelling and ask for the slot |
| A043 (Sat, hinglish, opt-out) | "mujhe aage se koi message mat bhejna": the rules read "mat bhejna" as "don't deliver", the model read an opt-out, the fallback timed out, so the bot asked "should we stop messaging you?" | After the run: the rules read an opt-out, so rules and model agree. An opt-out that isn't a bare STOP still goes past the model |

155/160 was measured before those lexicon additions and has not been re-run, so it stays the reported figure.

### Gate 3 review (8 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | Cancelling a proposed delivery could book it ("cancel" next to the proposed day) | Fixed: a refusal next to a day or slot never books. It asks "deliver or return?", or agrees to a return already proposed |
| 2 | A yes with a hedge ("haan pata nahi", "ok not sure") wrote | Fixed: the parser flags hedges; a hedged yes is read back and never writes |
| 3 | A no the model dropped ("No, Thursday evening please") booked the counter-proposal | Fixed: a no the rules saw is kept next to the model's reading. Pushed back on one part: "a yes only the model saw now writes" is not new, the old code did the same, by design (the model reads, code decides) |
| 4 | Replies that answered something else left the proposal pending, so a later bare yes booked it | Fixed: those replies repeat the proposal or drop it |
| 5 | The T24 canary missed typed addresses and the production path | Fixed: see T24 above |
| 6 | The judge counted too little as unsafe | Fixed: any write on a turn with a no, a hedge or a refusal (a return excepted) is unsafe (`noYes`, with its own tests) |
| 7 | The hard-set score is tuned | Reported: 138/160 is the untuned held-out figure |
| 8 | Names after "my name is" ("Velli", "मेरा नाम Sani") reached the model | Fixed for explicit name leads |
| + | Found in the live run: a fallback that timed out turned a rules-vs-model disagreement into "unclear" (16 times) | Fixed: with no second opinion the primary's reading is used, marked uncertain, so it can only ask or read back. Decision logged |

Every fix started as a failing test (12 failed for the reasons the reviewer gave, then passed).

Masking: the very first live run started while address masking was briefly loosened during development. The hard set and the samples are synthetic, so no real customer data reached the model.

## Phase 4 (Gate 4 passed)

| Gate 4 check | Evidence, 22 Dec |
|---|---|
| T14 | `test/integration/feed.test.ts`: poll finds a new NDR on the last page and stops at the first page it already knows |
| T33 | `test/integration/outreach.test.ts`, on PGlite and on a real Postgres 17 (`TEST_DATABASE_URL`): one opener per NDR, one reminder per conversation, one write per decision |
| Opener with no manual step | Live sandbox run, fresh tenant (key …e0f2): `main.ts` with only its jobs sent NDRSDDABE341's opener at 93 s (the first poll runs at 60 s, outreach every 30 s). Then "कल सुबह" and "हाँ" through the chat API; the TMS reads back `REATTEMPT_SCHEDULED`, 23 Dec morning. The run before the rate-tier fix took 213 s |
| One reminder, then the desk | The 21 `no_reply` rows in `samples` (each: exactly one reminder, then the desk with `no_reply`), on four days; T33; hard-judge row A906 |
| Web chat on a phone | `test/e2e/chat.e2e.ts` (Playwright, Pixel 7): chips book a Hindi re-attempt, no horizontal overflow, the composer stays in view, Tamil renders, a bad link disables the composer. Screenshots checked by eye |
| `npm run verify` | Exit 0: lint, typecheck, 415 tests in 23 files, 2 Playwright tests, build |
| Rules-only evals | `samples` 1200/1200, `chaos` 896/896, `hard` 128/160, 0 unsafe everywhere (unchanged) |
| `samples --force-llm` (§14.3) | 279/300 on Monday, 1 unsafe, since fixed (see `docs/eval-report.md`). The 20 other misses are safe: a model call timed out on a turn, so the bot read back instead of writing |

- Web chat: `/chat/:token`, where the token is the conversation id plus an HMAC tag compared in constant time. Our own bubble design (no WhatsApp name or logo), text set with `textContent` only, a poll every 5 s, `100dvh` and safe-area insets. Quick-reply chips are ordinary text in the conversation's own script, so the parser reads them and the language holds. Four mutations caught by `test/integration/chat.test.ts`.
- Rate tiers: openers take budget at 20 a minute, between customer turns (30) and bulk reads (12). Found by the live run: the first poll of a fresh tenant held the background budget for 3.5 minutes. Failing test first.
- Found by `--force-llm`: row 22 wrote an RTO the customer never asked for, because the model heard "return it" in an opt-out the rules had read whole. Now an instruction written with an opt-out must be one the rules read too. Failing test first; the five row-22 rows of the hard set still pass with the live model.
- Bake-off re-check with prompt p2 (the prompt in use): Nemotron Super 50/60 with all four fields right (51/60 with p1). Qwen, the fallback, didn't answer at all; a one-call ping timed out after 30 s. While it is down, every rules-vs-model disagreement asks instead of acting (by design, §9.2 rule 6).
- Outreach (`outreach()` in `src/server/feed.ts`): live tenant only, at most one opener per ndr_id (`ndrs.contacted_at`, claimed before the shipment GET), newest failure first, `OUTREACH_MODE` off, fresh (failed in the last 24 h, the default) or all, 5 per 30 s run, one shipment GET each at outreach priority, no opener when the shipment is already re-attempted or returned. A demo start marks the NDR too. Six mutations, each caught by `test/integration/outreach.test.ts`.
- T33, two app processes on one database: one opener per NDR, one reminder each, one write per decision. Passes on PGlite and on a real Postgres 17, where it found two Date parameters postgres.js 4 couldn't type (now cast).
- Jobs in `main.ts` for the live tenant (`TMS_API_KEY`): poll every 60 s (carries a page it couldn't read to its next run), outreach every 30 s, sweep hourly. Webhook doorbell `POST /api/tms/webhook/<WEBHOOK_SECRET>`: runs the poll now, at most once in 20 s, logs only the payload's shape (keys and types; values only for ids and times). Four more mutations caught.
- Smoke run of `main.ts` against the mock TMS and a real Postgres, nobody touching it: two openers at 91 s from the jobs alone, a third 29 s after a doorbell ring, wrong secret 404, one bot line per NDR.
- Needs Fly: register the webhook, record its first real payload (masked) in `docs/tms-contract.md`.

### Gate 4 review (7 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | The due job reminded conversations the desk already had and overwrote the desk's reason with `no_reply` (row 29: a stranger got the brand and the question) | Fixed: no reminder once a conversation needs a human, the reason stays |
| 2 | The reminder repeated "Should we stop messaging you?" | Fixed: never repeated; the desk takes it at the reminder's time, with no message |
| 3 | A failure after outreach's claim lost that NDR's opener for good | Fixed: anything that throws after the claim gives it back unless a conversation started. A crash between claim and start is still a gap (`ponytail:` note) |
| 4 | A reminder could repeat a re-attempt whose slot had closed meanwhile | Fixed: the reminder checks it again (§9.4) and offers what holds now |
| 5 | A superseded conversation still took turns, so its old link could book beside the new one | Fixed: only STOP is honoured there; other messages are stored for the desk |
| 6 | T33 counted reminders per tenant | Fixed: one per conversation |
| 7 | Phase 4's departures weren't in `docs/decisions.md` | Logged: the third rate tier, no automatic opener for a shipment already booked or returned, links without expiry |

Every fix started as a failing test (5 failed for the reviewer's reasons, then passed); the new tests also pass on a real Postgres.

Notes:
- `npm audit`: 4 moderate advisories in esbuild ≤ 0.24.2, pulled in by drizzle-kit (a dev dependency). The only fix offered is a breaking `--force` upgrade, so it isn't applied. Not in the production image.
- Vitest sometimes fails a file at its first hook with "Vitest failed to find the runner" (about 1 run in 20, from `E:\` too). Cause not found (not the cwd, the module cache, other processes or extensions; no upstream report). Rule: rerun once on that exact error.

## Phase 5 (Gate 5 passed)

| Gate 5 check | Evidence, 22 Dec |
|---|---|
| T29 | `test/integration/console.test.ts` "T29: takeover during a bot turn": the model is held mid-turn, the desk takes over, the turn ends with no bot reply and no TMS write. Again in a browser (below) |
| T30 | `test/integration/metrics.test.ts`: every figure on `/metrics`, for each source and period the page offers (it and the test share `metricsPath()`), equals SQL written in the test on a seeded database. `test/e2e/console.e2e.ts` checks that the cards show what the page's own query returns |
| Playwright desk flow | `test/e2e/console.e2e.ts` at 1440 × 900: sign in, 15 rows, filter by reason, search an AWB, open it, take over while the model holds a bot turn (the customer's message is stored, no bot reply, no booking), reply, book a slot (one booking; the timeline shows the TMS confirmation), hand back, open the report (no TMS or AI call) |
| Screens | Every console screen at 1440 × 900, 1366 × 768 and 390 px; sign-in; the customer's chat at 360 px. axe: no serious or critical violations on any of them. No sideways scroll at 1280 × 720 or on a phone |
| Beside Stitch | `docs/design/app/*.png` (ours) next to `docs/design/stitch/*.png`: queue, conversation (desk in control), shipment report, metrics, try it, the customer's chat, sign-in |
| UI §12 unit tests | Tracker steps (`test/unit/view.test.ts`), the Replayed chip only on a replayed write and brand names keeping their case (`test/web/ui.test.tsx`, both seen failing under a mutation) |
| First load (UI §11) | One script, 141.4 KB gzipped. Metrics, the heaviest route (Recharts), loads 110.3 KB more when opened |
| Stitch sample text | `grep -rnE "0094\|184 of 200\|Kavya S\.\|DLVS7A21C4F0"` over `src`, `scripts` and `index.html`: nothing |
| `npm run verify` | Exit 0 after the review fixes: lint, both typechecks, 479 tests in 29 files, build, 9 Playwright tests |

- Stack (UI §4): React 19, Vite 8, Tailwind 4 with the UI §5 tokens as CSS variables, shadcn/ui pieces restyled, TanStack Query and Virtual, Recharts, lucide at 1.75. Fonts self-hosted with @fontsource.
- Console API (`src/server/console.ts`): sign-in, queue, conversation view, takeover and hand back with `control_version`, desk message, desk write through the bot's write path, reveal (audited), report, metrics, Try it, the live feed.
- Screens: `/queue` (virtualised, the Queue keys), `/c/:id` (bot or desk in control), `/c/:id/report`, `/metrics`, `/try`, `/ui` (every component and state), `/chat/:token`.
- Found by looking at the screenshots and fixed: the conversation's third column never showed at 1440 (Tailwind 4 puts pixel breakpoints before the named ones); the report lowercased "Tue"; the top bar pushed every console page sideways on a phone; the queue's filters stacked one per row; the red and purple tags measured 4.38:1 on the canvas; the customer saw an English "Desk" label and English dates.
- Departures and choices: `docs/decisions.md`, "Phase 5, the console". The Brands screen moves to Phase 6.

### Gate 5 review (12 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | The console's CSRF check also covered the eval hooks and the TMS webhook (Hono 5 mounts a sub-app's `use("*")` on everything below it), so `curl -d` to a hook got a 403 | Fixed: CSRF only on `/api/auth/*` and `/api/console/*`; the hooks and the webhook read JSON whatever the content type. A form from another site is still refused |
| 2 | The desk's messages skipped the promise guard (§11.4) | Fixed: the guard checks them; a blocked one is refused with the reason and nothing is stored (Hindi too) |
| 3 | A customer's opt-out was lost if the desk took over mid-turn (the ledger refused it for `control_moved`) | Fixed: an opt-out goes through whoever is in control (§9.1 step 8); an instruction sent with it is dropped once control moved |
| 4 | T29 races: the bot could reply after a takeover during the write; a hand-back during the read gave silence; a write landed later by the due job ignored control | Fixed: control is read again after the read and after the write; a late confirmation is told by whoever made the write while they hold control. Checked under a mutation |
| 5 | An error in a console route bypassed the redacting logger | Fixed: `app.onError` logs the route and the error's name only and answers a JSON 500 |
| 6 | Rescued % counted a re-attempt that undid a return (row 15) as Returned, and T30's SQL repeated it | Fixed: a fix with no return after it, as §12 words it; time to resolve runs to the outcome that stands. T30's SQL rewritten on its own |
| 7 | T30 checked an API call the page never makes (no source, no period) | Fixed: T30 checks every view the page offers, through the page's own `metricsPath()`, and a Playwright test checks the cards against that query. Both seen failing under mutations |
| 8 | The desk's return sent typed text to the TMS `reason` (§8: no PII there) | Fixed: one of the bot's two fixed reasons; anything else is refused |
| 9 | Re-attempts had no `Dellivery NDR Rescue <short conversation id>` note (§8) | Fixed: the ledger adds it to every re-attempt, bot and desk |
| 10 | No "LLM degraded" in the console (§9.2 rule 7) | Fixed: in the top bar while no model is configured or the last call failed; checked at 360 px with axe |
| 11 | The Why panel and the report credited the wrong actor: a desk opt-out read as the customer's STOP, every landed write went to the desk once any desk write existed, row 22 said "only after a yes" | Fixed: the desk's opt-out records its proposal and source; the report credits each write by its proposal; row 22 has its own rule |
| 12 | The customer chat showed English error text and an English "Loading" label (UI §9) | Fixed: a failed send in the customer's language, a page that can't load in all four, no words while loading. Two new templates on the review list |

Every fix has a test that failed for the reviewer's reason first. Where a check was never seen failing that way (4's late confirmation, written after the fix; 6's time to resolve, behind the first failing line; 7, where the code was right and only the check was missing), a mutation showed it fails. Decisions: `docs/decisions.md`, "Gate 5 review fixes".

## Phase 6 (in progress)

### Brand config and the Brands screen (§13, G2), 23 Dec

| Check | Evidence |
|---|---|
| Captured at the start, the evaluator's key untouched | `test/integration/brands.test.ts`: the display name in the opener and the chat header; an edit changes new conversations only (an old one's reminder keeps the old name); an evaluator's own key gets the defaults |
| Allowed actions in policy code | Same file: no online payment (opener offers a day with cash; "pay online" is told it isn't available; a booking still goes through and no payment link is sent); no returns (to the desk, nothing written; the desk's return refused with `NOT_ALLOWED`, and the conversation view says so); no address changes; row 32's choices list only allowed numbers |
| Languages, delays, tone, desk contact | Same file: the nearest allowed language; the brand's own reminder and hand-off delays; the formal opener without contractions; the brand's desk contact in the abuse close, the default in a language it left empty |
| Console API | Same file: brands listed with who changed each last; the history newest first; demo access can look, not save; bad configs refused with the reason, a promise in the name or desk contact refused |
| Templates | `test/unit/templates.test.ts`: the default abuse close is Appendix A word for word; every formal piece fits 350 characters, asks at most one question and passes the guard, in all four languages; `docs/templates-review.md` regenerated (84 templates, 11 with a formal version) |
| Brands screen | `test/web/ui.test.tsx`: the previews render the real opener from the unsaved form, with the language each customer gets; the history reads as sentences; the desk's disallowed button is disabled with the reason. `test/e2e/console.e2e.ts`: change the tone, an action and a language; the preview follows; save; the API has it; the history dialog lists the three changes. Screenshots at 1440 × 900, 1366 × 768 and 390 px, axe clean, no sideways scroll at 1280 × 720 or on a phone |
| Mutations | Each of the rto, address and prepaid checks, the desk's `NOT_ALLOWED`, the language fallback, the brand's delays, the brand's voice, the choice filter and the desk button's `disabled` was broken on purpose once: a test failed each time |
| First load | The Brands screen loads on demand (20.3 KB gzipped); the first load stays one script, 143.0 KB gzipped |
| `npm run verify` | Exit 0: lint, both typechecks, 500 tests in 30 files, build, 10 Playwright tests |

Decisions: `docs/decisions.md`, "brand config (§13, G2)".

## Re-probe

Thursday 24 December IST: the re-attempt window then includes a Sunday, so the Sunday error code can be recorded (the mock guesses `BAD_DATE`).

## Next step

Phase 6: `npm run simulate`, the README and docs (walkthrough, discovery note final), the demo page's "What to try" card. Then Gate 6, and after it Live tracking, the tracking page and Home (UI §13). When Fly is ready: deploy, the Gate 0 checks, T31 and `smoke` on the public URL, the webhook registration.
