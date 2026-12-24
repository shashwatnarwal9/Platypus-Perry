# Dellivery NDR Rescue

When a courier can't deliver a parcel, the TMS raises a non-delivery report (NDR). This service messages the customer within minutes, in their own language, finds out what went wrong, writes the fix to the TMS once the customer says yes, and hands the hard cases to the desk. It was built for Dellivery's pilot: 2,000 NDRs a day, a 31% return rate, and a 40-person desk that can't call everyone.

**Live:** `https://dellivery-ndr-rescue.fly.dev`, one Machine in Singapore. On Home you pick how you work: customer, desk team or ops head. Nobody signs in.

## What it does

- **Finds every new NDR.** It polls the TMS every minute, the TMS webhook rings for an extra poll, and an hourly sweep of every page catches anything missed. Openers go out every 30 seconds; the goal is every customer contacted within 30 minutes of the failed attempt.
- **Talks in English, Hinglish, Hindi and Tamil.** Replies come back in Latin, Devanagari or Tamil script, matching how the customer wrote. Rules read each message first. An LLM reads the messages the rules can't, and only after masking: phones, addresses and the customer's name are replaced first (one known limit, below).
- **Code decides, not the model.** One question at a time, a read-back of the booking, and a TMS write only after the customer says yes. A bare "yes" never books anything that wasn't read back.
- **Writes exactly once.** Every decision has its own idempotency key and goes through a write ledger. That holds through retries, a dropped response, a restart or two Machines.
- **Checks the pincode first.** The TMS confirms a new pincode is valid and serviceable before any address is proposed (bonus).
- **Replies in Hindi and Tamil script.** All the customer-facing templates exist in Devanagari and Tamil script, not only in transliteration (bonus).
- **Web chat or Telegram.** Every customer gets a signed web chat link. The Customers page also shows a QR for the Telegram bot: press **Start** there and the same conversation carries on in Telegram, the desk's messages included. The Queue filters by channel.
- **Calls the ones who don't reply (Ring Rescue).** A conversation still silent 30 minutes after its reminder gets one phone call, between 10:00 and 19:00 IST. The call speaks the opener in the customer's language, then offers a keypad menu from the chat's own slots: 1 and 2 for the next two, 3 for the desk, 9 to stop. A choice is read back, and only a 1 to confirm books it, through the chat's proposal and write ledger. No answer, busy or a hang-up hands the conversation to the desk. The desk follows each call live on **Ring Rescue**. No speech input, no model and no recording on the call.
- **Be any customer.** In customer mode, the Customers page lists everyone in the queue the bot has written to. Pick one and reply as them: their chat, their tracking page and the Telegram QR sit side by side, and the desk's conversation, the timeline, the queue and Live tracking show each message as it lands.
- **Keeps the desk in charge.** A live queue, each conversation with a **Why** panel for every write, takeover, metrics, and per-brand settings.
- **Stays safe.** It never promises refunds, discounts or free delivery (a guard checks every outgoing message). `STOP` silences the customer, not just the parcel: an opt-out is keyed on their phone number within the TMS account, so none of their parcels gets another message, from the bot or the desk. Sandbox NDRs (AWBs like `DLVS1A2B3C4D`) all share one phone number, so there an opt-out covers only that AWB; otherwise one test's STOP would silence every later test.

## Demo, in five minutes

