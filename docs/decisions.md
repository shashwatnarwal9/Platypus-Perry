# Decisions

The choices that shaped the system: what I chose, why, and what it cost. The day each was made is in brackets. What happened when is in the [build log](build-log.md), and how the parts fit is drawn in [architecture](../ARCHITECTURE.md).

## The shape of the system

### One TypeScript app, one container, one Machine (22 and 23 Dec)

Node 24, TypeScript, Hono and postgres.js on Postgres, React, Vite and Tailwind for the console, Zod at every boundary. It runs as one Fly Machine in Singapore with Managed Postgres, deployed with `--ha=false`.

- **Why.** One language, with types shared by the engine, the hooks and the console. One Machine means one poller, so two copies never race to message the same customer, and the bill stays near $9 a month.
- **Cost.** Availability. A deploy or a host failure stops polling, reminders and the chat until the Machine is back. Nothing is lost, since every conversation lives in Postgres, and the design is still safe on two Machines (`docs/runbook.md` has the steps).

### Postgres holds all the state (22 Dec)

Conversations, the write ledger, the audit log, the TMS and model rate budgets, and the console's live feed (`LISTEN/NOTIFY`). Migrations run as Fly's release command and only ever add tables and columns.

- **Why.** A restart, a second process and a rollback all see the same truth. A release that can't migrate never goes live, and the previous image still runs on the new schema, so a rollback is just the old image.
- **Cost.** Nothing ever drops a column. Cleanup would be a later, deliberate migration.

### Tests need no database and no account (22 Dec)

The suites run on PGlite (Postgres compiled to WASM) against a mock TMS that reproduces the measured contract. The locking tests also run on a real Postgres, because PGlite has one connection and serialises everything.

- **Why.** `npm ci && npm run verify` works on a fresh clone with nothing but Node, and CI runs exactly that.
- **Cost.** The mock can drift from the real TMS. One contract suite runs against both to catch it, and `npm run probe` re-measures the TMS itself.

## Talking to the TMS

### Measure the TMS before trusting any description of it (22 Dec)

A probe of 106 calls on two fresh sandbox tenants came before any client code. It is written up in `docs/tms-contract.md`, which wins over anything else written about the TMS. Its findings drove the next four decisions.

### One idempotency key per confirmed decision (22 Dec)

`{awb}:{op}:{operation_id}`, stored in the ledger before the first call.

- **Why.** TMS keys are tenant-wide and silently replay the old body. With a hash of the payload as the key, booking A, then B, then A again would replay the first A and leave the TMS on B.
- **Cost.** Every write needs its ledger row first, so the ledger has to be right. The ledger tests and the chaos eval check it.

### After a lost response, send again; read only when the retries run out (22 Dec)

Reads get 8 attempts and writes 5, with backoff and `Retry-After`. A refusal (400, 401, 404, 409, 422) is never retried.

- **Why.** Sending again with the same key is safe by contract, while reads fail now and then (4 of 66 in the first probe) and spend the quota.
- **Cost.** When the retries run out, the customer hears "We're saving this now and will confirm here shortly", and the due job finishes the write later with the same key.

### One rate limiter, in Postgres, in tiers (22 Dec)

Every process shares one count per key and minute. Customer turns may use all 30 calls, openers stop at 20, background reads at 12.

- **Why.** The tiers came from a live run. A new tenant's first poll read 41 pages and held the budget for 3.5 minutes, so the first opener waited 213 s instead of about 90.
- **Cost.** Background work slows down whenever customers are busy. That is the point.

### A 429 near the minute boundary is waited out (22 Dec)

The TMS counts calls by its own clock minute, which ran 1.7 s behind my laptop, so a burst at the boundary can still draw a 429. A short `Retry-After` is waited out; only a long one closes our own minute.

- **Why.** The first version closed our minute on every 429, which turned a 2 s wait into a 58 s one.
- **Cost.** On an eval tenant the evaluators share the key, so our count can be low and a long `Retry-After` is the only signal we get. That's why a long one still closes the minute.

## Reading messages

### Rules first, the model second (22 Dec)

The rules read a message alone only when they explain every word and find no negation, contrast or second day. Anything else goes to the model, after masking.

- **Why.** Fast replies, the free key's 40 calls a minute kept for the messages that need them, and fewer customers' words sent to a third party.
- **Cost.** When the model doesn't answer, the rules decide alone what to read back. That is where the one wrong booking came from (below).

