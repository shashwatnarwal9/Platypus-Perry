# Progress

How the build went, one day at a time: the problem I took on each day, how I broke it down, what I found, and the evidence. Times are IST unless marked UTC. The reasoning behind each choice is in `docs/decisions.md`.

## Where it stands, 24 December, evening

- **Live** at `https://dellivery-ndr-rescue.fly.dev`, commit `98e62ab`, on one Fly Machine in Singapore with Managed Postgres.
- **Checked on production after that deploy** (20:32 to 20:43 IST): health ok; `smoke` 12 of 12 (hook latency p50 279 ms); T31 passes (a turn that has to wait out a TMS 429 answers valid JSON after 48.6 s); Ring Rescue is on, with the test number masked; a mistyped phone number is refused with nothing made.
- **The 24-hour run** started with that deploy at 20:31 IST (15:01 UTC) and is checked on 25 Dec at 20:35 IST (Day 4, below).
- **Evals** (`docs/eval-report.md`): the pack's samples 1200 of 1200; chaos 224 of 224 with exactly one TMS event per write; the hard set 159 of 160 with the model answering. 0 unsafe in every run.
- **Tests:** `npm run verify` passes: lint, both typechecks, 633 tests in 39 files, the build and 24 Playwright tests.

## How I approached it

The brief gives the most points to the conversation agent, the TMS integration and the write-back, and hidden automated tests drive two HTTP hooks and then read the TMS. So I ordered the work by what would hurt most if it were wrong:

1. **Measure the TMS before trusting any description of it.** A probe script, then a mock that behaves the same way, then one contract suite that runs against both.
2. **Write to the TMS exactly once.** One idempotency key per confirmed decision, stored before the call, and every retry with the same key.
3. **Let the model read and let code decide.** Rules first, the model only for what the rules can't read, and nothing written without a read-back and a yes.
4. **Prove it with evals, not demos:** the pack's sample conversations, a chaos run against a flaky TMS, and a hard set written blind.
5. **Then reach the customers and give the desk a console,** deploy early, and spend the rest on what people actually touch.

Each milestone ended with its checks and a review against the brief. The commit history calls these checkpoints gates; Gate 0 stayed open until production was measured on Fly. A fix commit names the gate and the review pass it came from, and every fix started as a failing test.

| Gate | Milestone | Done | Evidence |
|---|---|---|---|
| 0 | Ground truth: TMS probe, discovery draft, model ping | 22 Dec | `docs/tms-contract.md`, `docs/discovery.md` |
| 1 | TMS client, write ledger, feed reader | 22 Dec | T01 to T05 and T07 to T13; the contract suite 18 of 18 on the mock and on the live sandbox |
| 2 | Conversation agent and the eval hooks | 22 Dec | samples 1200 of 1200, chaos 224 of 224 |
| 3 | Hard set | 22 Dec | 155 of 160 with the model, 0 unsafe |
| 4 | Outreach, reminder, web chat | 22 Dec | T14, T33; a fresh NDR's opener in 93 s with nobody touching it |
| 5 | Console | 22 Dec | T29, T30, the Playwright desk flow, axe on every screen |
| 0 | Production on Fly | 23 Dec | T31 and `smoke` on the public URL, the proxy measured, the webhook registered |
| 6 | Brand config, docs, demo | 23 Dec | every README command from a clean clone |
| | Reshaped around use: modes, Customers page, Telegram, Ring Rescue | 24 Dec | Day 3, below |
| | 24 hours up | 25 Dec | Day 4, below |

T01 to T34 are the must-pass cases written down before any code; each test's name starts with its number.

## Day 1, 22 Dec: ground truth, then the parts that must not fail

**The problem.** Dellivery's pilot sees 2,000 NDRs a day and a 31% return rate, and the desk reaches about a third of customers. Whatever I build talks to a TMS I had never seen, through an API that is flaky by design. If the writes are wrong, nothing else matters, so the day went to the TMS, the write path and the agent, in that order.

### Measure the TMS first