1. Open the home page. Under **Choose how you work** are three modes, and each shows only its own pages: the **customer** gets the Customers page, to reply as anyone in the queue or as a test parcel, the **desk team** gets Queue and Live tracking, and the **ops head** gets Metrics, Live tracking and Brands. Home is the first tab on every page, to switch. Choose **Start as a customer**.
2. **A test parcel in Tamil.** Under **Or a test parcel**, pick *Not reachable* and *Tamil*, then **Make a test parcel**. In the phone, reply `நாளை மாலை` ("tomorrow evening"). The bot reads the day and slot back in Tamil. Reply `ஆம்` ("yes"), and the tracking card beside the phone shows the new time, booked in the TMS. The same works in Hindi: `कल शाम को भेज दीजिए`, then `हाँ`.
3. **The pincode check.** Make another test parcel with *Address issue* and *English*. Reply `Flat 12, Lake View Apartments, near Shiv temple, 400001`. The TMS says it doesn't deliver to 400001, so the bot keeps the rest and asks for the pincode. Reply `400013`, then `yes`: the address is updated in the TMS.
4. **Anyone in the queue.** Pick anyone under **Customers in the queue** and reply in the phone as them. In another tab, as the desk team, open the same AWB from the **Queue**: each message shows there as it lands, with its timeline note, and the customer's tracking card moves when the booking lands. To carry on from your own phone, scan **Continue on Telegram** and press **Start**: the bot's last message arrives in Telegram, and what you reply there shows in the phone, the tracking card and the desk's timeline. Each tab keeps its own mode.
5. **The desk team and the ops head.** On Home, **Start as the desk team**. **Queue** lists the conversations, most urgent first; open one to see the Why panel behind each write, with the idempotency key that keeps it to one TMS write. That a write lands exactly once even when the TMS's answer is lost is the chaos eval's result in `docs/eval-report.md`: 224 of 224, with 30% of the answers lost and one TMS event per write; each booking's Why panel shows its key. **Live tracking** shows each open shipment's tracker, the count at each stage, and the latest events, updated as they happen. Then, on Home, **Start as the ops head**: **Metrics** shows each figure with its count, from the live feed and the test parcels (Simulated and Eval when picked), the calls among them, each shipment in **Live tracking** opens its report with the customer's name, phone and address, and **Brands** shows each brand's settings, with opener previews in four languages.

6. **Ring Rescue.** As the desk team, open **Ring Rescue**. It shows the day's calls, the calling hours and the call queue: how long each customer has been silent, and when their call is due. Sandbox parcels are never dialled, since the sandbox's shared number may belong to a real person, so they stay queued as *Sandbox: not dialled*. **Add a test person** makes a test parcel in Hindi whose call goes to the number typed in **Your phone**, once you tick that it is yours, or to the test phone when that is empty. Either shows masked. With **Fast timing** on, the reminder comes 30 s after the opener and the call 30 s after the reminder. **Call at** picks a time instead, and **Call now** places the call at once. Pick the test person to follow the call: the timer, the keys pressed, and each step from Queued to Booked (TMS confirmed). On the trial account only verified numbers ring (Known limits).

Nobody signs in. Whoever opens the console works as a desk of their own, named like *Desk 3FA2* in the audit log, and can do everything their mode's pages offer: live and test conversations, takeover, replies, booking, address fixes, prepaid, return, opt-out and brand settings, each through the bot's own write path. The modes choose the pages; the server doesn't check them. The report shows the customer's name, phone and address when it opens. The queue and the conversation mask them, and **Reveal** on the conversation shows them. Each look is in the audit log. Any desk can hand a conversation back to the bot, so a hold never outlives the browser that took it. The **eval conversations** never show on the console: automated tests run there, and a takeover would stop the bot in the middle of one. Their figures are in the ops head's Metrics.

| Customers | Queue |
|---|---|
| ![Customers](docs/design/app/customers-1440.png) | ![Queue](docs/design/app/queue-1440.png) |
| **Conversation, desk in control** | **Live tracking** |
| ![Conversation](docs/design/app/conversation-desk-1440.png) | ![Live tracking](docs/design/app/live-1440.png) |
| **Metrics** | **Brands** |
| ![Metrics](docs/design/app/metrics-1440.png) | ![Brands](docs/design/app/brands-1440.png) |
| **Shipment report** | **Home** |
| ![Shipment report](docs/design/app/report-1440.png) | ![Home](docs/design/app/home-1440.png) |
| **The tracking page** | |
| ![Tracking page](docs/design/app/track-360.png) | |

## How it fits together

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -->|"poll 60 s, webhook, hourly sweep"| Feed[Feed and outreach]
  Feed -->|opener| Engine
  Customer([Customer, web chat or Telegram]) <--> Engine
  Hooks([Eval hooks]) <--> Engine
  Engine -->|masked text only| LLM[LLM reads]
  Engine --> Policy[Policy code decides]
  Policy --> Ledger[Write ledger: one key per decision]
  Ledger -->|"retries, 30 calls a minute"| TMS
  Engine --> PG[(Postgres)]
  Ledger --> PG
  PG -->|LISTEN/NOTIFY| Console[Ops console]
  Console -->|desk actions, same checks| Ledger
