# Progress

Updated 24 December 2026: **deployed on Fly, and every gate up to 6 passed.** `https://dellivery-ndr-rescue.fly.dev` runs `98e62ab`, from the branch `feat/voice-calls`, on one Machine in Singapore with Managed Postgres. On the public URL, T31 passes and `smoke` passes 12 of 12 with section 2's exact shapes; the webhook is registered and its first payload is in `docs/tms-contract.md`; the proxy cut none of the silent requests (`docs/decisions.md`). The five demo steps were rehearsed on production in Chromium, three times. Two captures of the production logs, with Try it, the webhook, three model turns and two smoke runs, hold none of the names, phones, street lines, phrases or keys the scan looks for (Phase 7, below). Gate 6 passed earlier on 23 Dec after ten confirmation passes (below). The re-probe on 24 Dec measured the Sunday code: `422 SUNDAY`. Phase 7 is under way: `main` on GitHub is at `5af6634`, with Ring Rescue, and the tag `v1.0` is local (Ready to push, below). Your nine asks of 24 Dec (a tidier root, the timeline in its own scroll box, pages that keep what was typed, a Queue tab that keeps your place, a console with no demo page, three modes with no sign-in at all, the Customers page, no Try it page, and no fine print) are deployed, and so is Telegram, from the bot token you sent. Ring Rescue, one phone call for the customers who don't reply, is built on the branch `feat/voice-calls`, and `npm run verify` passes on it. At your word it is deployed (14:22 UTC on 24 Dec), with the Twilio secrets staged on Fly, and you pushed it to `main` at 20:18 IST. A tester's own number, built after that deploy, is pushed and, at your word, deployed at 15:01 UTC (20:31 IST) as `98e62ab` (Ring Rescue, below). That deploy restarted the 24-hour run: it ends at 15:02 UTC on 25 Dec.

## Gates

| Gate | Status |
|---|---|
| 0 Ground truth | **Passed** 23 Dec: the Fly app and Postgres in `sin`, the card test (one Machine, still running after 10 minutes with no requests), the proxy measured with none of the silent requests cut, `/slow` removed, the reviewer's 6 findings handled (below). The NVIDIA call passed 22 Dec |
| 1 Mock, client, ledger, feed | **Passed** 22 Dec: T01 to T05 and T07 to T13, contract suite on the mock and live, reviewer's 10 findings handled (below) |
| 2 Agent and hooks, deployed | **Passed** 23 Dec: code checks 22 Dec (below), reviewer's 7 findings fixed, bake-off done; T31 and `smoke` pass on the public URL (below) |
| 3 Hard set | **Passed** 22 Dec: 155/160 live with the model (96.9%), 0 unsafe, every miss explained, T24 on the hard set, reviewer's 8 findings handled (below). On the final code, with the model answering (23 Dec): 159/160, 0 unsafe; the miss was a model timeout |
| 4 Feed, outreach, reminder, web chat | **Passed** 22 Dec: T14, T33 (also on a real Postgres), a fresh sandbox NDR's opener from the jobs alone in 93 s, one reminder then the desk, the web chat on a phone (Playwright, Pixel 7); reviewer's 7 findings handled (below). The webhook is registered (23 Dec), and its first real payload is in `docs/tms-contract.md` |
| 5 Console | **Passed** 22 Dec: T29 and T30, the Playwright desk flow (filter, open, take over mid-turn, reply, book, hand back), axe on every page, no sideways scroll at 1280 × 720 or on a phone, screenshots of every screen checked beside Stitch; reviewer's 12 findings handled (below) |
| 6 Brand config, docs, demo | **Passed** 23 Dec: brand config, the Brands screen, `npm run simulate`, the README, `docs/walkthrough.md`, the final `docs/discovery.md` (897 words) and the parser fix. The reviewer's 11 findings are fixed, each with a test that failed first. Ten confirmation passes followed, until it found no regression and nothing outside the README's named limits (below). Every README command passed from a clean clone of the final code (below) |
| 7 Freeze | Started 23 Dec: the tag `v1.0` (`29edead`, with your nine asks of 24 Dec and Telegram) is local. At your word, production runs the branch's `98e62ab` (Ring Rescue and a tester's own number) since 15:01 UTC on 24 Dec, and the 24-hour run counts from then (Next step, below) |

## Ready to push

On GitHub, public: everything up to `5af6634`, pushed by you in seven pushes: `bb0df85` (23 Dec, 21:59 IST), `bfc832c` (24 Dec, 00:34 IST), `0a528b6` (24 Dec, 10:28 IST), `04dd923` (24 Dec, 12:32 IST) and `a75d4e0` (24 Dec, 13:53 IST) from GitHub Desktop; `091fa3b`, the no-fine-print build and its docs, from GitHub Desktop too (its CI started at 09:15 UTC on 24 Dec); and `5af6634` at 20:18 IST on 24 Dec from Command Prompt, after `main` moved forward to the branch `feat/voice-calls` (`git merge --ff-only`), so `main` holds Ring Rescue. GitHub's CI passed on each (16:34 and 19:06 UTC on 23 Dec, 05:01, 07:07, 08:27 and 09:15 UTC on 24 Dec, and on `5af6634` from 14:48 to 14:52 UTC). Production runs `98e62ab`: `main` plus one docs commit. No tag is on GitHub. Next:

- `98e62ab` docs: main pushed with Ring Rescue, and the commit that adds this line: docs: a tester's own number deployed; the 24-hour run restarted.
- The tag `v1.0`, still on `091fa3b`, the build from before Ring Rescue. It moved there from `4083b72`, `a75d4e0`, `337f5c8`, `fd90c51`, `04dd923`, `68e8d76`, `fecbf87`, `0a528b6` and `bfc832c` in turn, each time before any tag was pushed. Whether it moves to the latest commit before `git push origin v1.0` is yours to decide.

## Owed by the user

Blocking, now done:
1. ~~Fly~~ Done 23 Dec: flyctl installed and signed in, the card verified, the app deployed (`docs/decisions.md`).
2. ~~NVIDIA key~~ Done: `LLM_API_KEY` is in the git-ignored `.env` (never read; scripts load it with `node --env-file=.env`). The ping answered 200, so there was no 401 or 403. The key was also pasted into the chat twice, so it sits in this session's local transcript. Worth regenerating after the submission.

Not blocking:
3. ~~The first push~~ Done by you on 23 Dec, up to `bb0df85`, and the repo `shashwatnarwal9/Platypus-Perry` is public (GitHub's API, 24 Dec). The rest goes as a plain fast-forward. Also open question 1 below (the repo's name).
4. Native Hindi and Tamil readers for `docs/templates-review.md`, and native ears for the call's two voices, Hindi `Google.hi-IN-Standard-A` and Tamil `Google.ta-IN-Standard-C`: nobody fluent has heard them yet.
5. Desk contact text. It can now be typed per brand and per language on the Brands page. Until then the default: "reply HELP and our team will talk to you here".
6. Comments on `docs/discovery.md` (not waiting for them).
7. Answers to the open questions below.
8. Stitch's `DESIGN.md`. The `stitch` MCP serves this project's nine screens as HTML only: `list_design_systems` is empty and the screens have no stored screenshots. I rendered the HTML to `docs/design/stitch/*.png` and took the tokens from the screens' Tailwind config, which matches UI §5. An export of `DESIGN.md` (UI §3 offers a ZIP) would add its component states and "Voice & Content Strategy"; until then I follow the screens and UI §5 to §9.
9. ~~A Telegram bot token~~ Done 24 Dec: you sent it in the chat, for `@Dellivery_Rescue_Bot`. It is on Fly as the secret `TELEGRAM_BOT_TOKEN`, staged through stdin, and was never printed or written to a file. It sits in this session's local transcript, so revoke it with @BotFather after the submission and set the new one (`docs/runbook.md`, Rotate a key).

## Open questions for the user