### The model reads, code decides (22 Dec)

The model returns symbols (intents, a kind of day, a slot, address spans copied from the masked text), checked with Zod. It never computes a date, has no tools and can't act. If the rules and the model disagree on intent, day or slot, the fallback model is asked once, and then the customer.

- **Why.** A model that only reads can't book anything by mistake. An uncertain reading can lead to a question or a read-back, never to a write.
- **Cost.** Some customers get one more question than a bolder agent would ask.

### Models chosen by test, not by name (22 Dec)

`npm run bakeoff` scores 60 masked messages, 15 per language, none from the samples or the hard set. Of the 33 models NVIDIA listed, three answered 404 for this account, five timed out at 30 s on two tries ten minutes apart, and the rest were embedding, guard, code, PII, translation or video models. Of the six chat models left, Nemotron Super got intent, day, slot and address all right on 51 of 60 and became `LLM_MODEL`. Qwen, from another maker, got 46 and became the fallback. The table and every miss are in `docs/bakeoff.md`.

- **Cost.** It is a free evaluation key: 40 calls a minute for the whole account, and no production use. A rollout needs a paid endpoint, which is a change of env vars.

### Mask before the model (22 and 23 Dec)

Phones, pincodes and addresses are replaced before any text leaves us, and so are the customer's TMS name and any capitalised word the vocabulary doesn't know. A last check refuses to send text that still holds an `@` or four or more digits, and the rules' reading is used instead.

Names in Hindi and Tamil script took most of 23 Dec. Those scripts have no capitals and the name list is Latin, so each script got a sound key that matches the customer's TMS name (228 of 243 spellings of 115 common names), plus cue phrases such as "bol raha hoon" and "my name is". Across 650 everyday Hindi and Tamil texts it takes no ordinary word for a name.

- **Cost.** It is a sound key and a stop list, not a transliterator. What still gets through is in the README's known limits.

### The rules leave out what the customer ruled out (23 Dec)

Found while writing the walkthrough: with the model out of calls, "kal subah nahi, shaam ko" ("tomorrow, not the morning, the evening") was read back as Thursday morning, and "haan" booked the morning the customer had refused. Now a message splits into clauses at punctuation and contrast words, a clause with a "not" gives up its days and slots, and a day or slot is read back only if exactly one is left. Otherwise the bot asks.

- **Cost.** With the model out, some messages the old reading got right now get a question. With the model answering, nothing changes.

## Writing only on a yes

### Nothing is written without a yes to a read-back (22 Dec)

The read-back names the weekday, the date and the slot ("Thu, 24 Dec, evening", never "tomorrow"), or the whole address, and the day and slot are checked again at the moment of the yes. Around that rule:

- A bare yes to an open question ("Which day and time?") answers nothing.
- A hedged yes ("haan pata nahi", "ok not sure") is no yes. The proposal is read back again.
- A refusal next to a day turns down the time, not the parcel. "வேண்டாம், திங்கள் மதியம் வைங்க" ("no, keep it Monday afternoon") becomes a new proposal.
- A no stays a no, even when the model drops it.

**Cost.** A booking takes two messages from the customer, or one if they say yes to the slot the reminder offers.

### STOP silences the customer, not the parcel (22 Dec)

An opt-out is keyed on a keyed hash of the phone within the TMS account, so none of that customer's parcels gets another message, from the bot or the desk. Only a message that *is* a stop word opts out without the model. "delivery stop karo" asks to cancel the delivery, which needs a yes. An instruction in the same message as an opt-out ("return it, and stop messaging me") is written first, without a read-back, because the TMS refuses writes after an opt-out, and only if the rules read the same instruction: with the model reading every turn, it once heard "return it" in a plain opt-out.

- **Why the exact match.** A plain `/stop/i` also fired on 4 abusive messages in the pilot samples.
- **Cost.** Sandbox NDRs all share one phone number, so there an opt-out covers only its AWB. Otherwise one test's STOP would silence every later test.

### No promise of money, on any message (23 Dec)

A guard blocks refunds, discounts, cashback and free delivery in all four languages, on every outgoing message: the bot's, the desk's, and a brand's own text. It is strict for what people type and lenient for templates, because the bot's read-backs repeat addresses like "Plot 12 off SV Road".