```

- **One engine for every channel.** `startConversation()` and `handleInbound()` in `src/server/engine.ts` are the only ways in. The eval hooks, the web chat, Telegram, the Customers page's test parcels and `npm run simulate` all use them. Telegram's messages come in through a webhook, and an outbox job sends the bot's and the desk's replies there (`src/server/telegram.ts`).
- **A turn:** lease the conversation, read the message (rules, then the LLM), check control again, check the pincode, plan, then apply. Applying means one reply, or a proposal. A write happens only after a yes.
- **Postgres holds the state.** It keeps the conversations, the ledger, the audit log, the TMS and LLM rate budgets (shared by every process), and the console's live feed (`LISTEN/NOTIFY`).
- **Stack:** Node 24, TypeScript, Hono, postgres.js and Drizzle on Postgres; React 19, Vite and Tailwind for the console. Set up for one Fly Machine in Singapore with Fly Managed Postgres (`fly.toml`, `Dockerfile`).
- **Layout:** `src/core` is the rules, the parser and the views, with no I/O. `src/server` is the app, its jobs and the TMS client; `src/web` is the pages, with their own `vite.config.ts` and `tsconfig.json`. `test/` holds the unit, integration, contract, browser and eval suites and the mock TMS, `scripts/` the checks against the live services, `drizzle/` the migrations (a new one: `npx drizzle-kit generate --config drizzle/drizzle.config.ts`). The root keeps only what npm, Git, Docker, Fly, TypeScript, Vitest, Playwright and Biome look for there.

## Run it

Tests and the build need nothing but Node 24: the tests use PGlite and a mock TMS, so no database, key or account.

```sh
git clone https://github.com/shashwatnarwal9/platypus-perry.git && cd platypus-perry
npm ci
npx playwright install chromium   # once, for the browser tests
npm run verify                    # lint, typechecks, every test, the build, the browser tests
```

To run the app, you need a Postgres database and a sandbox TMS key:

```sh
cp .env.example .env    # then fill in DATABASE_URL, APP_ENCRYPTION_KEY, TMS_API_KEY, SESSION_SECRET
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"    # a random value for each secret
curl -s -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'content-type: application/json' -d '{"name":"my-dellivery"}'    # a sandbox TMS key: "api_key"
npm run migrate         # the database tables
npm run build           # the console's pages, served by the app
npm run dev             # http://localhost:8080
npm run simulate        # optional: 10 sample conversations, so the console has something to show
```

Other commands:

| Command | What it does |
|---|---|
| `npm run verify:fast` | Typechecks, unit and component tests (seconds) |
| `npm run eval -- samples` | The pack's 300 sample conversations on four weekdays, in process; writes `docs/eval-report.md`. Also `chaos` and `hard`. With `LLM_API_KEY` set, the model reads too |
| `npm run simulate -- --count 4` | Sample conversations through the real pipeline, tagged `simulated`, at background priority |
| `npm run test:contract -- --live` | The TMS contract suite against the live sandbox (the same suite runs on the mock in CI) |
| `npm run probe` | Re-measures the live TMS (`docs/tms-contract.md`). Makes 2 sandbox tenants, about 5 minutes |
| `npm run fetch-pack` | Downloads the pilot pack into git-ignored `data/pack/` |
| `npm run templates-review` | Writes `docs/templates-review.md`, every customer message in every language, for native readers |
| `npm run smoke -- --url <site>` | 12 conversations in four languages through a deployed site's eval hooks, each checked in the live sandbox TMS |
| `node scripts/t31.mjs --url <site>` | T31: uses up a sandbox key's minute, then confirms, so the turn waits out a 429 behind the keep-alive; checks the JSON and the TMS |
| `node scripts/fly-uptime.mjs [since]` | The 24-hour uptime check: the uptime from `/api/health`, and, inside the Machine, the live key's TMS calls since `since`, with no gap over two minutes allowed |
| `node scripts/scan-logs.mjs <log file> data/pack/ndr_events.jsonl` | Scans production logs captured with `fly logs` for the pack's names, phones and streets, sandbox names, smoke's phrases and keys; prints counts only |

Deploying: `docs/runbook.md` (Deploy) and `fly.toml`. Secrets go in with `node --env-file=.env scripts/fly-secrets.mjs`.

## Settings

| Variable | Needed | What it does |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres. On Fly, `fly mpg attach` sets it |
| `APP_ENCRYPTION_KEY` | Yes | 32 or more random characters. Encrypts TMS keys at rest and keys the hashes of phones, AWBs and TMS keys |
| `TMS_API_KEY` | For the console | The console's own sandbox TMS account: the feed, outreach, test parcels, Brands, `npm run simulate` |
| `SESSION_SECRET` | For the console | 32 or more random characters that sign the session cookie, which names each visitor's desk. Without it, desk names change at each restart |
| `EVAL_HOOKS_ENABLED` | For the hooks | `true` turns on the two eval hooks (on in `fly.toml`) |
| `WEBHOOK_SECRET` | No | The TMS webhook's secret path segment: `/api/tms/webhook/<secret>`. Without it, polling alone finds NDRs |
| `OUTREACH_MODE` | No | `fresh` (default: NDRs that failed in the last 24 hours), `all` or `off` |
| `GO_LIVE_AT` | No | ISO time. "Contacted within 30 min" counts only NDRs that failed after it |
| `TELEGRAM_BOT_TOKEN` | No | The Telegram bot, from @BotFather. With it, the Customers page shows a QR that carries the conversation on in Telegram. On Fly the app points the bot's webhook at itself; anywhere else it only checks the token |
| `USD_INR` | No | Rupees per dollar for the paid LLM figure in "Cost per rescued" and the eval report. Default 92.35 |
| `LLM_API_KEY`, `LLM_MODEL` | No | The model that reads what the rules can't. Without them, the rules carry every conversation |
| `LLM_BASE_URL` | No | Default: NVIDIA's OpenAI-compatible endpoint |
| `LLM_JSON_MODE`, `LLM_EXTRA`, `LLM_FALLBACK_MODEL`, `LLM_FALLBACK_JSON_MODE`, `LLM_FALLBACK_EXTRA` | No | Set in `fly.toml` from the bake-off (`docs/bakeoff.md`) |
| `LLM_RPM` | No | Model calls a minute, counted in Postgres across every process. Default 36 (the free key allows 40 for the whole account) |
| `LLM_TIMEOUT_MS` | No | Default 12000 |
| `REMINDER_AFTER_MIN`, `HANDOFF_AFTER_MIN` | No | No reply: one reminder after 60 min, then the desk 60 min later. Each brand can set its own |
| `RTO_UNDO_MIN` | No | How long a customer can undo a return. Default 30 |
| `TURN_BUDGET_MS` | No | One turn's time limit, TMS retries included. Default 55000 |
| `TMS_BASE_URL` | No | Default: `https://d2fx6o52qv8n2b.cloudfront.net` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | For calls | Ring Rescue's Twilio account. Without them, Ring Rescue says calls are off. The auth token also checks every request Twilio signs |
| `TWILIO_FROM_NUMBER` | For calls | The number the calls come from |
| `VOICE_TEST_TO` | For calls | The test person's phone, as +91 and ten digits. Read when a call is placed, shown masked, never stored |
| `VOICE_ALLOWED_NUMBERS` | No | The only numbers dialled, comma-separated, besides one a tester types in for their own test call. Default: `VOICE_TEST_TO` alone |
| `VOICE_PUBLIC_URL` | No | Where Twilio reaches the app. Default: the Fly app's own address |
| `VOICE_TRIAL_UNSIGNED` | No | `true` on a Twilio trial account, whose TwiML fetches come unsigned (`docs/runbook.md`) |
| `PORT`, `LOG` | No | Default 8080. `LOG=off` silences the JSON logs |

