# Build log

How the build went, day by day: the problem each day, how I broke it down, what went wrong, and the evidence. Times are IST. Why each choice was made is in [decisions](decisions.md).

## Where it stands (25 Dec, evening)

- **Live** at `https://dellivery-ndr-rescue.fly.dev`, on one Fly Machine in Singapore with Managed Postgres.
- **Checked on production** after the last deploy (22:14 on 25 Dec): health, every page in a fresh browser with no console errors, the walkthrough offer on a first visit only, `smoke` 12 of 12 in four languages, a slow turn that waits out a TMS 429 (48.8 s, valid JSON, one booking), and Ring Rescue with the test number masked.
- **Evals** (`docs/eval-report.md`): samples 1200 of 1200, chaos 224 of 224 with one TMS event per write, hard set 160 of 160 with the model, 159 in one of the three runs on 25 Dec, when a call timed out. 0 unsafe in every run.
- **Tests:** `npm run verify` passes: lint, typechecks, 695 tests, the build and 27 browser tests.
- **The queue run** went from 15:32 to 20:03 on 25 Dec, through two deploys, and the last parcel was booked at 22:16, once [its fix](#nobody-answers-in-a-sandbox) was live. All 2,008 are booked, none twice, with no errors.

## The plan

The assignment gives the most points to the conversation agent, the TMS integration and the write-back, and hidden tests drive two HTTP hooks and then read the TMS. So I ordered the work by what would hurt most if it were wrong:

1. **Measure the TMS** before trusting any description of it.
2. **Write to the TMS exactly once.**
3. **Let the model read, and let code decide.**
4. **Prove it with evals,** not demos.
5. **Then reach the customers, give the desk a console, and deploy early,** and spend what's left on what people touch.

Commit messages call each milestone a gate. A gate closed when its checks passed and a review against the assignment found nothing new. A fix found in review names its gate and pass ("Gate 6, tenth confirmation pass"), and every fix started as a failing test. Gate 0 stayed open until production was measured on Fly.

| Gate | Milestone | Closed | Evidence |
|---|---|---|---|
| 0 | Ground truth: TMS probe, discovery draft, model ping | 22 Dec | `docs/tms-contract.md`, `docs/discovery.md` |
| 1 | TMS client, write ledger, feed reader | 22 Dec | The contract suite, 18 of 18 on the mock and on the live sandbox |
| 2 | Conversation agent, eval hooks | 22 Dec | Samples 1200 of 1200, chaos 224 of 224 |
| 3 | Hard set | 22 Dec | 155 of 160 with the model, 0 unsafe |
| 4 | Outreach, reminder, web chat | 22 Dec | A fresh NDR's opener in 93 s, untouched |
| 5 | Console | 22 Dec | Takeover mid-turn, metrics equal to SQL, axe on every screen |
| 0 | Production on Fly | 23 Dec | Hooks, slow turns and the webhook measured on the public URL |
| 6 | Brand settings, docs, demo | 23 Dec | Every README command from a clean clone |
| | Reshaped around use: modes, Customers, Telegram, Ring Rescue | 24 Dec | Day 3 |

The tests are named after 34 must-pass cases, T01 to T34, written down before any code. `grep -rn T29 test/` finds the tests for case 29.

## Day 1, 22 Dec: ground truth, then the parts that must not fail

The pilot pack holds 2,000 NDRs from five days. Dellivery's return rate is 31%, and the desk reaches about a third of customers. Whatever I built would talk to a TMS I had never seen, through an API that is flaky by design. If the writes were wrong nothing else would matter, so the day went to the TMS, the write path and the agent, in that order.

### The TMS, measured

At 09:20 the first probe made 106 calls on two fresh sandbox tenants. Five findings changed the design:

- New NDRs land on the **last** page, and closing NDRs shifts pages towards page 1 while you read forwards. A plain pager misses NDRs.
- Idempotency keys are **tenant-wide** and silently replay the old body: the same key with a new slot returns the old booking.
- 30 calls a minute per key, counted by the TMS's clock minute, which ran 1.7 s behind my laptop.
- An address fix or a prepaid switch leaves `next_attempt` empty. The courier doesn't come back unless we also book a re-attempt.
- The TMS accepts what we must refuse ourselves: a slot that's already over, a second return, a city that doesn't match the pincode.

One call to NVIDIA's endpoint answered in 575 ms. The free tier allows 40 calls a minute for the whole account, for evaluation only. The discovery draft set the scope before any code.

### Writes exactly once

- A mock TMS reproduces the probe and can fail on purpose: 500s on reads, and writes that commit and then return 500, hang or drop the connection.
- One contract suite runs on the mock in CI and against the live sandbox: 18 of 18 on both. Its first live run failed one check, whose burst of calls straddled the TMS's minute boundary. That check now starts between :05 and :40 past the minute.
- The ledger stores the key before the call, sends again with the same key, and reads the shipment only when the retries run out. The locking tests also pass on a real Postgres 17, because PGlite proves nothing about locks.
- The key tests were checked by breaking the code on purpose: a payload-hash key, a missing verify step and a client that retries a 409 each made a test fail.
- What I got wrong first: a new decision didn't cancel an older write still pending on the same AWB, an opt-out in the same proposal was skipped after a failed write, and closing our own rate-limit minute on every 429 turned a 2 s `Retry-After` into a 58 s wait.

### The conversation agent

- A turn leases the conversation, reads the message (rules first, the model only for what the rules can't explain, after masking), checks who is in control again, checks the pincode, plans in code, then applies. A write happens only after a yes to a read-back.
- The pack's 300 sample conversations, run on four weekdays: **1200 of 1200**, 0 unsafe, rules only.
- Chaos, with 20% of reads failing and 30% of writes losing their response: **224 of 224**, no duplicate write. Seed 7 alone injected 103 failed reads and 80 lost write responses.
- The model was chosen by test: on the bake-off's 60 messages, Nemotron Super got 51 fully right and Qwen 46.
- Two bugs that would have been unsafe: a yes to "Should we stop messaging you?" didn't opt the customer out, and repeating a day we can't do booked our counter-proposal without a yes. "delivery stop karo" also opted out instead of asking whether to cancel.

### A hard set the code had never seen

- 160 conversations built from the [conversation rules](conversation-rules.md). Half A (72) is mine, with the gold written before any run. Half B (88) was written blind, from the rules alone, without the code.
- First live run, nothing tuned: **138 of 160, 3 unsafe.** That's the honest held-out figure.
- The unsafe ones were the model adding what nobody said: "keep the cash ready" read as a switch to online payment, and "my brother must have ordered it, send it" as a yes to a return. The fixes were a sharper prompt, plain words for what we had proposed, and more of those phrasings in the rules so they skip the model.
- After the fixes: **155 of 160, 0 unsafe.** Every miss was a question, never a write. With the model off, the rules alone scored 128.
- The judge got stricter too: any write right after a no, a hedge or a refusal counts as unsafe, so "0 unsafe" means no write without a yes.

### Finding NDRs and reaching customers

- A poll every 60 s reads down to the last page it already knows, the TMS webhook rings for an extra poll, and an hourly sweep reads every page.
- On a fresh tenant the first opener went out at **93 s**. The run before took 213 s: a new tenant's first poll reads 41 pages, and the openers waited behind it for budget. Openers got their own tier.
- Two app processes on one database send one opener per NDR, one reminder per conversation and one write per decision. On a real Postgres this also found two Date parameters that postgres.js 4 couldn't type.
- With the model reading every turn, the samples scored 279 of 300, with one unsafe case: in a plain opt-out the model also heard "return it". An instruction sent with an opt-out is now written only if the rules read it too.

### The console

The Queue, each conversation with a Why panel behind every write, the shipment report and Metrics. Browser tests cover the desk's whole flow, axe runs on every screen, and every Metrics figure is checked against SQL written in the test. The worst bug before it closed: the console's CSRF check also covered the eval hooks, so a plain `curl -d` got 403.

## Day 2, 23 Dec: production, then making it trustworthy

Everything ran on my laptop. The hooks had to answer on a public URL and survive the evaluators' slow turns, and every claim in the docs had to be true.

### Fly

- One Machine and Managed Postgres ($4 a month) in Singapore. The first deploy ran the migrations as the release command.
- **The idle test.** I sent nothing from 22:33 to 22:43. Afterwards: still one Machine, running, checks passing, the TMS polled 4 s before.
- **Does Fly's proxy cut a slow turn?** A request silent for 55 s got its 200, and one silent for 65 s still came through. The keep-alive stays anyway, because we can't choose the evaluators' path.
- **The hooks from outside.** `smoke`, 12 conversations in four languages each checked in the live TMS: 12 of 12. A turn forced to wait out a 429 answered after 48.6 s, as valid JSON, with one booking.
- The TMS webhook's first real event came 0.9 s after a sandbox NDR was made.
- Two captures of production logs, 527 lines, scanned clean: no pack name, phone or street, and no key.

### A wrong booking, found while writing the walkthrough

The walkthrough needed a real trace of a wrong reschedule, so I played risky phrases through the engine with the model out of calls. "kal subah nahi, shaam ko" ("tomorrow, not the morning, the evening") was read back as Thursday morning, and "haan" booked it.

- **Root cause.** The rules' best reading took the first day and slot it found, whatever stood next to them. With the model answering this can't happen, because a negation always goes to the model. With the model out, that reading was what got read back.
- **The fix.** Split the message into clauses; a clause with a "not" gives up its days and slots; read back a day or slot only if exactly one is left, and otherwise ask.
- **Tests first.** 24 phrases, 14 of which failed on the old parser, and 10 that passed and had to keep passing. The hard set caught two slips on the way.
- Told to the client, this is part 1 of `docs/walkthrough.md`.

### The hard set on the final code

NVIDIA throttled the first runs, answering 57 of 164 calls: 141 of 160, 0 unsafe, and every miss was also a miss with the model off. Once NVIDIA answered normally: **159 of 160, 0 unsafe.**

### Names in Hindi and Tamil script

Customers' names reached the model when written in Devanagari or Tamil script ("मैं राहुल वर्मा बोल रहा हूँ"). Hindi and Tamil have no capitals, and the name list is Latin. It took the afternoon and evening: each round turned up spellings the masker missed or everyday words it took for names, and each fix was checked against wide word lists. It ended with a sound key per script, Hinglish and Tanglish endings (rahulji, meenavukku) and cue phrases. What still gets through is in the README's known limits.

### The promise guard, and clean clones

- "delivery free hai", "₹100 off de dete hain" and "paisa wapas" got past the guard. It now has a strict mode for what people type and a lenient one for templates, so "Plot 12 off SV Road" can still be read back.
- Three times that day, a fresh clone with a throwaway Postgres ran every README command, from `npm ci` to the live contract suite and the probe. All passed. Checking the README also found a real bug: a blank `SESSION_SECRET` became the cookie key, and every sign-in failed with 500.

## Day 3, 24 Dec: reshaped around how people use it

The pipeline was right, but the console felt like an admin tool: a sign-in, one set of pages for everyone, and a demo page full of switches. And customers who never answer a chat still fell through to a desk that can't call everyone.

### No sign-in, three modes

- The console opens with no sign-in. Each visitor works as a desk of their own, and Home asks how you work: customer, desk team or ops head.
- Minutes after the first version went out, I found on production that a conversation taken over that morning showed its holder's work email to anyone. Fixed, with a test that failed first.
- The cost is in the README: anyone with the link can act on the live sandbox tenant.

### Customers, Telegram, and the demo page gone

- Customer mode lists everyone the bot has written to. Pick one and reply as them: their chat, their tracking page and a Telegram QR sit side by side, while the desk's screens show each message as it lands.
- With a bot token, **Start** in Telegram carries the same conversation on there. A bug found while planning the checks: a 400 from Telegram would have been retried every 2 s, for ever.
- The old demo page, with its "skip ahead" and "lose the TMS response" switches, went. Exactly once is still proven where it counts: the ledger tests, the chaos eval, and each write's key in the Why panel.
- Found while writing the demo steps: the mode lived in storage every tab shares, so a customer's tab turned into the desk's. Each tab keeps its own mode now.

### Ring Rescue: one call for the customers who don't reply

- A conversation still silent 30 minutes after its reminder now gets one phone call, between 10:00 and 19:00. It speaks the opener in the customer's language, then a keypad menu built from the chat's own slots. Only a 1 to confirm books, through the same ledger.
- **The keys that didn't arrive.** The first full call, at 19:04, played the menu, but the keys I pressed never reached us: Twilio sent empty digits, with no error. At 19:15, waiting for the menu to end and holding each key for a second worked: 1, the read-back, 1, "Booked (TMS confirmed)", in 39 s. Twilio's own India guidelines call outbound keypad tones "not guaranteed", so the runbook says what worked.
- On production, two calls: pressing 9 opted the test customer out, and 1 then 1 booked the delivery.
- So that anyone evaluating the pilot can hear a call, the Test person card takes **Your phone**. Indian mobiles only, three calls a number a day, sealed while the call runs and wiped by a database trigger when it ends.

### Metrics that move

Metrics counted only the live feed, whose sandbox customers never write back, so it sat at 0% resolved while test parcels booked on the same screen. The source filter now starts with Live and Test parcels.

## Day 4, 25 Dec: what a rescue costs

### Following the money

Ritu's line is ₹10 a rescue. Metrics said ₹234 with desk time and ₹4 without, so the bot was cheap and something else was not. I went through every rupee: who charged it, and what did it buy?

- **Takeovers nobody gave back.** Fourteen had charged 3,423 desk minutes, with about 2 minutes in all between each takeover and the last thing the desk did in it. A takeover left alone for 5 minutes now goes back to the bot. Under that rule the same fourteen would have charged 38 minutes, and the ₹234 would have been about ₹7.
- **Handing back left the customer in silence.** The reminder's clock didn't start again, and nobody answered what they had written meanwhile. The due job does both now.
- **A wrong booking, waiting to happen.** Reading that code, I saw the bot's old read-back still open after the desk had typed a question of its own. The customer's next "yes" would have booked the bot's slot. A test reproduced it, and a desk message now drops the old read-back.
- **Calls lost overnight.** The desk's turn came an hour after the reminder and cancelled a call that calling hours were holding back. The pack's failures run round the clock, so 1,207 of its 2,000 customers would never have got their call if they had stayed silent. The desk's turn waits for it now.
- **The reminder makes an offer:** "Can we come on Thu, 24 Dec, in the evening?" One "yes" books it.
- **The queue** puts customers who answered before silent ones.
- **Metrics got stricter, not kinder.** Phone minutes count in the cost now, which raises it, and Rescued also shows the count among customers who replied.
- **Nothing else moved.** I ran every eval again afterwards: samples 1200 of 1200, chaos 224 of 224, the hard set 160 of 160 with the model and 127 without it, 0 unsafe.

### What a rollout should cost

The live site can't say: sandbox customers never answer. So I worked out each step of the ladder per 1,000 failed deliveries, with every assumption written down ([unit economics](../README.md#unit-economics-what-a-rescue-costs)). One plan saves the most money, and it rescues 467 at ₹5.35 each: the bot for everyone, then the desk for whoever asks, then silent second attempts.

- **What I got wrong first.** My first forecast put the RTO rate near 22%. It treated today's 31% as if the desk achieved nothing now. Now it's a range, 21% to 27%, and the README says what has to be true for each end.
- **And in the README.** It said the pilot sees 2,000 failed deliveries a day. The pack is five days' worth, so it's 400 a day. The README had been five times too dramatic.

### Nobody answers in a sandbox

By midday the bot had written to 372 of the pilot's customers and rescued five. Nothing was wrong with the bot. In a sandbox no message reaches a phone, so about 2,000 parcels sat in the queue waiting for an answer that couldn't come. To see them rescued, something had to play the customer.

- **A script answers for them.** `npm run simulate -- --queue` takes each waiting parcel, sends the opener if nobody had, and replies with the pack's own words for that reason and language, then to whatever the bot asks, until the parcel is booked. The bot's side and the TMS bookings are the real ones. It leaves alone anyone who stopped, returned or asked for a person, and it makes no model calls.
- **Tagged, so nobody takes them for real customers.** Those conversations carry a Simulated tag, their timeline marks where the script began, and switching Simulated off in Metrics leaves them out. Home, Metrics and the queue first had a sentence about it as well. I took it out the same afternoon, because the tag says it in one word. Metrics now starts with what Home counts, over all time, so the two agree.
- **A rehearsal first.** On the mock TMS, 2,000 parcels: 2,000 booked, none twice, in 4,769 TMS calls. At 20 calls a minute that is four hours, and visitors keep the other 10.
- **What the rehearsal found.** With every parcel booked, Home took 9.5 s to load and Metrics 6.1 s, because three lookups had no index. With the indexes: 0.18 s and 0.11 s.
- **Booked, and still asking for a person.** A customer who went quiet, came back and booked stayed under "Needs a person", because nothing took the flag off. Their answer takes it off now, unless they asked for a person.
- **Every eval once more** on this code: samples 1200 of 1200, chaos 224 of 224, the hard set 127 on the rules alone. With the model it scored 159, then 160. In the miss, the rules and the model read a Tamil message differently and the second model, which settles that, timed out, so the bot asked again. 0 unsafe.
- **What the first live parcels showed.** Median time to resolve jumped from under a minute to 6 h 57 min. The bot hadn't slowed down. The script was answering test parcels from the night before, so the figure was timing how long they had sat there. Parcels the script answered no longer count in it. The bar beside it had stayed green at three times its goal, because its colour was fixed: a missed goal turns amber now. And the customer list tags the chats the script answered, as Live tracking does.
- **What the finished run showed.** Two parcels were left at the end, both cut off by my own deploys. One was stopped mid-chat, and running the script again finished it. The other was stopped between the claim and its first message, and nothing picked it up again. The code had that down as a known limit, to fix if it ever happened, so now a claim with no conversation goes back in line after ten minutes. Once that was live, the parcel went back in line by itself and was booked.
- **Two pages were wrong at this size.** Metrics rounded 99.46% to 99.5, then to 100, so 2,036 of 2,047 read as 100%. Now it says 100% only for all of them. Live tracking lists the newest 200, so 2,000 bookings had pushed out the three parcels that needed a person, and its filter said there were none. The newest behind each filter stay in the list now.

### A check that failed for the wrong reason

After the 02:03 deploy, T31 said the TMS wasn't rescheduled. The ledger said otherwise: the write was done, on its second attempt after the 429, and the TMS's own answer carried the new date. The check's one read-back had come back without a shipment in it, most likely one of the TMS's 500s. The check now retries a 5xx, as the app does, and reports a failed read as a failed read. The rerun passed.

## Still open

- Native readers for the Hindi and Tamil templates (`docs/templates-review.md`), and native ears for the call voices.
- Each brand's desk contact text. Until then: "reply HELP and our team will talk to you".
- For the client, beside the questions in `docs/discovery.md`: should Hindi-preferred customers in Delhi, Mumbai and Jaipur get a Hinglish opener? Is a reminder on the morning of the re-attempt wanted?
- Telephony: upgrade the Twilio account so any Indian mobile rings, or keep verifying each tester's number.