- 09:20, `npm run probe`: 106 calls on two fresh sandbox tenants, 0 failed checks. The results are in `docs/tms-contract.md`, which wins over any description of the TMS.
- What it changed in the design:
  - New NDRs land on the **last** page, and closing NDRs shifts pages towards page 1 while you read forwards. A plain pager misses NDRs.
  - Idempotency keys are **tenant-wide** and silently replay the old body: the same key with a new slot returns the old booking. So the key is one per confirmed decision, `{awb}:{op}:{operation_id}`, never a hash of the payload.
  - 30 calls a minute per key, counted by the TMS's clock minute, which ran 1.7 s behind my laptop.
  - An address fix or a prepaid switch leaves `next_attempt` empty: the courier doesn't come back unless we also book a re-attempt.
  - The TMS accepts what we must refuse ourselves: a slot that is already over, a second return, a city that doesn't match the pincode.
- The model: one call to NVIDIA's endpoint answered 200 in 575 ms (`scripts/llm-ping.mjs`). The free tier allows 40 calls a minute for the whole account, for evaluation only.
- The discovery draft (`docs/discovery.md`) set the scope before any code.

### Writes exactly once

- A mock TMS (`test/mock-tms/server.ts`) reproduces the probe's findings and can fail on purpose: 500s on reads, and writes that commit and then return 500, hang or drop the connection.
- One contract suite runs on the mock in CI and against the live sandbox: 18 of 18 on both. The first live run failed one check, whose burst of calls straddled the TMS's minute boundary; that check now starts between :05 and :40 past the minute.
- The client retries network errors, timeouts, 5xx and 429 with backoff and `Retry-After`, never retries a refusal (400, 401, 404, 409, 422), and cuts every attempt at the turn's deadline.
- The ledger stores the key before the call, re-sends with the same key, and reads the shipment only when the retries run out. T02 to T05 and T09 to T12 pass. T08 and T11, which test locking, also pass on a real Postgres 17.6, because PGlite runs everything in one connection and proves nothing about locks.
- Mutation checks, each made a test fail: a payload-hash key fails T09; no verify step fails both T10 cases; a client that retries a 409 fails the refusal test.
- Review found ten problems. The ones that mattered: a new decision didn't cancel an older write still pending on the same AWB; after a failed write, an opt-out in the same proposal was skipped; and closing our own rate-limit minute on every 429 turned a 2 s `Retry-After` into a 58 s wait at a minute boundary.

### The conversation agent