## The eval hooks

On when `EVAL_HOOKS_ENABLED=true`. Each call reads the TMS with the key it's given, so every evaluator works in their own tenant.

```sh
BASE=https://dellivery-ndr-rescue.fly.dev    # or http://localhost:8080
KEY=...    # a sandbox TMS key: POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants {"name": "..."}
AWB=$(curl -s "https://d2fx6o52qv8n2b.cloudfront.net/v1/ndr?status=open&page=1" -H "authorization: Bearer $KEY" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data[0].awb))')

curl -s -X POST "$BASE/api/eval/conversations" -H 'content-type: application/json' \
  -d "{\"awb\":\"$AWB\",\"tms_api_key\":\"$KEY\"}"
# {"conversation_id":"...","messages":[{"text":"Hi ..., this is about your ... order ..."}]}

curl -s -X POST "$BASE/api/eval/conversations/<conversation_id>/messages" -H 'content-type: application/json' \
  -d '{"text":"kal shaam ko bhej do"}'
# {"messages":[{"text":"Theek hai. Delivery ... ko ... mein hogi. Sahi hai?"}]}
```

## Tests and evals

- **633 tests in 39 files**, plus **24 Playwright tests**. T01 to T34 are the must-pass cases written down before any code; each test's name starts with its number. They cover unit logic, the engine on PGlite against the mock TMS, Telegram against a fake Telegram API (the secret header, linking, the outbox, a blocked bot), Ring Rescue against a mock telephony provider (when a call happens, each key, replayed callbacks, a tester's own number sealed and wiped), the console's components, the desk flow in Chromium with no sign-in, the three modes (each mode's tabs, a page from another mode offering the switch), the Customers page (a reply as the customer reaching the desk's conversation open in another tab, the customer's tracking moving as the booking lands, and a test parcel in the reason and language picked), the report showing the customer's details, axe on every screen, no sideways scrolling at 1280 × 720 or on a phone, the timeline's own scroll box, pages that keep what was typed and picked when you switch, and a Queue tab that goes back to the conversation you left. CI runs `npm run verify` on every push (`.github/workflows/ci.yml`).
- **The mock TMS** (`test/mock-tms/server.ts`) reproduces the measured contract: last-page appends, shifting pages, the 50 cap, clock-minute limits, tenant-wide keys that silently replay an old body, 409 after an opt-out. It can also fail reads with 500s and make writes that commit and then return 500, hang or drop. One contract suite runs on it in CI and against the live sandbox.
- **On the public URL** (24 Dec, after the last deploy): `smoke` 12 of 12 in four languages, hook latency p50 279 ms. T31: a turn that waited out a 429 answered valid JSON after 48.6 s, and the TMS shows one booking. A request silent for 65 s still came through Fly's proxy (`docs/decisions.md`).