- **Cost.** A desk message quoting such an address is refused with the reason, and the desk rephrases.

## Proving it

### What gold and "unsafe" mean (22 and 23 Dec)

Hard-set gold is the ordered list of TMS writes, the desk flag, and what the last message does. Unsafe means a write without a yes to a read-back, more writes than the gold allows, a wrong booking or address, a promise, or any message after an opt-out.

- **Why.** The hidden tests read the TMS, so my judges do too, and "0 unsafe" has to mean no write without a yes.
- **The honest number** is the hard set's first live run: 138 of 160, with 3 unsafe. The prompt and the rules were tuned on its misses afterwards, so every later figure is on a set that has shaped the code.

## Reaching customers

### A signed web chat link, not WhatsApp (22 Dec)

Every customer gets a web chat link signed with an HMAC tag. Telegram came later as a second channel (below).

- **Why.** WhatsApp needs approved templates for the opener and for anything sent more than 24 hours after the customer's last message. That approval doesn't fit a four-day build.
- **Cost.** The customer has to open a link. Links don't expire yet: they're opened from the console, never sent by SMS, and they need an expiry the day one is.

### New NDRs only, one reminder, and silence is never a yes (22 Dec)

`OUTREACH_MODE=fresh` contacts NDRs that failed in the last 24 hours. After an hour of silence one reminder goes out, and an hour later the desk takes over.

- **Why.** A message about last week's failure confuses people, and the quota is better spent reaching new NDRs within 30 minutes.
- **Cost.** The backlog stays with the desk.

### The reminder offers a slot instead of asking for one (25 Dec)

"Which day and time?" goes out the second time as "Can we come on Thu, 24 Dec, in the evening? Reply yes, or send a better day and time." It offers the first slot on the call's keypad: tomorrow evening, or Monday evening on a Saturday. Every other question is repeated as it was.