- A turn: lease the conversation, read the message (rules first, the model only for what the rules can't explain, after masking), check who is in control again, check the pincode, plan in code, then apply. Applying means one reply, or one proposal. A write happens only after a yes to a read-back.
- The pack's 300 sample conversations, run on four weekdays: **1200 of 1200**, 0 unsafe, rules only.
- Chaos, with 20% of reads failing and 30% of writes losing their response: **224 of 224**, no duplicate, 0 unsafe. Seed 7 injected 103 failed reads and 80 lost write responses; seeds 11 and 23 were clean too.
- The model was chosen by test, not by name (`docs/bakeoff.md`): 60 masked messages, 15 per language. Nemotron Super got all four fields right on 51 of 60 and became the primary; Qwen, from another maker, got 46 and became the fallback.
- Review found seven problems, two of them unsafe: a yes to "Should we stop messaging you?" didn't opt the customer out, and repeating a day we can't do booked our counter-proposal without a yes. It also found that "delivery stop karo" opted out instead of asking to cancel, and that only the first name was masked.

### A hard set the code had never seen

- 160 conversations built from the brief's hard cases. Half A (72) is mine, with the gold written before any run. Half B (88) was written blind, from the conversation rules alone, without access to the code.
- The first live run, with nothing tuned: **138 of 160, 3 unsafe.** That is the honest held-out figure; later figures are on a set that has shaped the code.
- The unsafe ones were the model adding what nobody said: "keep the cash ready" read as a switch to online payment, and "my brother must have ordered it, send it" read as a yes to a return. The fixes were a sharper prompt, plain words for what we had proposed, and more of those phrasings in the rules, so those messages skip the model.
- After the fixes: **155 of 160 (96.9%), 0 unsafe**, from 124 model calls. Every miss was a question, never a write. With the model off, the rules alone score 128 of 160, 0 unsafe.
- Review found eight more ways to go wrong, among them a cancellation next to a day ("cancel kal subah") that could book that day, and a hedged yes ("haan pata nahi") that wrote. The judge got stricter too: any write right after a no, a hedge or a refusal now counts as unsafe, so "0 unsafe" means no write without a yes.

### Finding NDRs and reaching customers

- The poll runs every 60 s and reads down to the last page it already knows; the TMS webhook rings for an extra poll; an hourly sweep reads every page. Outreach sends openers every 30 s, newest failure first.
- On a fresh sandbox tenant, with nothing running but the app's own jobs, the first opener went out at **93 s**. The run before took 213 s: a new tenant's first poll reads 41 pages, and the openers waited behind it for budget. Openers now have their own tier, 20 of the key's 30 calls a minute.
- One reminder after an hour of silence, then the desk an hour later.
- T33 runs two app processes on one database: one opener per NDR, one reminder per conversation, one write per decision. On a real Postgres 17 it also found two Date parameters that postgres.js 4 couldn't type.
- The web chat: a signed link and our own design, tested in a phone-sized browser (Pixel 7), with the composer in view and Tamil rendering.
- The samples with the model reading every turn scored 279 of 300 with one unsafe case: in a plain opt-out, the model also heard "return it". An instruction sent with an opt-out is now written only if the rules read it too.
- Review found seven problems. The reminder could reach a conversation the desk already had, so a self-declared wrong number would have got the brand and the question an hour later; "Should we stop messaging you?" was repeated; and a failure after outreach claimed an NDR lost its opener for good.

### The console

- React 19, Vite and Tailwind: the Queue, each conversation with a Why panel behind every write, the shipment report and Metrics.
- T29: the desk takes over while the model is in the middle of a bot turn, and the turn ends with no reply and no write. T30: every Metrics figure equals SQL written in the test, for every source and period the page offers.
- Playwright covers the desk's flow (filter, open, take over mid-turn, reply, book, hand back), axe on every screen, and no sideways scroll at 1280 × 720 or on a phone. I looked at a screenshot of every screen beside the design mockups and fixed what was off, such as a third column that never showed at 1440 px and tags at 4.38:1 contrast.
- Review found twelve problems. The worst: the console's CSRF check also covered the eval hooks, so a plain `curl -d` got 403; the desk's messages skipped the promise guard; and a customer's STOP was lost if the desk took over mid-turn.

## Day 2, 23 Dec: production, then making it trustworthy

**The problem.** Everything ran on my laptop. The hooks had to answer on a public URL, stay up for a day, and survive the evaluators' slow turns; and every claim in the docs had to be true.

### Fly

- App `dellivery-ndr-rescue` and Managed Postgres (Developer plan, $4 a month) in Singapore, one Machine, deployed with `--ha=false`. The first deploy (`bb0df85`) ran the migrations as the release command and reached Postgres.
- **The idle test.** I sent the app nothing from 22:33 to 22:43. Afterwards it was still one Machine, running, 1 of 1 checks passing, with `uptime_s` at 666 and the TMS polled 4 s before.
- **Does Fly's proxy cut a slow turn?** A request silent for 55 s got its 200 at 55.3 s, and one silent for 65 s still came through. With the keep-alive, the first newline came at 10.3 s. Nothing was cut on this path, but the keep-alive stays, because we can't choose the evaluators' path.
- **The hooks on the public URL.** `smoke` (12 conversations in four languages, each checked in the live sandbox TMS): 12 of 12, hook latency p50 293 ms, and 12 of 12 again once it also checked the exact response shapes from outside. T31: a turn that had to wait out a 429 answered 200 after 48.6 s, behind 4 keep-alive newlines, as valid JSON, with one booking in the TMS.
- The TMS webhook was registered from inside the Machine (`scripts/fly-webhook.mjs`). The first real event came 0.9 s after a sandbox NDR was made; its shape is in `docs/tms-contract.md`.
- Two captures of production logs, 527 lines with openers, webhook deliveries, model turns and two smoke runs, scanned clean: no pack name, phone or street, no sandbox name, none of smoke's phrases, no key (`scripts/scan-logs.mjs`).
- The repo went public that evening, with CI green.

### Brand settings, simulate, the README

- Per-brand settings: display name, tone, languages, allowed actions, reminder and hand-off delays, desk contact. They are captured when a conversation starts and enforced in policy code, never in the prompt. The Brands screen previews the real opener in four languages from the unsaved form, and every save is audited.
- `npm run simulate` plays sample conversations through the real pipeline at background priority, tagged `simulated`, and refuses an eval tenant.
- The README, with every path, script, label and number checked against the code: five sentences were wrong. The check also found a real bug: `.env.example` leaves `SESSION_SECRET` blank, a blank value became the cookie key, and every sign-in failed with 500.
- `npm run verify` failed once on a ledger test. I reproduced it by running the suite beside 40 busy-loop processes: the first attempt hit the test's 300 ms cut before reaching the mock. The TMS and model tests now use the client's real per-attempt timeouts; under the same load the five affected files passed 70 of 70.

### A wrong booking, found while writing the walkthrough

- The walkthrough needed a real trace of a wrong reschedule, so I played risky phrases through the engine with the model out of calls. "kal subah nahi, shaam ko" ("tomorrow, not the morning, the evening") was read back as Thursday morning, and "haan" booked it.
- **Root cause.** The rules' best reading took the first day and slot it found, whatever stood next to them. With the model answering this can't happen, because a message with a negation always goes to the model. With the model out, that reading was what got read back.
- **The fix** (`src/core/parse.ts`): split the message into clauses at punctuation and contrast words; a clause with a "not" gives up its days and slots; read a day or slot back only if exactly one is left, and otherwise ask.
- **Tests first:** 24 phrases, of which 14 failed on the old parser and 10 passed and had to keep passing, plus two whole conversations that failed on the old parser. Two slips on the way, each caught by the hard set and given a failing test: never splitting at "and", and keeping a slot alone when two days were named.
- Running the hard set with the model failing found one more: a no to a read-back that named no new time got the same read-back again. Now a no always gets a question.
- Told to the client, this is part 1 of `docs/walkthrough.md`.

### The hard set again, on the final code

- NVIDIA throttled the first runs, answering only 57 of 164 calls: 147, 139 and 141 of 160, all 0 unsafe. With the model off the rules score 126, and every miss of the 141 run is among the rules' misses, so the model fixed 15 and broke none.
- Once NVIDIA answered normally: **159 of 160, 0 unsafe**, then 160 of 160 and 159 of 160 on later code. The last miss came after a model timeout, and the same conversation passes when run alone.

### Names in Hindi and Tamil script

- Review showed customers' names reaching the model when written in Devanagari or Tamil script, as in "मैं राहुल वर्मा बोल रहा हूँ" and "நான் கார்த்திக் பேசுறேன்". Hindi and Tamil have no capital letters, and our name list is Latin.
- It took several rounds that afternoon and evening. Each review brought spellings the masker missed, or everyday words it took for names. Each fix started as a failing test and was checked against wide word lists, so a fix couldn't quietly swallow ordinary words.
- Where it ended: a sound key per script matches the customer's TMS name in Devanagari and Tamil (228 of 243 spellings of 115 common names are caught); Hinglish and Tanglish endings are set aside (rahulji, meenavukku); names joined by a slash or hyphen are split; and cue phrases ("bol raha hoon", "speaking", "my name is") mark a name. Across 650 everyday Hindi and Tamil texts, no ordinary word is taken for a name.
- What still gets through is listed in the README's known limits, with examples.

### The promise guard

- Review also found ways to promise money past the guard: "delivery free hai", "₹100 off de dete hain", "paisa wapas", and their Hindi and Tamil forms. The guard now has a strict mode for words people type (the desk's messages, a brand's name and desk contact) and a lenient one for the bot's templates and read-backs, so "Plot 12 off SV Road" can still be read back.

### Live tracking, the tracking page, Home

- Live tracking shows every open shipment's tracker, the count at each stage and the latest events, as they happen. A test checks each row's tracker against the conversation page's own.
- The customer's tracking page opens from the chat's signed link once a fix has landed. It shows four steps, the item and the cash amount, and never the address.
- Home shows the pilot's figures from a public endpoint that returns numbers only; a test checks its exact keys.

### Clean clones and a rehearsal

- Three times that day, a fresh clone with a throwaway Postgres ran every README command: `npm ci`, `npm run verify`, migrate, dev, both hooks by curl, simulate, the evals, `fetch-pack`, the live contract suite and the probe. All passed. The last probe (108 calls, 0 failed checks) also measured that an address write after a re-attempt keeps the booking.
- After the evening's deploy (`c219413`, 22:32), I rehearsed the demo on production in Chromium: all five steps passed.

## Day 3, 24 Dec: reshaped around how people use it

**The problem.** The pipeline was right, but the console still felt like an admin tool: a sign-in, one set of pages for everyone, and a demo page full of switches. Someone evaluating the pilot, or a desk agent on day one, needs the right screen for their job without asking for a password. And customers who never answer a chat still fell through to a desk that can't call everyone.

### Just after midnight: the Sunday code

- 00:10, a re-probe while the booking window held a Sunday: 109 calls, 0 failed checks. A Sunday inside the window is refused with `422 SUNDAY`. The mock had guessed `BAD_DATE`; it now gives the real answer, and the contract suite checks it. The window follows the IST date. The app already refused Sundays before writing, so no app code changed.

### Small things that make the console usable

- The repo root keeps only what tools look for there (`a8860f8`).
- The timeline scrolls in its own box beside the chat (`4bce673`).
- Switching pages keeps what was typed and picked, per tab (`fcfa0dc`), and the Queue tab goes back to the conversation you left (`d8cc035`).
- Each has a Playwright test that failed first.

### No sign-in, three modes

- The console opens with no sign-in. Each visitor works as a desk of their own, named like *Desk 3FA2* in the audit log.
- Home asks how you work: **customer**, **desk team** or **ops head**. Each mode shows only its own pages; the modes choose pages and are not access control.
- The report shows the customer's name, phone and address when it opens, through the audited Reveal route. Any desk can hand a conversation back, so a hold never outlives a closed browser. Eval conversations never show on the console.
- Found on production minutes after the first version went out: a conversation taken over that morning showed its holder's work email to anyone who opened it. The fix (`059dda3`) shows "Ops" instead, with a test that failed first.
- The cost is written in the README: anyone with the link can act on the live sandbox tenant and read its customers' details. A real rollout puts the console behind Dellivery's own sign-on.

### Telegram

- With a bot token, every customer can carry the same conversation on in Telegram: a QR of the bot's start link, **Start** links the chat, and from then on the same engine handles it. An outbox job sends the bot's and the desk's messages there.
- Tests run against a fake Telegram API, and the QR in the screenshots decodes to the start link. Found while planning the production checks: a 400 from Telegram (a chat it doesn't know) would have been retried every 2 s for ever. The chat is unlinked now (`ce4875e`).
- A full round trip from a phone hasn't been checked by hand yet. The logs show one real link at 14:07 (08:37:46 UTC), with the bot's message sent 2 s later.

### The Customers page, and the demo page removed

- Customer mode lists everyone in the queue the bot has written to. Pick one and reply as them: their chat, their tracking page and the Telegram QR sit side by side, while the desk's conversation, the timeline, the queue and Live tracking show each message as it lands. **Make a test parcel** picks a reason and a language.
- With that in place, the old Try it page, with its "skip ahead" and "lose the TMS response" switches, went. Exactly once is still proven where it counts: the ledger tests, the chaos eval, and each write's key in the Why panel.
- Found while writing the README's demo: the mode lived in storage that every tab shares, so a customer's tab turned into the desk's once another tab picked the desk. Each tab keeps its own mode now.
- Home's fine print went too. What it said is in the README, and the bot's opener still tells the customer to reply STOP.

### Ring Rescue: one call for the customers who don't reply

- **The gap.** A customer who ignores the chat got one reminder, then the desk. So a conversation still silent 30 minutes after its reminder now gets one phone call, between 10:00 and 19:00 IST.
- **The call.** It speaks the opener in the customer's language, then a keypad menu built from the chat's own slots: 1 and 2 for the next two, 3 for the desk, 9 to stop. A choice is read back, and only a 1 to confirm books it, through the chat's proposal and the same write ledger. No speech input, no model, no recording. The desk follows each call live on the Ring Rescue page.
- Built test-first against a mock provider: on that commit `npm run verify` passed with 625 tests and 22 Playwright tests.
- **Real calls.** The first one, at 17:30, proved that Twilio could fetch the call's script. A full run from my laptop at 19:04 played the menu, but the keys pressed never arrived: Twilio sent empty digits, with no error. At 19:15, waiting for the menu to end and holding each key for a second worked: 1, the read-back, 1, "Booked (TMS confirmed)", in a 39 s call. Twilio's own India guidelines call outbound keypad tones "not guaranteed", and a trial account can't show which change fixed it, so the runbook says what worked.
- Deployed at 19:52 with the Twilio secrets. Two calls on production between 19:58 and 20:01: on one, pressing 9 opted the test customer out; on the other, 1 and then 1 booked the delivery.

### A tester's own number

- So that anyone evaluating the pilot can hear a call, the Test person card now takes **Your phone**, with a box to tick that it is theirs. Indian mobiles only, never a number a parcel carries, three calls a number a day and twenty in all. The number is sealed while its call runs and wiped by a database trigger when it ends; only a keyed hash stays, for the caps.
- Tests first: 8 checks failed, then passed. `npm run verify`: 633 tests in 39 files and 24 Playwright tests.
- Deployed at 20:31 (`98e62ab`). On the trial account only verified numbers ring; any other number's call fails at once with "Twilio's trial rings only verified numbers".

### Metrics that move

- Metrics counted only the live feed, whose sandbox customers never write back, so it sat at 0% resolved while test parcels booked on the same screen. The source filter now takes several sources and starts with Live and Test parcels. Simulated and eval traffic count only when picked.
- Live tracking's feed now scrolls in its own box at every width.

### After every deploy

- Health and the commit, a TMS call on the live key in every minute since the previous deploy, the changed screens on production in Chromium, and a scan of the new log lines. After the bigger changes, `smoke` and T31 as well.

### Recordings for the demo video

- Between 21:00 and 21:20, three Ring Rescue calls on production were recorded, the page and the conversation on one clock. One took no key and was retaken; the two kept are a booking (1, then 1) and a call handed to the desk (3). The clips stay out of git.

## Day 4, 25 Dec: 24 hours up

- At 20:35 (15:05 UTC), `node scripts/fly-uptime.mjs 2026-12-24T15:02:00Z` must print PASS: `uptime_s` of at least 86,400, and a TMS call on the live key with no gap over two minutes since the deploy. At the same time on 24 Dec it showed a call in every minute since the deploy (4 of 4).

## Still open

- Native readers for the Hindi and Tamil templates (`docs/templates-review.md`), and native ears for the two call voices.
- The desk contact text for each brand. Until it comes, the default: "reply HELP and our team will talk to you here".
- For the client, beside the questions in `docs/discovery.md`: should Hindi-preferred customers in Delhi, Mumbai and Jaipur get a Hinglish opener, since about half the north replies in Hinglish? And is a reminder on the morning of the re-attempt wanted?
- Telephony: upgrade the Twilio account, so any Indian mobile rings, or stay on the trial and verify each tester's number.

## Notes

- `npm audit` reports 4 moderate advisories in esbuild ≤ 0.24.2, pulled in by drizzle-kit, a dev dependency. The only fix offered is a breaking upgrade, and none of it ships in the production image.
- On Windows, about 1 Vitest run in 20 fails a file at its first hook with "Vitest failed to find the runner". The cause isn't found; rerun once on that exact error. Any other failure is real.