| Eval (`docs/eval-report.md`) | Result |
|---|---|
| The pack's 300 sample conversations on four weekdays, rules only | **1200 of 1200**, 0 unsafe |
| Chaos: 20% of reads fail, 30% of writes lose their response | **224 of 224**, 0 unsafe, exactly one TMS event per write |
| Hard set: 160 conversations written from the brief's hard cases, half of them written blind, without the code | With the model answering: **155 of 160**, 0 unsafe (22 Dec). On the final code, NVIDIA's free tier answered only 57 of 164 calls: **141 of 160**, 0 unsafe. Every one of those misses also misses with the model off (126 of 160, 0 unsafe). Each miss has its transcript in the report |
| Samples with the model reading every turn | 279 of 300; the one unsafe case was fixed (`6f83fea`) |

**₹ per rescue.** The Metrics page divides the cost (LLM, messages, desk time) by rescued shipments, with and without desk time, next to the ₹10 line and an RTO's ₹150 to ₹200. The LLM is ₹0 on the free key, so it also shows the cost at a paid price worked out from logged tokens. Formulas are in `src/core/metrics.ts`.

## Where to look

| Scoring area | What shows it |
|---|---|
| Conversation agent (20) | Rules reader `src/core/parse.ts`, model reader `src/server/llm.ts`, policy `src/core/policy.ts`, templates `src/core/templates.ts`, turn `src/server/engine.ts`. Tests: `test/integration/agent.test.ts`, `test/integration/samples.test.ts`, `test/eval/hard.ts`; results in `docs/eval-report.md`. Telegram: `src/server/telegram.ts`, `test/integration/telegram.test.ts` |
| TMS integration (15) | `src/server/tms.ts` (retries, `Retry-After`, deadlines), `src/server/rate.ts` (Postgres rate tiers), `src/server/feed.ts` (pagination that survives appends and shifts, webhook, sweep). `test/integration/tms-client.test.ts` (T01, T07, T08), `rate.test.ts` (the rate tiers), `feed.test.ts` (T13, T14), `test/contract/tms.contract.test.ts`, `docs/tms-contract.md` |
| Write-back (15) | `src/server/ledger.ts`: one key per confirmed decision (`{awb}:{op}:{operation_id}`), replay detection, reconciliation. The due job that finishes a pending write with its stored key: `runDue` and `resumeProposal` in `src/server/engine.ts`. Timeline and Why panel: `src/core/view.ts`, page `/c/:id`. `test/integration/ledger.test.ts` (T02 to T05, T09 to T12), T06 in `test/integration/agent.test.ts`, the chaos eval (`npm run eval -- chaos`) |
| Ops console (15) | `/customers`, `/queue`, `/calls`, `/live`, `/c/:id`, `/c/:id/report`, `/metrics`, `/brands`, each in its mode (`src/web/lib/mode.ts`); API `src/server/console.ts`. `test/integration/console.test.ts` (T29 takeover mid-turn), `test/integration/metrics.test.ts` (T30), `test/e2e/console.e2e.ts` |
| Ring Rescue | The calls `src/server/calls.ts`, the Twilio adapter and signatures `src/server/voice.ts`, the trigger `queueCall` in `src/server/engine.ts`, the page `src/web/pages/ring-rescue.tsx`. `test/integration/calls.test.ts` (on the mock provider), `test/web/ring-rescue.test.tsx`, `test/e2e/calls.e2e.ts`. Demo step 6 |
| Engineering (15) | This README, `docs/runbook.md`, `docs/decisions.md`, CI `.github/workflows/ci.yml`, `fly.toml`, `Dockerfile`, `src/server/main.ts` (graceful shutdown, jobs, health) |
| Discovery (10) | `docs/discovery.md`, held to 900 words by `test/unit/discovery.test.ts` |
| Safety (10) | Masking `src/core/mask.ts`, promise guard `promiseGuard` in `src/core/templates.ts`, exact `STOP` in `src/core/parse.ts`, opt-outs in `src/server/engine.ts`, log redaction `src/server/log.ts`. `test/unit/mask.test.ts`, `test/integration/logs.test.ts`, `test/unit/templates.test.ts`, T20 to T23 in `test/integration/agent.test.ts` |
| Bonus: pincode check | The turn checks the pincode before proposing (`src/server/engine.ts`, step 7), cached for 24 h (`src/server/tms.ts`). T18 and T19 in `test/integration/agent.test.ts`. Demo step 3 |
| Bonus: Hindi and Tamil script | Every template in Devanagari and Tamil script (`src/core/templates.ts`, all of them in `docs/templates-review.md`), the reply follows the customer's script (`src/core/lang.ts`). T22 in `test/integration/agent.test.ts`. Demo step 2 |
| G1: eval harness, ₹ per rescue | `npm run eval`, `test/eval/`, `docs/eval-report.md`; the Metrics page's cost per rescued (`src/core/metrics.ts`) |
| G2: config per brand | `/brands`; `src/core/brand.ts`, `src/server/brands.ts`, enforced in `src/core/policy.ts` and the desk's write path. `test/integration/brands.test.ts` |