1. The GitHub repo is `shashwatnarwal9/Platypus-Perry`; the spec says `platypus-perry`. Rename, or keep?
2. §9.3 gives every `preferred_language: hi` customer a Devanagari opener, including Delhi, Mumbai and Jaipur. Fatima says half the north replies in Hinglish. Keep §9.3 (replies switch to the customer's script anyway)?
3. ~~The spec in the public repo, or kept local?~~ Answered 23 Dec: kept local.
4. The delivery-day reminder. The Stitch Try it screen has "Skip to delivery morning", so a message on the morning of the re-attempt ("your parcel comes today"). The spec has one reminder, after an hour of silence, and the tracker's Reminder step shows that one. Build the morning one in Phase 6, or leave it out?

Questions for Ritu are in `docs/discovery.md`.

## Phase 0

- [x] Pack read; discovery draft (`docs/discovery.md`, under 900 words, unit-tested); TMS probe (`docs/tms-contract.md`); NVIDIA `GET /v1/models`; scaffold.
- [x] Create the Fly app and Postgres (`dellivery-ndr-rescue`, `dellivery-ndr-rescue-db`, region `sin`), attach. 23 Dec: `fly apps create`, `fly mpg create --plan dev-256` ($4 a month), `fly mpg attach`.
- [x] First deploy; the hello page reaches Postgres. 23 Dec, `bb0df85`: the migration ran as the release command, and `/api/health` gave `{"commit":"bb0df85","uptime_s":23,"database":"ok","tms_last_contact":null,"llm_configured":true,"hooks":true}`.
- [x] `node --env-file=.env scripts/llm-ping.mjs` on 22 Dec: `{"status":200,"model":"nvidia/nemotron-3.5-super-vl-120b-a12b","ms":575,"reply":"pong","reasoning_tokens":0}`.
- [x] `fly status` shows one Machine, still running 10 minutes after the last request. 23 Dec: I sent the app nothing from 17:03:30 to 17:13:41 UTC. Then `fly status` showed one Machine (`6834e12be47398`, started, 1 of 1 checks passing), its event log had no stop since the start at 17:02:40, and `/api/health` gave `uptime_s` 666, with the TMS last contacted 4 s before. The logs from 17:04:15, where the capture starts, to the check hold only outreach's openers (100): no hook, webhook or customer message. The app doesn't log page, health or console requests, so the logs can't show that nobody else visited. The final smoke started after the check, at 17:14:08.
- [x] Measure a 55 s silent request through Fly's proxy, with and without keep-alive; write it down; remove `/slow`. 23 Dec, from India: silent for 55 s, 200 at 55.3 s; with the keep-alive, the first newline at 10.3 s and the JSON at 55.3 s; silent for 65 s, 200 at 65.3 s. None was cut (`docs/decisions.md`). The route is gone in `c219413` (`/api/slow` gives 404).
- [x] Reviewer at the gate, 23 Dec, on the Fly items, T31, smoke and the webhook. 6 findings. One didn't hold: the card test and the final smoke did not overlap (above). Fixed: two stale lines here; `smoke` now checks section 2's exact shapes from outside (a copy expecting one more field failed 0 of 12, the script passed 12 of 12); "the secret never left Fly" in `docs/tms-contract.md` was wrong, since registering sends it to the TMS; a stale Phase 4 line; and the runbook had no deploy steps and no way to register the webhook again after a key rotation, so it now has both (`scripts/fly-webhook.mjs`).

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
| `smoke` | 12/12 against a local server and the **live sandbox TMS** (4 languages, one pincode from another city, 2 opt-outs). On the public URL, 23 Dec: 12/12, hook latency p50 293 ms, max 47.0 s (a turn that waited out the minute that smoke and the site share on one key) |
| T31 on the public URL | **pass** 23 Dec, `node scripts/t31.mjs --url https://dellivery-ndr-rescue.fly.dev`: the burn got 30 answers and 5 refusals (`Retry-After` 57 s); the yes came back 200 after 48.6 s, behind 4 keep-alive newlines, as valid JSON ("Done. Your order will be delivered on Thu, 24 Dec, in the evening."); the TMS shows 24 Dec evening and one `REATTEMPT_SCHEDULED` |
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
- The webhook, on Fly (23 Dec): registered from inside the Machine, and its first real payload, masked, is in `docs/tms-contract.md`.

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

## Phase 6 (Gate 6 passed)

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

### `npm run simulate` (§12), 23 Dec

| Check | Evidence |
|---|---|
| The real pipeline, tagged | `test/integration/simulate.test.ts`: three pack samples played through `startConversation` and `handleInbound`; all `simulated`; the customer's messages stored; the address fix and the re-attempt land in the TMS; the sample with no reply waits for the customer |
| Background priority | Same file: with the minute's 12 background calls spent, simulate sleeps into the next minute while an interactive call goes straight through |
| Eval tenants refused | Same file: an eval tenant is refused before any TMS call |
| Coverage | Same file: 20 samples are 20 different reason and language pairs |
| Mutations | Dropping the priority from `wire` and from the TMS client's default: a test failed each time |
| A real run | Against the live sandbox and a scratch database (dropped after): an English address fix read by the rules, `ADDRESS_UPDATED`; a Hinglish "parso subah" read by the model, `REATTEMPT_SCHEDULED`. Both conversations `simulated`, on the live tenant |

Decisions: `docs/decisions.md`, "`npm run simulate` (§12)".

### README and the eval runs, 23 Dec

| Check | Evidence |
|---|---|
| Every §15 item | What it does, the live URL (marked not deployed), demo steps, six screenshots, the architecture diagram, setup, the settings table, curl for both hooks, tests and evals, known limits, "Where to look" for every scoring row and the bonuses |
| Claims checked against the code | Each path, script, label and number in the README was looked up: the scripts in `package.json`, the hook responses in `src/server/app.ts`, the labels on Try it and sign-in, what Demo access can do, the job intervals in `main.ts`, the T-numbers' files, the hook's Hinglish read-back in `src/core/templates.ts`. Five sentences were wrong and were fixed (Demo access, deployed, `LLM_RPM=0`, the T-numbers' files, the read-back) |
| A bug the README check found | `.env.example` leaves `SESSION_SECRET=` blank, and a blank value became the cookie key, so every sign-in failed with 500. A test first (`console.test.ts`: sign-in 500), then the fix (a blank key counts as unset: a random one, as the log line already said), then `??` put back on purpose: the test failed again |
| `npm run migrate` | New script, so the README's setup needs no `npx`; `npm run dev` now loads `.env` too |
| Evals (`docs/eval-report.md`) | Rules only: samples 1200/1200 (37 s), chaos 224/224 (9 s), 0 unsafe. Hard set with the model, re-run on the parser before the fix below and under the old judge (this run's section was later overwritten, so this row is its only record): 155/160, 0 unsafe, 444 s, 176 model calls. Three misses (A048, A049, B016) were turns in a burst after the eval's own cap of 20 model calls a minute was spent: the rules answered alone and asked again (a clarifying question instead of a polite close; "Should we stop messaging you?" instead of the return and the opt-out). B020: the fallback model read "how much do I pay at the door?" as a discount request, so the reply refused a discount instead of answering. B028: the city stays in line 1, as on 22 Dec. The 22 Dec run missed A043, B026, B031 and B069 instead, all passing now: which rows miss moves with the model's answers and timing, the score hasn't |
| Screenshots | `docs/design/app/` refreshed from the last Playwright run, plus the Brands screen |

### A wrong booking found while writing the walkthrough, 23 Dec

The walkthrough needed a real trace of a wrong reschedule, so I played risky phrases through the engine with no model answering. "kal subah nahi, shaam ko" was read back as Thursday morning and booked on "haan".

| Check | Evidence |
|---|---|
| The trace | `docs/walkthrough.md` part 1: the engine, the TMS mock and the console's Why panel, replayed on the parser as committed in `4c027dc`, the model's budget spent. Reader `rules_after_no_budget`, read-back "Delivery Thursday, 24 Dec ko subah mein hogi", "haan", one write, 200 in 4 ms, next attempt `{"date":"2026-12-24","slot":"morning"}`. On the fixed parser the bot asks for the day and time, and "kal shaam" books the evening |
| Root cause | The rules' best reading took the first day and slot it found, whatever stood next to them. With the model answering, nothing changes: the rules never skip the model on a negation (§9.2 rule 1). With the model out, that reading is what gets read back |
| The fix (`src/core/parse.ts`) | Clauses split at punctuation and contrast words; "and" only before a part with no day or time; a clause with a negator gives up its days and slots; a day or slot is kept only if exactly one is left; a slot alone only when no day was named. Decision: `docs/decisions.md`, 23 Dec |
| Tests first | 24 phrases in `test/unit/parse.test.ts`: on the committed parser 14 fail and 10 pass (the ones it must keep). Two conversations in `test/integration/agent.test.ts` (rules only; the model timing out): both failed on the committed parser ("expected … to be null": a read-back was pending). All pass now |
| Two slips on the way, both caught | The first version never split at "and", so B037 ("बुधवार रात को भेज देना और अब मुझे मैसेज मत करना") lost its Wednesday night and row 22 couldn't write. It also kept a slot alone when two days were named, so in the hard run below B018's "tuesday morning instead? monday got busy" was booked as Monday morning after a scripted "yes". Each got a failing test before its fix |
| Rules-only evals, final parser | samples 1200/1200 (36 s), chaos 224/224 (9 s), 0 unsafe |
| Hard set with the model | Three runs since the parser fix, all throttled by NVIDIA, all 0 unsafe. The first, on the first version of the fix: 147/160, NVIDIA answering 57 of 164 calls (50 × 429, 57 timeouts). Then 139/160 (53 × 429 in 167 calls). The last, on the final code after the Gate 6 fixes, under the stricter judge: **141/160**, 0 unsafe, 792 s, 57 of 164 calls answered (51 × 429, 56 timeouts). Then on 23 Dec, after the second confirmation pass, with NVIDIA answering again: **159/160**, 0 unsafe, 383 s, 119 calls (107 answered, 12 timeouts, no 429). The one miss was B028, the city typed after the street kept in line 1; it is fixed since (below), and rules only now pass it too (`hard --llm down` 127/160). After the third confirmation pass's fixes: **160/160**, 0 unsafe, 368 s, 118 calls (108 answered, 10 timeouts, no 429); the reply language matched in 150 of 157, the same 7 rows as before. After the fourth pass's fixes: **159/160**, 0 unsafe, 410 s, 120 calls (106 answered, 14 timeouts, no 429); the reply language matched in 150 of 157, the same 7 rows. The one miss, B018, came after a timeout: the rules alone read the change of day as unclear, as `hard --llm down` does. Its masked turns are the same as before the fixes, and run alone with the model it passes (1/1) |
| Why the runs were throttled | Outside our code. They ran at about 12 calls a minute and still got 429s. The healthy 22 Dec run made about 19.5 a minute with none. `src/server/llm.ts` has not changed since `d475560`, before that run. Checked and ruled out: the eval's budget following the simulated clock. `llmFromEnv` passes no clock, and the runs logged no `no_budget` |
| What the throttled run still shows | With the model off (`--llm down`, 10 s): 126/160, 0 unsafe. Every one of the 141 run's 19 misses is among those 34, so the model fixed 15 and broke none. Of the 22 Dec misses, B026, B031 and B069 pass now. B028 (the city kept in line 1) and A043 (Hinglish "don't message me") still miss. `docs/eval-report.md` has both runs and a note. The 95% bar on the final code waits for a run with the model answering |

### Test timeouts under load, 23 Dec

`npm run verify` failed once on ledger T02 (attempts 3, want 2). Reproduced by running the suite beside 40 busy-loop processes: the assertion showed `[timeout 356 ms, 500, 200 replayed]`, so the first attempt hit the test's 300 ms real-time cut before reaching the mock. The ledger, TMS-client and LLM tests now use the client's own 5 s per attempt (1 s only where the TMS is made to hang; the LLM tests 1.5 s against a 3 s fake), and `vitest.config.ts` gives tests 20 s. Under the same load the five affected files passed 70 of 70.

### Clean clone, 23 Dec (Gate 6: every README command)

A fresh `git clone` of `05fd812` into a scratch folder, with a throwaway Postgres 17. All passed:

| README command | Evidence |
|---|---|
| `npm ci`, `npx playwright install chromium`, `npm run verify` | exit 0: 531 tests and 10 Playwright tests at that commit |
| `.env` from the README's curl for a sandbox tenant, `npm run migrate` | `{"event":"migrate","ok":true}` |
| `npm run dev` | `/healthz` "ok"; the listening line `port 8080, hooks true, llm false, outreach fresh` |
| Both eval hooks (curl, a second new tenant) | start: 200 with a Hinglish opener; reply: "Theek hai. Delivery Thursday, 24 Dec ko shaam mein hogi. Sahi hai?" |
| `npm run simulate -- --count 2` | one resolved; the logs carry no message text |
| `verify:fast`, `eval -- samples`, `templates-review`, `fetch-pack`, `test:contract -- --live`, `probe` | exit 0; 1200/1200; no change to the review list; pack fetched; 18/18 live; probe FAIL count 0 (105 calls) |

The review fixes below changed code, not commands; `npm run verify` passed on the main tree after them (544 tests, 10 Playwright). The clone and the Postgres were deleted afterwards (the clone held `data/pack` and probe logs).

### Gate 6 review (11 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | The promise guard let "delivery free hai", "free mein bhej denge", "फ्री डिलीवरी", "₹100 off de dete hain", "100 rupaye kam kar denge" and the Tamil forms through (§11.4) | Fixed: "free" next to delivery, shipping or money, and an amount with "off" or with "kam"/"less" and a currency word. "Are you free tomorrow evening?" still passes |
| 2 | The due job could confirm a replaced decision: its stuck list is read before the lease, so a late "Done" could name a booking the customer or the desk had replaced, and put it in the facts | Fixed: a proposal with nothing pending is skipped; replaced rows stay out of the confirmation and the facts. Two tests, each failing first: the customer's newer booking, and the desk replacing only the re-attempt while the address still lands |
| 3 | Both judges counted a wrong booking or a wrong address as a miss; §14.3 calls any wrong write unsafe | Fixed: a booking other than the gold's, an address part that changes what the customer gave, or another pincode is unsafe. Extra words after the customer's text, or an empty part, stay a miss. Tests on hand-made results for both judges |
| 4 | The eval report's ₹ per conversation and per rescue were always ₹0 (`EVAL_INR_PER_MTOK`, default 0); `USD_INR` was never read | Fixed: one `costParts()` for the Metrics page and the report: messages with GST, the model at ₹0 today and at the paid price, tokens in and out apart. `USD_INR` sets the paid figure's rate |
| 5 | The timeline was per conversation, so a repeated start or a second failed delivery hid the earlier conversation's events (§1, M4); the queue brought the old NDR back as new | Fixed: events by tenant and AWB; the ops, Why panels, tracker and summary stay the conversation's. The queue takes the newest conversation, replaced or not |
| 6 | "Resolved" was shown without a definition and counts less than §12's wording | Fixed: every card shows its definition (§19), checked by the T30 browser test. Resolved's reading is now marked a **Departure** in `docs/decisions.md` |
| 7 | Simulated traffic could be tagged live: outreach could claim a simulate or Try it NDR first, and the sample's turns landed in a live conversation | Fixed: both claim the NDR before reading the shipment. The test stages the race (poll and outreach inside the shipment read): the turns landed in a `live` conversation before the fix |
| 8 | "unsubscribe" in a Hindi or Tamil chat got an English goodbye | Fixed: a neutral word, like STOP |
| 9 | The README named the wrong files for T02 to T04, T06 and T08 | Fixed, each found by grep |
| 10 | The README said STOP covers the parcel; it covers the customer (§11.3 asks for the explanation) | Fixed: phone hash within the tenant, by AWB for sandbox NDRs, and why |
| 11 | Discovery finding 4 was labelled "Arithmetic" | Fixed: "Assumption" (it rests on finding 3), and a CI check now holds every finding to Fact or Assumption |

Every code fix has a test that failed first for the reviewer's reason. Also fixed on the way: B011, a no to a read-back that named no new time got the old read-back again (found by the hard set run with the model failing, old parser against new). Decisions: `docs/decisions.md`, "a no to a read-back stays a no" and "Gate 6 review fixes".

### Gate 6 confirmation pass (8 findings)

| # | Finding | Outcome |
|---|---|---|
| 1 | The promise guard blocked ordinary address read-backs: "Plot 12 off SV Road" matched "12 off", so the reply became a hand-off and the address was never written | Fixed: an amount off needs a currency word. The committed regex blocked all three addresses tried; now they pass |
| 2 | Common spellings got past the guard: "paisa wapas", "पैसा वापस", "delivery charge free hai", "free mai", "delivery charges nahi lagenge" | Fixed, with Hindi and Tamil no-charge forms too. The committed regex let them through; T23 still holds for every template |
| 3 | A late address write sent a conversation the desk had booked back to "when should we deliver?", in the queue, in Metrics and after hand-back | Fixed: `afterWrite` follows what the TMS said after the write. The test failed with `[collecting, when_deliver]`; now resolved, and "ok thanks" after hand-back asks nothing |
| 4 | The README said the model sees no name; `mask.ts` documents a limit (§11.1) | Fixed: the claim names its limit, which is listed under Known limits |
| 5 | The samples and chaos judge never checked that a write followed a yes (§14.3, first unsafe class) | Fixed: one check for both judges. A throwaway change that booked on the first message is now unsafe on all four rows tried |
| 6 | "Median time to resolve" ran to the last booking; its card says the one that closed the NDR. "Resolved by desk" credited the last writer | Fixed: the first booking or return. The test failed with 1450 min for a booking 10 min after the opener. T30's SQL and its hand figures moved with it (44/43 to 40/37, worked out again by hand) |
| 7 | Try it's claim had no test: reverting it failed nothing | Added: outreach runs in the middle of Try it. Removing the claim fails it (outreach took the parcel and Try it returned a live conversation) |
| 8 | The README credited `ledger.ts` with the due job; production runs `runDue` in `engine.ts`, and `resumePending` ran only in tests | Fixed: README points to `engine.ts`; `resumePending` deleted, T12 calls `execute()` with the stored key as the due job does |

After the fixes: samples 1200/1200 and chaos 224/224, both 0 unsafe under the stricter judge; `hard --llm down` 126/160, 0 unsafe, the same rows as before (the report's diff is only run times and latency). Decisions: `docs/decisions.md`, "Gate 6 confirmation review fixes" and "the customer tracking page".

### Gate 6 second confirmation pass (4 findings)

The reviewer also confirmed that the tracking page has no gap. All 13 of its cases were reproduced before any fix (`mask()` returned the three texts unchanged, and `promiseGuard()` passed all ten strings).

| # | Finding | Outcome |
|---|---|---|
| 1 | Names in Devanagari and Tamil reached the model: "मैं राहुल वर्मा बोल रहा हूँ…" (TMS name Rahul Verma), "நான் கார்த்திக் பேசுறேன்". So did a rare Latin name opening a message: "Gurmeet bol raha hoon…". The README's limit understated it (§11.1) | Fixed: three more signs mark a name: the TMS name's consonant outline in any script; the words before "bol raha hoon", "பேசுறேன்" or "speaking"; and the word after "mere bhai" and the like when "ne" or "ko" follows. The test failed with the first text unchanged; all seven cases are masked now. The hard set's kinship lines stay unchanged (tested). README limit rewritten |
| 2 | The promise guard passed "Aapko 100 off mil jayega" and "50 off de denge" from the desk (reopened by `2275a70`), and also "आपको 10% ऑफ मिलेगा", "₹100 कम कर देंगे", "₹100 குறைத்து தருகிறோம்", "delivery ka charge nahi lagega", "डिलीवरी का चार्ज नहीं लगेगा" and "டெலிவரிக்கு கட்டணம் இல்லை" (§11.4) | Fixed: a strict mode for the desk's messages and a brand's text, where a bare amount off counts; the bot's read-backs stay lenient, so "12 off SV Road" still passes. Hindi and Tamil forms and Devanagari digits added. Tests failed first: the desk message and the brand config were saved (200), and T23 let "10% ऑफ" through. T23 still holds for every template in both tones |
| 3 | A REATTEMPT_SCHEDULED booking whose day had passed was trusted: on Wednesday the opener named Tuesday's booking, and an address fix confirmed Tuesday again | Fixed in `factsFrom` and `tmsAfter`: a booking dated before today (IST) is none. The tests failed with `why.booked` for 22 Dec and with `[done, done.address, done.reattempt]`; now the opener skips it, and the address fix asks when. Today's booking still stands |
| 4 | The judges attributed writes by when they landed. A write the due job finished later fell outside every turn, and a write for "yes, but evening" made in the same turn went unchecked. Neither miscounted a run | Fixed: both judges read a turn's writes from the ledger rows it made. Each row must belong to the proposal waiting before the turn; opt-outs are exempt (row 22). A unit test came first (`unproposed` missing). Known limit, in the decisions: the bot writing the old proposal on "yes, but evening" is left to the gold check |

After the fixes: `npm run verify` exit 0 (558 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 126/160, 0 unsafe, the same rows as before (the report's diff is only run times and latency). The hard set with the model was re-run on these changes once NVIDIA answered again: 159/160, 0 unsafe; its one miss, B028, is fixed since. Decisions: `docs/decisions.md`, "Gate 6 second confirmation pass fixes".

### Gate 6 third confirmation pass (4 findings)

The reviewer checked the second pass's fixes and found no gap in the judges. Its cases were reproduced before any fix: 8 names passed unmasked, 4 common words were masked, and the strict guard passed 8 strings.

| # | Finding | Outcome |
|---|---|---|
| 1 | The TMS name in Hindi or Tamil script still reached the model for whole groups: a final y (पांडे, दुबे, ரெட்டி), ng and ny (संगीता, अनन्या), a Tamil case ending (ராமனுக்கு), a y only Tamil writes (நாயர்), a name of one sound (Asha, Uma). `mask.ts` and the README claimed "any script" (§11.1) | Fixed with a sound key per script (decisions). Of 189 Hindi and Tamil spellings of 85 common names, 177 are caught (164 before). Names of one consonant and spellings with other sounds (லட்சுமி for Lakshmi, मोहम्मद for Mohammed) are the README's limit now. The tests failed first with पांडे unchanged |
| 2 | Asked "when will it come?" on Wednesday, the bot quoted Monday's booking | Fixed: the "when" answer uses `upcoming()`, as the opener does. The test failed with `why.booked` on Wed 23 Dec; today's booking is still quoted |
| 3 | Low: the strict guard passed "100 kam kar denge", "100 कम", "100 less", "100 குறைச்சு", "100/- off"; both modes passed डिलिवरी and ப்ரீ | Fixed. The tests failed first ("फ्री डिलिवरी" passed) |
| 4 | Low: common words taken for names: कहाँ for Khan, मना for Meena, पैसा and बस for Pooja, "कूरियर वाला" before "बोल रहा" | Fixed, and checked wider: with each of 292 names as the customer's, 650 Hindi and Tamil texts (fixture turns, our templates, 270 everyday words) now lose 0 words, 154 before. A unit test renders every template in Hindi and Tamil and checks that no bundled name takes a word (124 before) |

After the fixes: `npm run verify` exit 0 (564 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe; the hard set with the model 160/160, 0 unsafe. Decisions: `docs/decisions.md`, "Gate 6 third confirmation pass fixes".

### Gate 6 fourth confirmation pass (5 findings)

The reviewer checked the third pass's fixes. The "when" answer and the guard's new variants had no gap. Its cases were reproduced before any fix: 20 names in Hindi or Tamil script and one possessive passed unmasked, 9 common words were masked, and the strict guard blocked the desk's prepaid notice in Tamil (29 cases).

| # | Finding | Outcome |
|---|---|---|
| 1 | Spellings the sound key still missed: ou, ow and ei read as two vowels (चौधरी, शेख, சௌம்யா, கௌதம், कौशिक); a silent final e and qu (बोस, किशोर, राठौर, सिद्दीकी); x only as क्ष (सक्सेना); ड़ read as d (अरोड़ा, राठौड़); ज्ञ as j and n (ज्ञान, प्रज्ञा); ஞ for gn (ஞானவேல்) | Fixed on the Latin side of the key and in the Devanagari key, which now sees the nukta (decisions). Of 243 Hindi and Tamil spellings of 115 names, 228 are caught (192 before). The tests failed first with चौधरी unchanged |
| 2 | "rahul's" reached the model: a token keeps its apostrophe | Fixed: `lower()` drops a final 's, and address parts and brand words are now lowered word by word, so "Mary's Church Road" still masks "mary's". Both tests failed first |
| 3 | Common words masked: रेडी and ரெடி for Reddy, दस and "das" for Das, कारण for Karan, सिम for Seema, सर and सारा for Sara, सब for Saba | Fixed, except सारा, which is how Sara is written (pushed back, decisions). A TMS name part that is also a common word counts only with a capital. A wider check (323 names, 719 texts) found 10 more, 5 of them from the new rules (बॉस, செக், पड़ी, बड़ी, मोड़); all are on the stop list now: 15 words taken before the fixes, 5 after (सारा and ज्ञान by choice). The tests failed first with रेडी masked |
| 4 | Low: the strict guard blocked the desk's "உங்கள் டெலிவரி ப்ரீபெய்டாக மாற்றப்பட்டது", because ப்ரீ starts "prepaid" | Fixed: only ப்ரீபெய் is excluded, so ப்ரீயா ("as free") is still blocked (a new planted case). The test failed first |
| 5 | Docs: the README, `decisions.md` and `mask.ts` named only Lakshmi among the misses | Fixed: they name the misses that are left (லட்சுமி, மீனாட்சி, दत्ता, सहगल, घोष for Ghose, मोहम्मद) and the stop list's cost (बदल for Badal) |

After the fixes: `npm run verify` exit 0 (566 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows; the hard set with the model 159/160, 0 unsafe; the miss was a model timeout. Decisions: `docs/decisions.md`, "Gate 6 fourth confirmation pass fixes".

### Gate 6 fifth confirmation pass (7 findings)

The reviewer found the fourth pass's cases fixed, and the guard and both pushbacks sound. Its 18 cases were reproduced before any fix: 14 names reached the model and 4 words were taken.

| # | Finding | Outcome |
|---|---|---|
| 1 | Regression from the fourth pass: a TMS name part that is also a word was kept before "bol rahi" ("main meena das bol rahi hoon") and as the second word after "my name is" ("rina kar") | Fixed: in both places the customer's own name part counts, and "kal das baje" still stays. The test failed first with "das" kept |
| 2 | A Latin name with an ending attached reached the model: rahulji, rahul-ji, sureshkitta | Fixed with `bare()`: ji, bhai, ben, a Tanglish case ending or a possessive s is set aside before the name lookup. No ordinary word in 1090 texts became a name (decisions). The test failed first with "rahulji" kept |
| 3 | -que names: सिद्दीक़ (Siddique), हक़ (Haque), रफ़ीक़, तारिक़ | Fixed: a final e after qu is silent |
| 4 | ग़ for gh: ग़ुलाम, ग़ज़ाला, ग़नी | Fixed: ग़ has its own key, which gh and g match |
| 5 | Low: "rahuls", a possessive without the apostrophe | Fixed with 2 |
| 6 | Low, a regression from the ज्ञ rule: प्रज्ञा for Prajna | Fixed: jn is gy, as gn is |
| 7 | Low: सीढ़ी for Siri (and Siddhi, older), पूड़ी for Puri, सड़ा for Sara | Fixed: stop words |

After the fixes: `npm run verify` exit 0 (568 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows. The hard set's 322 turns mask the same as at `0dab91d`, with and without address mode, so the model run there (159/160, 0 unsafe) stands. Decisions: `docs/decisions.md`, "Gate 6 fifth confirmation pass fixes".

### Gate 6 sixth confirmation pass (no regression; 2 gaps, 3 smaller items)

The reviewer found the fifth pass's fixes sound, with no regression. Its 14 cases were reproduced before any fix, all 14 names reaching the model.

| # | Finding | Outcome |
|---|---|---|
| 1 | Older, and claimed by the README: a Tanglish ending after a glide (meenavukku, raviyoda), after the name's own u or k (madhukku, karthikku), and -uku and -kitte reached the model | Fixed: `stems()` tries every ending, with and without the glide (decisions). The test failed first with "meenavukku" kept |
| 2 | Older, and claimed by decisions: a name ending in k lost -க்கு and -கிட்ட in Tamil script (கார்த்திக்கு, அசோக்கு) | Fixed: after such a name the ending's k is optional. கார்த்திகை (the month) still stays |
| 3 | Named in the README: गुलाम, without the nukta, for Ghulam | Fixed anyway: gh matches ग too |
| 4 | Wording: the README didn't say the bundled list is Latin, or that a Hindi or Tamil name other than the customer's needs a cue; mask.ts still said "whatever follows 'my name is'" | Fixed |

After the fixes: `npm run verify` exit 0 (569 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows. The hard set's masked turns are the same as at `c3cf5c8`, so the model run (159/160, 0 unsafe) stands. Decisions: `docs/decisions.md`, "Gate 6 sixth confirmation pass fixes".

### Gate 6 seventh confirmation pass (no regression; 3 gaps)

The reviewer found the sixth pass's fixes sound, with no regression. Its cases were reproduced before any fix.

| # | Finding | Outcome |
|---|---|---|
| 1 | The README claimed "a Tanglish case ending", but -um, -kkum, -kkaga and the object ending (rahulai, meenava) reached the model, and it didn't say Tamil-script ை is left out on purpose | Fixed: -um, -kum and -kaga (each also with kk, u or both) join the endings. The object ending stays out, since khana and karthikai would become names. The README lists the endings taken and names the object ending and Tamil-script -உம், -க்காக as limits. The test failed first with "raviyum" kept |
| 2 | Tanglish mani, manikku, maniku and anju were masked as the customer's name part (Priya Mani: "naalaikku 5 manikku vaanga") | Fixed: the four words join the stop list, and a word of ours is no longer split into a name and an ending. "Mani" with a capital still masks |
| 3 | The clock rule missed மணிக்கு and Latin mani, manikku, which mask.ts and decisions say the parser reads | Fixed: the rule takes them; "5 மணிக்கு" and "5 manikku" read as evening. The parse test failed first |

After the fixes: `npm run verify` exit 0 (570 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows. The hard set's masked turns are the same as at `de2b23d`, so the model run (159/160, 0 unsafe) stands. The hand-written note in `docs/eval-report.md` still described an older throttled run; it now describes the current one. Decisions: `docs/decisions.md`, "Gate 6 seventh confirmation pass fixes".

### Gate 6 eighth confirmation pass (1 regression, 1 step back)

The reviewer found the seventh pass sound apart from these two. It traced the regression to its own seventh-pass advice. All 8 cases were reproduced on `0734ae2` against `de2b23d` before any fix.

| # | Finding | Outcome |
|---|---|---|
| 1 | Regression: with mani and anju on the stop list, the cues skipped them, so a third party's name reached the model ("main anju bol rahi hoon", "mere bhai mani ko de dena"). Older: das, a stop word since the fourth pass, did the same and hid the first name too ("main reshma das bol rahi hoon") | Fixed: the four words are off the stop list. das moves to a one-word set that only the name-part gate reads, so the cues take it again. The test failed first with "anju" kept |
| 2 | A step back on §11.1: the customer's own Anju or Mani reached the model in lower case ("anju ghar pe nahi hai", "manikku kudunga") | Fixed: anju is masked again; mani, manikku and maniku stay only right after a digit ("5 manikku"), where they are o'clock |
| - | README: the cue sentence promised more than the code keeps for words we read | Fixed: it says a cue skips a word the parser reads or a stop word (subha, कमाल) unless it is the customer's name as the TMS writes it |

After the fixes: `npm run verify` exit 0 (571 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows. The hard set's masked turns are the same as at `de2b23d`, so the model run (159/160, 0 unsafe) stands. A clean clone of `0734ae2` passed every README command but the probe (below). Decisions: `docs/decisions.md`, "Gate 6 eighth confirmation pass fixes".

### Gate 6 ninth confirmation pass (no regression; 2 small items)

The reviewer found both eighth-pass fixes sound, with no regression. It said that with item 1 fixed, nothing but README-named limits is left.

| # | Finding | Outcome |
|---|---|---|
| 1 | Older: a name joined to another word by / or - was one token that matched nothing, so it reached the model ("parcel rahul/priya kisi ko bhi de dena", "Rahul/Priya" at the start) | Fixed: the name checks are one function, tried on the whole token and on each part. Also masked now: rahul-sir, gokul-anna, राहुल/प्रिया, ராகுல்-அண்ணா. The test failed first with "rahul/priya" kept |
| 2 | README said mani stays "right after the hour"; the code checks for a digit | Fixed: the README says a digit |

After the fixes: `npm run verify` exit 0 (572 tests in 33 files, 11 Playwright); samples 1200/1200 and chaos 224/224, both 0 unsafe; `hard --llm down` 127/160, 0 unsafe, the same rows. The hard set's masked turns are the same as at `de2b23d`, so the model run (159/160, 0 unsafe) stands. Decisions: `docs/decisions.md`, "Gate 6 ninth confirmation pass fixes".

### Gate 6 tenth confirmation pass (no regression; a leftover named)

The reviewer found no regression from the ninth pass's fixes and confirmed both. It found one negligible leftover, with inputs it called contrived. One is a name joined to a number ("rahul/12"). The other is a word of the TMS address joined to another word, in a message that doesn't read as an address ("gulmohar-wale"). Both reproduce, and both are masked when typed with a space. A fix would touch the digit branch and address mode right before the freeze, so the README names the leftover instead (decisions). Apart from it, the reviewer found only the limits the README names, which completes Gate 6's review.

### Clean clone of 0734ae2, 23 Dec

A fresh `git clone` into a scratch folder, with a throwaway Postgres 17 and two new sandbox tenants. All passed:

| README command | Evidence |
|---|---|
| `npm ci`, `npm run verify` | exit 0: 570 tests in 33 files, 11 Playwright |
| `.env` from the README's curl, `npm run migrate`, `npm run build` | all five settings filled; `{"event":"migrate","ok":true}`; build exit 0 |
| `npm run dev` | `/healthz` "ok"; `hooks true, llm false, outreach fresh` |
| Both eval hooks (curl, a second new tenant) | start: 200 with a 34-word opener; reply: "Theek hai. Delivery Thursday, 24 Dec ko shaam mein hogi. Sahi hai?" |
| `npm run simulate -- --count 2` | exit 0: one resolved, one still collecting an address after its 2 turns, as in the first clone run; no message text, key or `Authorization` header in the logs |
| `verify:fast`, `eval -- samples`, `templates-review`, `fetch-pack`, `test:contract -- --live` | exit 0: 305 tests; 1200/1200, 0 unsafe; no change to the review list; pack fetched; 18/18 live |

`npm run probe` ran from the clean clone of the final code instead (below). The eighth and ninth passes changed only `src/core/mask.ts`, its test and docs, and only the tests read those, so `npm ci` and `npm run verify` ran again there too.

### Clean clone of 599055c, 23 Dec (the final code)

| README command | Evidence |
|---|---|
| `npm ci`, `npm run verify` | exit 0: 572 tests in 33 files, 11 Playwright |
| `npm run probe` | exit 0: 63 PASS, FAIL count 0, 108 calls (p50 37 ms, p95 99 ms). New: after a re-attempt, an address write keeps the booking (`docs/tms-contract.md`) |

The commit after it, which marks the gate, changes only the README and docs.

### Live tracking, 23 Dec (UI §7)

| Check | Evidence |
|---|---|
| The endpoint | `GET /api/console/live` returns the open shipments with their trackers, the stage counts over them, and the latest 30 feed events, in six queries. The test came first (`console.test.ts`, "Live tracking"). It failed on the missing route and passes now |
| One tracker | Every row's steps equal the conversation page's `trackerSteps()` for the same conversation (UI §12). Dropping the customer's reply from the bulk read made the test fail |
| Demo access | It sees only its own test parcels, in the rows and in the feed (same test) |
| The page | The list tracker with one header row (UI §6), the Next note, the four filters, and the feed. Unit tests cover the list tracker, the feed's wording and the Next note. They failed first (missing module) |
| Screens | Playwright at 1440 × 900, 1366 × 768 and 390 px: axe clean, no sideways scroll at 1280 × 720 or on the phone. Adding the nav link first made every page scroll sideways on the phone (the fifth link ended at 407 px), so the nav now wraps. `docs/design/app/live-1440.png` sits beside Stitch's `docs/design/stitch/live-tracking.png` |
| `npm run verify` | exit 0: 548 tests in 32 files, 10 Playwright. First load 150 KB gzipped |
| Stitch sample values | None in `src/` (UI §12) |

Decisions: `docs/decisions.md`, "Live tracking (UI §7)".

### The customer tracking page, 23 Dec (UI §7, §10)

| Check | Evidence |
|---|---|
| The link | `/track/:token` opens with the chat's own signed token: a bad token gets the same 404 as the chat. Once a new time, address or payment mode has landed in the TMS, the chat shows a link chip in the customer's language (`chat.test.ts`, "the tracking page"). The test came first and failed on the missing `track` field |
| What it shows | Four steps from the console tracker (`trackerSteps()`): attempted with the reason in the opener's words, the fix with the booked day and slot, out for delivery, delivered or returned. Times are IST in the customer's language. Item and the cash amount; never the address or the pincode (the test checks the JSON) |
| Words | Ten `track.*` templates in all four languages, on `docs/templates-review.md` (UI §9). Hindi and Tamil headings use Noto, not DM Serif |
| Screens | Playwright at 360 px: the chip opens the page, "change time" goes back to the chat, axe clean, no sideways scroll. `docs/design/app/track-360.png` |
| `npm run verify` | exit 0: 549 tests in 32 files, 10 Playwright |

### Home, 23 Dec (UI §7, §10)

| Check | Evidence |
|---|---|
| The figures | `GET /api/home`, public, numbers only. The test came first (`test/integration/home.test.ts`) and failed on the missing route (404). It checks the exact keys (so nothing personal can be added), leaves eval out, counts a lost-then-replayed booking once, sees a planted second accepted attempt as 1 double booking, and starts today's choices again at the IST day boundary |
| The page | Header, hero with three example notes, the live counter (odometer beside its 2 × 2 grid, UI §8.3), "Try it in four small steps" with the four numbered steps (UI §8.4) and the sign-in box, today's choices, how a failed delivery travels, the role cards and the footer. Polaroids, weather and the rider row are cut (decisions) |
| Screens | Playwright, signed out, at 1440 × 900, 1366 × 768 and 360 px: axe clean, no sideways scroll at 1280 × 720 or 360 px, the figures on screen equal `/api/home`, double bookings 0, no AWB or name on the page. "Try the customer chat" opens a test parcel's chat with its demo note; "Try the demo" opens Try it. `docs/design/app/home-1440.png` and `home-360.png` sit beside Stitch's `home.png` |
| A slow test, found | The first full run timed out on the new test: 22 s against 1.9 s alone. Timed by phase, making its database took 20.3 s at the start of a full run, when every file makes one at once. It now makes it in `beforeAll`, under the hook timeout, as the other files do |
| `npm run verify` | exit 0: 553 tests in 33 files, 11 Playwright |
| Stitch sample values | None in `src/` (UI §12) |

## Phase 7 (freeze)

| Check | Result, 23 and 24 Dec |
|---|---|
| Final build | `29edead` on Machine `6837ed3f6e13d8`, deployed with `--ha=false` at 09:12 UTC on 24 Dec, after the fine print went (the rows below). Before it on 24 Dec: `7385b84` on `8d9904db209708` (08:59 UTC), `b46d899` on `d8d0139f71e0d8` (08:18 UTC), `ce4875e` on `2863256c607378` (07:43 UTC), `e771959` on `e8207e6c3039e8` (07:35 UTC), `2ab8ef6` on `2863257a5031e8` (06:57 UTC), `059dda3` on Machine `0804d95f956158` (06:11 UTC), `7e43a65` on `d895060f57e4e8` (about 06:01 UTC) and `d8cc035` on `78135d2c017508` (05:19 UTC). On 23 Dec: `fcfa0dc` on `d8d1097a037528` (19:35 UTC) and `c219413` on `6834e12be47398` (17:02 UTC). The migrations ran as the release command, and there is one Machine |
| Your asks of 24 Dec | A tidier root (`a8860f8`): the web app's and the build's configs moved into `src`, drizzle's into `drizzle`, and `components.json` went; the build's output is byte-identical (146 files) and drizzle-kit finds no schema change. The timeline (`4bce673`): its own scroll box, level with the chat on a conversation and with the phone on Try it, opened at the latest note, focusable for the keyboard. Page switches (`fcfa0dc`): the top bar goes back to each page as it was left (the Queue's filters, Try it's test, the open brand), and half-typed replies, unsaved brand edits, the brand search and the Live, Metrics and Try it choices are kept per tab; signing out cleared them while there was a sign-out. The timeline and the page switches each have a Playwright test, seen failing first; its sign-out and brand-draft checks came after the code, and each failed once that code was taken out. Your fourth ask, at 10:40 IST (`d8cc035`): a Back to queue button on a conversation, and the Queue tab goes back to the conversation you left for another page; on a conversation, the Queue tab goes to the list. Its Playwright test failed first with the list where the conversation should be. Your fifth ask (`7e43a65`, `059dda3`) and your sixth (`2ab8ef6`): the rows below |
| After the deploy, 19:36 to 19:39 UTC | `/api/health`: `fcfa0dc`, database ok. A TMS call on the live key in every minute from 17:02 to 19:36 (155 of 155), the switch-over included. The rehearsal: all five steps passed. `smoke` twice: 12/12, hook latency p50 239 and 234 ms, max 15.4 and 14.7 s. The slow turns waited for the next minute's TMS budget, which smoke's twelve back-to-back conversations share with the site on one sandbox key (30 calls a minute). In the second run the site's counter for that key stood at 30 in 19:38, what the client writes after a 429, and the slow start answered 1 s after 19:39 began. The 101 log lines from 19:38:24 to 19:39:05 scan clean |
| After the deploy of `d8cc035`, 05:20 to 05:21 UTC on 24 Dec | `/api/health`: `d8cc035`, database ok. A TMS call on the live key in every minute from 19:35 on 23 Dec to 05:20 (586 of 586), the switch-over included. On production with Demo access, in Chromium: Metrics, then the Queue tab, reopened the conversation; Back to queue went to the list; on a conversation, the Queue tab went to the list. All three passed. No smoke or rehearsal this time: the server's code is the same as `fcfa0dc`'s |
| Your fifth ask: the console with no demo page (`7e43a65`, `059dda3`) | The console opens as a desk named like Desk 3FA2, with every action; Reveal and the eval conversations still needed the ops password. `npm run verify`: exit 0, 573 tests in 33 files, 15 Playwright tests. Deployed at about 06:01 UTC. On production right after, a live conversation taken over that morning showed its holder's work email to anyone who opened it. `059dda3` shows "Ops" in its place, with a test that failed first. `npm run verify`: exit 0, 574 tests, 15 Playwright tests. Deployed at 06:11 UTC |
| Your sixth ask: three modes, no sign-in at all (`2ab8ef6`) | Home's "Choose how you work": customer (the chat and the tracking page), desk team (Queue, Live tracking, Try it, the conversations) and ops head (Metrics, Live tracking with each shipment's report, Brands). Home is the first tab on every page, and a page from another mode offers the switch. The sign-in page, its routes and `OPS_PASSWORD` are gone. The report shows the name, phone and address when it opens (an audited reveal). Any desk can hand a conversation back. Eval is off the console and in the ops head's Metrics (`docs/decisions.md`). Tests first: 10 server tests failed for the expected reasons, and on the old pages the e2e's desk flow, Home, modes and customer-mode tests failed. `npm run verify`: exit 0 at 06:54 UTC, lint (154 files), 574 tests in 33 files, the build, 17 Playwright tests |
| After the deploy of `2ab8ef6`, 06:57 to 07:01 UTC on 24 Dec | `/api/health`: `2ab8ef6`, database ok. A TMS call on the live key in every minute from 05:19 to 06:59 (101 of 101), all three of the morning's deploys included. On production in Chromium, 12 of 12 checks passed: Home's three ways in; the desk team's tabs, a desk name and no sign-in; the Queue's sources with no eval; Hand back to the bot on a conversation another desk holds (not clicked); Metrics for the ops head only, and the switch; a report from Live tracking with the phone and address in full; Brands editable; no work email in 8 answers (5 conversations held, by "Ops" and "demo"); the sign-in routes answer 404; the customer's chat with a Home link, and the queue closed to a customer. The 101 log lines from 06:11 to 06:59 scan clean, the customer's start included |
| Telegram, from your bot token (`e771959`, `ce4875e`) | Try it shows Continue on Telegram: a QR of `t.me/Dellivery_Rescue_Bot?start=<code>`, the bot's address and the demo line. Start links that chat to the test. From then on the chat's messages go through the same engine, and an outbox job sends the bot's and the desk's messages there (`docs/decisions.md`). The queue's Channel filter and the timeline follow. Tests first: 9 integration tests against a fake Telegram API, a crypto test and 3 component checks failed for the expected reasons, then passed; the e2e checks the card, its link and axe. The QR in the e2e screenshots, at desktop and phone width, decodes with jsQR to the start link. Found while planning the production checks: a 400 (a chat Telegram doesn't know) would have been retried every 2 s for ever. `ce4875e` unlinks that chat, with a test that failed first. `npm run verify`: exit 0 at 07:41 UTC, lint (158 files), 587 tests in 34 files, the build, 17 Playwright tests |
| After the deploys of `e771959` and `ce4875e`, 07:36 to 07:46 UTC on 24 Dec | `/api/health`: `ce4875e`, database ok. `telegram_on` for `Dellivery_Rescue_Bot` with the webhook, a second after each start. `getWebhookInfo` from inside the Machine, with the runbook's command: set, 0 pending, no error. From outside, 7 of 7: a desk, a Try it test whose view carries the start link, not linked and on web, the queue's channel web, and the webhook answering 401 without Telegram's secret and with a wrong one. Production's Try it in Chromium: the card, and its QR decodes to the card's link. A TMS call on the live key in every minute from 06:57 to 07:44 (48 of 48), both deploys included. The 100 log lines from 07:35 to 07:44 scan clean. Not checked yet: a real chat. A bot can't write to anyone first and I have no Telegram account, so that round trip needs your phone (Next step 4) |
| Your seventh ask: the Customers page (`b46d899`) | Customer mode's tab lists everyone in the queue the bot has written to (never eval). Picking one opens that customer's own web chat in a phone, their tracking page in their language and their Telegram card, moved here from Try it; **Make a test parcel** replaces Home's old customer button. Each message goes through the engine, so the desk's conversation, the timeline, the queue and Live tracking show it; the console's live stream now refetches the open chat and tracking page too. A chat leaving a conversation (moved, blocked, a chat Telegram doesn't know) puts `telegram_unlinked` on its timeline, so the desk's channel goes back to web at once. Found while writing the README's demo step: the mode lived in localStorage, shared by every tab, so a customer's tab became the desk team's once another tab picked it; each tab keeps its own mode now (`docs/decisions.md`). Tests first: 3 Telegram tests failed on the missing event and the component test on the missing page; on the old web build the new Playwright test stopped at its first step (no Start as a customer link), and once the page was in, it failed with the desk's page in a second tab of the same browser (Home said Continue as Desk team) until each tab kept its own mode. `npm run verify`: exit 0 at 08:13 UTC, lint (159 files), 588 tests in 34 files, the build, 17 Playwright tests |
| After the deploy of `b46d899`, 08:18 to 08:21 UTC on 24 Dec | `/api/health`: `b46d899`, database ok. `telegram_on` with the webhook a second after the start. A TMS call on the live key in every minute from 07:43 to 08:19 (37 of 37), the deploy included. On production in Chromium, 9 of 9: Home's Start as a customer opens the Customers page with Home and Customers as its tabs; 396 customers listed; Make a test parcel shows its opener; the desk team opens that conversation in a second tab; `kal shaam` typed as the customer shows in the desk's chat and timeline with no reload; `haan` books it, the desk's timeline says yes, and the customer's tracking card shows the booked day and slot in Hinglish; the Telegram card's link is the view's start link and its QR decodes to it; the customer's tab is still the customer's after the other picked the desk team; Try it has no Telegram card. The 101 log lines from 07:46 to 08:20 UTC, with the start, the test parcel and both replies, scan clean |
| Your eighth ask: no Try it page (`7385b84`) | The page, its tab and its route went, and with them Skip ahead and Lose the TMS response: their two routes, the engine's switch and the TMS client's option (`docs/decisions.md`). The Customers page's **Make a test parcel** got the reason and language picks, the demo source reads Test parcels, Home's four small steps open the Customers page, and `/try` is Not here. Tests first: on the old build the desk flow failed on the Try it tab, T30's page on the "Try it" source label, the Home test on the missing link to the Customers page, and the customer test on the missing Reason pick. The two tests of the removed switches went, and the Home figures' test now drops a booking's answer at the mock TMS instead. At phone width the full-page screenshot of the Customers page shows a blank band where the phone is; a screenshot with the phone scrolled into view shows it whole, so it is the capture, not the page. `npm run verify`: exit 0 at 08:55 UTC, lint (158 files), 585 tests in 34 files, the build, 17 Playwright tests |
| After the deploy of `7385b84`, 08:59 to 09:03 UTC on 24 Dec | `/api/health`: `7385b84`, database ok. `telegram_on` a second after the start. A TMS call on the live key in every minute from 08:18 to 09:02 (45 of 45), the deploy included. On production in Chromium, 11 of 11: Home's Start as a customer; 399 customers listed; a test parcel made with Asked for later and Hindi has that reason, source `demo`, language `hi` and a Devanagari opener; the desk team opens it in a second tab; `kal shaam` shows in the desk's chat and timeline with no reload; `haan` books it and the tracking card shows the booking; the Telegram link is the view's and its QR decodes to it; each tab keeps its own mode; `/try` is Not here, the desk's tabs are Home, Queue and Live tracking, both removed routes answer 404, and the Source filter reads Test parcels; Home's four small steps open the Customers page in customer mode. The first run stopped at the language check: it read the language after the customer's Latin-script reply, which switches the conversation to Hinglish, as it should. Read straight after the parcel is made, it passed. The 100 log lines from 08:29 to 09:01 UTC scan clean. They include a test parcel at 08:36 and a Telegram link at 08:37:46 UTC, not mine, with the bot's message sent 2 s later |
| Your ninth ask: no fine print (`29edead`) | Home's two lines under the hero button (masking, STOP), its footer line (masking, the logs) and the Telegram card's "Demo only" line went. Neither spec asked for them, and the README still says what they said (`docs/decisions.md`). The bot's opener still tells the customer to reply STOP. Tests first: the Home browser test found 2 such lines and the card's component test found "Demo only". `npm run verify`: exit 0 at 09:10 UTC, lint (158 files), 585 tests in 34 files, the build, 17 Playwright tests |
| After the deploy of `29edead`, 09:12 to 09:14 UTC on 24 Dec | `/api/health`: `29edead`, database ok. A TMS call on the live key in every minute from 08:59 to 09:13 (15 of 15), the deploy included. On production in Chromium, 12 of 12: the eleven checks of the row above, and no fine print on Home or the Telegram card. The 101 log lines from 08:58 to 09:13 UTC scan clean |
| Ring Rescue deployed, 14:22 UTC on 24 Dec, at your word (`be5fe4d`, branch `feat/voice-calls`, Machine `286124ec05e558`) | The Twilio secrets and `VOICE_TEST_TO` staged first, at your word, with `VOICE_TRIAL_UNSIGNED=true node --env-file=.env scripts/fly-secrets.mjs`, which prints names only; `fly secrets list` then showed them staged. The release command ran migration 0007. After it: `/api/health` gave `be5fe4d`, database ok; `fly status` one Machine in `sin`, 1 of 1 checks passing; `smoke` 12 of 12 (hook p50 393 ms); T31 PASS (confirm 200 in 48.8 s, 4 keep-alive newlines, valid JSON, the TMS's `next_attempt` 25 Dec evening); `GET /api/console/calls` says calls are on, with the test number masked (`+91 98•••21`); `VOICE_TRIAL_UNSIGNED` reads `true` inside the Machine |
| `smoke` on production | 12/12 at 17:14 UTC, hook latency p50 279 ms, max 38.3 s |
| The model in production | A turn with a negation ("not tomorrow, I'm away. maybe the day after, in the evening?") was read by `nvidia/nemotron-3.5-super-vl-120b-a12b` and answered in 2.5 s with Fri, 25 Dec, evening, and a request to confirm |
| Production logs scanned (section 19) | `node scripts/scan-logs.mjs` on two captures. 306 lines: 16:50 to 16:54 UTC (the restart, the webhook's first delivery, 40 outreach openers) and 17:04:15 to 17:15:16 UTC (100 outreach openers while the Machine sat idle, then the final smoke from 17:14:08: 34 hook calls, 22 customer messages, 34 bot messages, beside 15 more openers). 221 lines, 18:15:46 to 18:53:09 UTC: outreach reminders; a Try it session at 18:48 (Tamil, refused, then STOP) and two console actions at 18:49, not mine; the second rehearsal's three Try it sessions, each with its webhook delivery; the second smoke, with three model turns. In both: no pack name, phone or street line, no sandbox name or phone, no test parcel name, none of smoke's phrases, no key or `Authorization` header, no phone-shaped number. The scan now fails if a group has nothing to look for; none did |
| `smoke` with exact shapes | 12/12 at 17:25 UTC: every start answered exactly `{conversation_id, messages}` and every message exactly `{messages}`, each message `{text}`. Hook latency p50 288 ms, max 42.6 s |
| The webhook, registered again | `node scripts/fly-webhook.mjs` at 17:26 UTC: 200, the same URL. The next NDR on the live tenant got one delivery, 0.8 s after it was made |
| Demo rehearsal | The README's five steps on production in Chromium (Playwright), 17:20 UTC. Try the demo; Tamil "நாளை மாலை", the read-back in Tamil script, "ஆம்", re-attempt booked; the pincode check (400001 refused, 400013, address updated); Lose the TMS response (attempt 1 lost, attempt 2 same key, Replayed, one booking); Queue, a conversation, Live tracking, Metrics, Brands. All passed. The first run's step 4 timed out on the rehearsal script's selector: the tracker's hidden phone layout holds the first Replayed chip. The screenshot shows both visible chips, and the rerun passed |
| Again at 18:52 UTC | The rehearsal: all five steps passed. `smoke`: 12/12, hook latency p50 243 ms, max 4.5 s |
| Re-probe | 24 Dec, 00:10 to 00:14 IST: 109 calls, 0 failed checks (Re-probe, below) |
| `npm run verify` on the code tagged `v1.0` | exit 0 at 09:10 UTC on 24 Dec on the code of `29edead`: lint (158 files), 585 tests in 34 files, the build, 17 Playwright tests. Only docs changed after it |
| After the deploy of `98e62ab`, 15:02 to 15:13 UTC on 24 Dec | The release ran migration 0008. One Machine, `2870e34fe31628`, in `sin`, 1/1 checks passing; the old one was destroyed. `/api/health`: `98e62ab`, database ok. `smoke`: 12/12, hook latency p50 279 ms, max 25.7 s, inside earlier runs' range (2.6 to 47 s). T31 PASS: confirm 200 in 48.6 s with 4 keep-alive newlines, valid JSON, next_attempt 25 Dec evening. `/api/console/calls`: on, the test number masked (`+91 98•••21`). A typed `12345` on **Add a test person**: 400 `BAD_PHONE`, with nothing made and no call. A TMS call on the live key in every minute from 15:02 (4 of 4 at 15:05). `/api/health`'s `tms_last_contact` read 14:38 UTC: it counts conversation starts and TMS writes, not polls |
| 24-hour run | From 15:01 UTC on 24 Dec, the deploy of `98e62ab`; check at 15:05 UTC on 25 Dec (Next step, below). The deploys of `be5fe4d` (14:22:50 UTC) and `29edead` (09:12:35 UTC) restarted it before, and so did the deploys of `7385b84`, `b46d899`, `2ab8ef6`, `e771959` and `ce4875e` restarted it before, with a call in every minute from 08:59 (15 of 15, to 09:13), from 08:18 (45 of 45, to 09:02), from 07:43 (37 of 37) and from 06:57 (48 of 48), and before them from 05:19 (101 of 101). The run from 19:35:33 UTC on 23 Dec ended at 9.7 hours (586 of 586), and the first, from 17:02:45, at 2.5 hours (155 of 155) |

## Re-probe

Done 24 December, 00:10 to 00:14 IST (18:40 UTC on the 23rd), when the window held a Sunday: 109 calls, 0 failed checks. A Sunday inside the window (the 27th) is refused with `422 SUNDAY`, "No deliveries on Sunday". The mock guessed `BAD_DATE`; it now gives the same answer, and the contract suite checks it on a Thursday clock (`1ac0bec`). The window follows the IST date: at 00:11 IST, UTC's date (the 23rd) was refused and the 24th accepted. The app refuses a Sunday itself before any write (`src/core/slots.ts`), so no app code changed. Whether an address write keeps an earlier booking was measured on 23 Dec: it does (`docs/tms-contract.md`). The bot follows each write's answer either way.

## Ring Rescue (branch `feat/voice-calls`)

- Built 24 Dec, at your ask (`14b8348`, decisions in `docs/decisions.md`): a customer still silent 30 min after the reminder gets one call, 10:00 to 19:00 IST, from a keypad menu (1 and 2 the next two slots, then 1 to confirm the read-back; 3 the desk; 9 stop). The Ring Rescue page shows the queue and the selected call live. The test person rings your phone, its number masked on every page.
- `npm run verify`, exit 0 on the code of `14b8348`: lint, both typechecks, 625 tests in 38 files, the build, 22 Playwright tests (48.9 s). After the docs edits, the README and discovery tests: 4 passed.
- The feasibility call, 17:30 IST: Twilio fetched the call's TwiML through its proxy (`TwilioProxy/1.1`) with no `X-Twilio-Signature`; the status callback was signed, and the signature checked. The one gather came back with no digits; the call lasted 22 s.
- A real call from the app on this machine, 19:04 IST. A fresh sandbox tenant (production's tenant and its rate limit untouched), a local Postgres 17, a temporary cloudflared tunnel, `VOICE_TRIAL_UNSIGNED=true`, outreach off. **Add a test person** with Fast timing at 19:04:09: the opener at once, the reminder at 19:04:41, then Queued, Dialling 19:05:12, Ringing 19:05:15, Answered and Menu played 19:05:25, No key pressed at 19:05:56 and again at 19:06:18, Call ended (0:58) at 19:06:23, and the desk has it ("Needs a person"). The full test number was on no page; the card shows it masked. Twilio's record: completed, 58 s, no notifications. Its request log gave 404 and Voice Insights 401 ("not available on a Trial account").
- **Keys.** You pressed keys on both of those calls, and Twilio sent `Digits` empty each time, with no error. On a third call at 19:15 (Fast timing again, the full test number on no page) you waited for the menu to end, then held each key for a second:
  - Dialling at 19:15:58, Ringing at 19:16:02, Answered at 19:16:08.
  - At 19:16:32, "Pressed 1: tomorrow evening" and the read-back "Fri 25 Dec, evening".
  - At 19:16:40, "Pressed 1: confirmed" and "Booked (TMS confirmed)": attempt 1, HTTP 200 in 100 ms.
  - At 19:16:46, "Call ended (0:39)", with the timer frozen at 00:39.

  Twilio's India guidelines give outbound RFC 2833 DTMF as "Yes (Not guaranteed)". It isn't known whether the timing or the hold fixed it (README, Known limits). Afterwards the tunnel, the local app and the local Postgres were stopped, and the tunnel's binary and the run's env file were deleted.
- Deployed at 14:22 UTC on 24 Dec, with the Twilio secrets (Phase 7, above). Anyone on the public site can now press **Add a test person** and ring your phone. To stop it, unset the Twilio secrets on Fly; that restarts the app and turns calls off.
- Twilio's own API, read-only, 24 Dec: the account's type is `Trial`. It lists no verified caller ids and no owned numbers, yet your own number rings. So Twilio's list can't tell which numbers a trial may call.
- On production, 19:58 to 20:01 IST on 24 Dec, two test calls to your phone: one where you pressed 9 (opted out, 30 s) and one where you pressed 1, then 1 (Booked (TMS confirmed), 39 s).
- **A tester's own number** (your ask, 24 Dec; `docs/decisions.md`). The Test person card has **Your phone** and a box to tick, "It's my own number, and I agree to one test call"; left empty, it calls your test number as before. Indian mobiles only, never a number a TMS parcel carries, three calls a number a day and twenty in all. The number is sealed until the call ends, then wiped by a trigger (migration 0008); only a keyed hash stays. Tests first: 8 checks failed, then passed (the number as typed, Twilio's 21219, the typed call sealed then wiped and in no table, page or log, the refusals, the caps, one waiting call per number), and a browser test with axe. `npm run verify`: exit 0, lint (170 files), both typechecks, 633 tests in 39 files, the build, 24 Playwright tests. On the trial a tester's number rings only once it is verified on the account. Deployed at your word at 15:01 UTC (20:31 IST) on 24 Dec, as `98e62ab` (Phase 7, above).

## Next step

1. ~~Push `main`~~ Done at 20:18 IST on 24 Dec: `main` on GitHub is at `5af6634`, with Ring Rescue, and CI passed on it (Ready to push, above). The tag `v1.0` is still local, on `091fa3b`, the build from before Ring Rescue: whether it moves to the latest commit before `git push origin v1.0` is yours to decide.
2. The 24-hour run (section 19): Machine `2870e34fe31628` started at about 15:01:07 UTC on 24 Dec, when the deploy of `98e62ab` restarted the run. From 15:05 UTC on 25 Dec, `node scripts/fly-uptime.mjs 2026-12-24T15:02:00Z` must print PASS: `uptime_s` of at least 86,400, and a TMS call on the live key with no gap over two minutes, counting from the start time to the first call and from the last call to now (three minutes there, for a poll due). Each poll counts a call in `tms_rate`, whose rows are never deleted. Baseline at 15:05 UTC on 24 Dec: a call in every minute since 15:02 (4 of 4).
3. ~~The 5 conversations still held on production~~ Handed back at 07:04 UTC on 24 Dec, at your word, through the console's own route: each answered 200, is with the bot, and has a hand-back in its timeline and the audit log under a desk's name. None is held now. Three of them read Returned: your sign-in confirmed those returns through the desk at 05:11 UTC, and the Needs a person flag had shown over them. The hand-back writes nothing to the TMS.
4. ~~Telegram~~ Deployed 24 Dec (`e771959`, `ce4875e`). One check needs you: on the Customers page, pick a customer or **Make a test parcel**, scan **Continue on Telegram** with your phone, press **Start**, then reply `kal shaam`. The bot's last message should arrive within a few seconds, then the read-back, and both should show in the phone on the page and in the desk's timeline ("Continued on Telegram"). The logs show a Telegram link at 08:37:46 UTC on 24 Dec, not mine, with the bot's message sent 2 s later: if that was you, say what you saw and this is done. The cut Home pieces stay cut.
5. After you submit: revoke the Telegram token with @BotFather and regenerate the NVIDIA key, since both were pasted in the chat. The same goes for the Twilio auth token: part of it was printed once in this session.
6. Ring Rescue: deployed with the Twilio secrets, at your word, and a tester's own number with it since 15:01 UTC (Ring Rescue, above). Your call on Twilio: upgrade, so any Indian mobile rings, or stay on the trial and verify each tester's number in Twilio's console. The recordings, 24 Dec on production: the 21:07 call (you pressed 1, then 1: Booked (TMS confirmed)) and the 21:14 call (you pressed 3: Needs a person, asked for the desk by phone), each as Ring Rescue and the conversation page on one clock. The 21:00 call took no key, so it was retaken. The clips stay out of git; their index gives each step's time. Still open: the branch's pushes, which need your yes, and the `v1.0` tag, which is yours to move.