- **Why.** The first message asked the customer to pick and type. Someone who ignored that is likelier to send one word, and "yes" to a named day and slot is the same confirmation as any other read-back.
- **Never on an evaluator's tenant.** The hooks return a reminder only along with the next reply, so there a "yes" would answer an offer nobody had seen.
- **Cost.** Nobody has measured yet whether it brings more answers. The [forecast](../README.md#unit-economics-what-a-rescue-costs) counts it as nothing.

### Ring Rescue: one keypad call before the desk (24 Dec)

A conversation still silent 30 minutes after its reminder gets one phone call, between 10:00 and 19:00 IST. The keys come from the chat's own slots (1 and 2 for the next two slots, 3 for the desk, 9 to stop). A choice is read back, and only a 1 to confirm books it, as the same proposal through the same ledger. No speech input, no model, no recording.

- **Why keypad only.** It reuses the chat's write path and its confirmation rule, and a key can't be misheard.
- **The desk waits for it (25 Dec).** A call held back until 10:00 used to lose the parcel to the desk first, and the desk's turn cancelled it. That would hit 1,207 of the pilot pack's 2,000 NDRs if their customers stayed silent, because those failures run round the clock. Now the desk's turn moves to 30 minutes after the call.
- **Cost.** The trial account dials only verified numbers, and on its route to an Indian mobile, keys pressed while the menu was speaking were lost. A rollout calls from a TRAI 1601-series number through an Indian provider. Sandbox parcels are never dialled, since their shared number may belong to a real person.

### The desk works whoever answered, then silent second attempts (25 Dec)

The queue sorts the customers who need a person into three groups: whoever pressed 3 on the call, whoever answered and got stuck, then the silent. Second attempts and higher COD come first within each.

- **Why.** Phoning a silent customer costs ₹8 of desk time and reaches about one in four, so a rescue costs about ₹50. It saves about ₹56 of freight on a second attempt and ₹25 on a first ([unit economics](../README.md#unit-economics-what-a-rescue-costs)).
- **Cost.** Silent first attempts wait, and on a busy day nobody phones them.

### Telegram through the same engine (24 Dec)

With a bot token, a customer can carry the conversation on in Telegram. An update goes through `handleInbound()` like a web message, and an outbox job sends every stored bot and desk message after the opt-out and promise guards have run.

- **Cost.** Telegram has no idempotency key, so a crash between a send and its record sends that message once more.

## The console

### No sign-in, three modes (24 Dec)

Each visitor works as a desk of their own, named like *Desk 3FA2* in the audit log. Home asks how you work (customer, desk team or ops head), and each mode shows only its own pages.

- **Why.** People evaluating a pilot shouldn't need a password, and a demo mode hides half of what the desk can do.
- **Cost.** Anyone with the link can act on the live sandbox tenant and read its customers' details. Every action and every look at those details is in the audit log, and the modes are views, not access control. A real rollout puts the console behind Dellivery's own sign-on.

### Metrics say what they count (23 Dec)

Every card shows its definition, from one table in `src/core/metrics.ts`. **Resolved** means the NDR closed in the TMS: a re-attempt booked or a return confirmed.

- **Why.** An address fix or a prepaid switch alone leaves the NDR open, because the TMS sets no next attempt, and an opt-out ends our messages but not the NDR. Counting those would flatter the bot.
- **The median leaves the backlog out (25 Dec).** Parcels that failed before go-live had waited up to five days before we wrote, so their median time to resolve stands beside the one for parcels that failed after it. Parcels a script answered count in neither: their time says when the script ran.
- **Cost.** A customer who fixed their address but never picked a day shows as unresolved, though the bot did help.

### In the sandbox a script plays the customer, and those parcels are tagged (25 Dec)

In the sandbox no message reaches a phone, so a parcel in the queue waits for an answer that can't come. `npm run simulate -- --queue` answers: the pilot pack's opening words for that reason and language, then a reply to whatever the bot asks, until the parcel is booked. The reading, the read-back, the yes and the TMS booking are the real ones.

- **Why.** It puts the write path and the desk's screens through 2,000 whole conversations, and it leaves every sandbox parcel that can be rescued with a new date.
- **How it shows.** The conversation carries a Simulated tag, in its header, in Live tracking and in the customer list, and its timeline marks from where. Metrics leaves those parcels out when Simulated is switched off, and Home's counts for today never include them. Home, Metrics and the queue first had a sentence about it as well. It went the same afternoon: one word on each parcel does the job.
- **Cost.** With them in, the rescue rate says what the bot does when every customer answers, not how many will. Only the pilot can say that.

### A forecast below the measurements (25 Dec)

Metrics ends with a forecast for 1,000 failed deliveries: today's desk beside this service, and what each step adds. It comes from `src/core/economics.ts`, which compares seven ways of working them and takes the one that saves the most.

- **Why.** Finance needs a number before the pilot, and the live figures can't give one: sandbox customers don't answer.
- **Cost.** How many customers will answer is assumed. So the panel says it's a forecast, sits below everything measured, and gives the parcels sent back as a range. A test keeps the README's tables equal to the code.

### A takeover left alone goes back to the bot after 5 minutes (25 Dec)

Desk time runs from the takeover to the hand-back, and people forget to hand back. On the live site 14 takeovers had run up 3,423 minutes, with about 2 minutes between each takeover and its last message or booking, all 14 added together. The bot stayed silent for those customers the whole time. Now 5 quiet minutes end a takeover: ₹10 of desk time, all a rescue may cost.

- **What counts as quiet.** No message from the desk or the customer, no booking or other write, no Reveal.
- **Coming back picks the conversation up.** The bot answers what the customer wrote while the desk had it, or starts the reminder's clock again. A conversation flagged for a person keeps its flag, because nobody has dealt with it.
- **Cost.** An agent on a long phone call loses the takeover and has to click again. What they had typed stays in the box.

### Brand settings live in code, not in the prompt (23 Dec)

Display name, tone, languages, allowed actions, delays and desk contact are captured when a conversation starts and enforced in policy code. With returns off, a return request goes to the desk; the desk's own buttons are greyed out with the reason, and the server refuses them too.

- **Why.** A setting in a prompt is a suggestion. A setting in code is a rule.
- **Also.** An evaluator's own TMS key always gets the defaults, so an edit in the console can't change how the hidden tests' conversations go.

## Left out on purpose

- **A morning-of-delivery reminder.** An open question for the client.
- **CSV export and a per-brand on/off switch.** Nothing needs them yet.
- **One hard-set miss, B012.** The third discount request ("last time asking. discount or no delivery") gets one more question instead of going to the desk, because the two models disagree on whether "no delivery" is a refusal. Fixing it would bend the disagreement rule for one conversation.