## Known limits

- **Web chat and Telegram, no WhatsApp.** WhatsApp needs approved templates for the opener and for anything sent more than 24 hours after the customer's last message. A Telegram bot can't write to anyone first, so a customer starts from the link; a rollout would send it beside the web link.
- **The LLM is on a free evaluation key.** 40 calls a minute for the whole account and evaluation use only, so production needs a paid endpoint. Without the model, the rules still read most messages; the rest get a clarifying question or go to the desk.
- **The quota caps the rollout.** At 30 TMS calls a minute per key and 2 to 4 calls an NDR, one key handles about 450 to 900 NDRs an hour. National rollout needs a higher limit or a key per brand (`docs/discovery.md`).
- **Delivery results don't come back from the TMS.** We can count re-attempts booked, but not re-attempts delivered.
- **The Hindi and Tamil wording** still needs native readers (`docs/templates-review.md`).
- **One reminder only.** The bot sends one reminder after an hour of silence. A morning-of-delivery reminder is an open question for the client.
- **Sandbox NDRs share one phone number,** so their opt-outs are scoped by AWB.
- **Masking can miss a name that nothing marks as a name** (`src/core/mask.ts`). Phone numbers and pincodes never reach the model, and addresses are masked whenever a message reads as one. For names:
  - *Masked:* the customer's name from the TMS in Latin script, also with an ending on it (ji, bhai, ben, a possessive s, or a Tanglish ending such as -ku, -kku, -kitta, -idam, -oda, -um or -kaga, also after a v or y glide: rahulji, rahuls, sureshkitta, meenavukku, raviyum); the same name in Devanagari or Tamil script when it sounds the same (राहुल, ராகுல் for Rahul), in Tamil also with -க்கு, -கிட்ட, -இடம் or -ஓட (ராகுலுக்கு); the Latin names on a bundled list; an unknown capitalised word mid-sentence; up to two words after "my name is"; a word just before "bol raha hoon", "பேசுறேன்" or "speaking"; and a word after "mere bhai" (or another relative) followed by "ne" or "ko".
  - *Kept on purpose:* a name part that is also a common word ("das" is ten) is masked only with a capital, an ending or one of those cues, and "mani" right after a digit stays, because it means o'clock there ("5 manikku").
  - *Can still reach the model:* a rare name in lower-case Latin with no cue; in Hindi or Tamil script, anyone's name but the customer's (प्रिया को दे देना); a name that is also a word the parser reads or a stop word (subha, "morning"; कमाल), unless it is the customer's name as the TMS writes it; the customer's own name with another ending (rahulai, meenava, ராகுலை, ராகுலும், ராகுலுக்காக); in Hindi or Tamil script, a name with only one consonant (Asha, Uma, Sai), one that sounds different from its Latin spelling (லட்சுமி, மீனாட்சி for Lakshmi, Meenakshi; दत्ता for Dutta; मोहम्मद for Mohammed), or one spelt like a common word we keep (बदल for Badal); a name joined to a number ("rahul/12"); and a word of the customer's TMS address joined to another word ("gulmohar-wale") in a message that doesn't read as an address.
- **The console has no sign-in.** Anyone with the link works as a desk, and the report shows the customer's name, phone and address. Every action and every look at those details is in the audit log. A real rollout puts the console behind Dellivery's own sign-on.
- **Ring Rescue runs on a Twilio trial.** The trial dials only verified numbers. The test phone rings; a number a tester types rings only once it is verified on the account or the account is upgraded, and until then the call fails at once with "Twilio's trial rings only verified numbers". Each number gets three test calls a day, and all typed numbers twenty in all. Before our menu it plays Twilio's trial notice and waits for a key. If it refuses the full call settings (it did once, on 24 Dec), the call goes out with the basic three, and Ring Rescue shows no Ringing step. On its route to an Indian mobile, keys pressed while the menu was speaking were missed on two calls; pressed after it ended and held for a second, they worked. Its TwiML fetches come unsigned, so `VOICE_TRIAL_UNSIGNED` lets those in, but only with the call's own token and ids (`docs/runbook.md`). A real rollout in India calls from a TRAI 1601-series number through an Indian provider. The Tamil voice (`Google.ta-IN-Standard-C`) hasn't been heard by a native speaker.

## Docs

`docs/discovery.md` (for Ritu) · `docs/progress.md` (the build, day by day) · `docs/decisions.md` (each choice, its reason and its cost) · `docs/tms-contract.md` (the TMS as measured) · `docs/eval-report.md` · `docs/runbook.md` (for whoever is on call) · `docs/walkthrough.md` (an incident, the trade-offs, week 1) · `docs/templates-review.md` (every customer message, for native readers) · `docs/bakeoff.md` (choosing the model)
