<div align="center">

# Dellivery NDR Rescue

### Every failed delivery gets a second chance.

*har parcel ko dusra mauka*

[![Live demo](https://img.shields.io/badge/live_demo-dellivery--ndr--rescue.fly.dev-b53a27?style=for-the-badge)](https://dellivery-ndr-rescue.fly.dev)
[![Walkthrough on YouTube](https://img.shields.io/badge/walkthrough-watch_a_parcel_get_rescued-ff0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/V6dU0IYLNZE)
[![CI](https://github.com/shashwatnarwal9/Platypus-Perry/actions/workflows/ci.yml/badge.svg)](https://github.com/shashwatnarwal9/Platypus-Perry/actions/workflows/ci.yml)

<a href="https://youtu.be/V6dU0IYLNZE"><img src="https://img.youtube.com/vi/V6dU0IYLNZE/maxresdefault.jpg" alt="Failed, then rescued. Watch the walkthrough on YouTube" width="760"></a>

**[▶ Watch the walkthrough](https://youtu.be/V6dU0IYLNZE)** · **[Open the live console](https://dellivery-ndr-rescue.fly.dev)** · **[See how it's built](ARCHITECTURE.md)**

</div>

## Ding dong. Nobody home.

A courier rings the bell, nobody answers, and the parcel goes back on the van. The TMS raises a non-delivery report (NDR). In the five days of Dellivery's pilot data that happens **2,000 times**, and **31%** of those parcels end up going back to the seller, at **₹150 to ₹200** a return. That's about 620 parcels riding back where they came from, and ₹93,000 to ₹1.24 lakh of freight, in less than a week. The desk has 40 people and reaches about a third of the customers.

<p align="center"><img src="docs/images/before-and-after.webp" alt="Top row, a failed delivery: the courier with a parcel nobody took, the customer staring at a missed call, the desk agent worried. Bottom row, after a rescue: the same three, all smiles." width="600"><br><em>Top row: the day a parcel fails. Bottom row: the day it gets rescued.</em></p>

**This service reaches the rest.** Within minutes of a failed attempt it messages the customer in their own language (English, Hinglish, Hindi or Tamil), finds out what went wrong, reads the fix back, writes it to the TMS once the customer says yes, and hands the hard cases to the desk. A customer who never replies gets one keypad call before the desk takes over.

## A rescue, in five messages

A real run through the engine, with the order line trimmed:

| 🤖 Bot | 🙋 Asha |
|---|---|
| नमस्ते Asha जी, … हमारा कूरियर आप तक नहीं पहुँच पाया। आपके लिए कौन-सा दिन और समय ठीक रहेगा? संदेश बंद करने के लिए STOP लिखिए। | |
| | kal shaam ko bhej do |
| Theek hai. Delivery Thursday, 24 Dec ko shaam mein hogi. Sahi hai? | |
| | haan |
| Ho gaya. Aapke order ki delivery Thursday, 24 Dec ko shaam mein hogi. | |

The opener went out in Hindi script. Asha wrote back in Hinglish, so the bot switched to Hinglish. It read back a weekday and a date, never "kal", and wrote nothing before the "haan". Then one write landed in the TMS, exactly once: `{"date":"2026-12-24","slot":"evening"}`.

## Unit economics: what a rescue costs

**About ₹5, against ₹35 today, and twice as many parcels get rescued.** Picture 1,000 failed deliveries, where every parcel that goes back to the seller costs ₹175 in freight:

| | The desk phones everyone (today) | This service |
|---|---:|---:|
| Parcels rescued | 230 | **467** |
| What the work costs | ₹8,000 | **₹2,500** |
| **Cost of one rescue** | **₹34.71** | **₹5.35** |
| Parcels sent back to the seller | 310 | **210 to 270** |
| Freight saved, minus the cost | ₹1,251 | **₹16,680** |

A rescue is a fix the customer agreed to: a new date, a corrected address or paying online. Some of those parcels still fail on the next try, and some others arrive without any help, so the rows don't add up to 1,000.

The saving is in the order. A message costs 14 paise. A call from the bot costs 45 paise. Four minutes of a person's time cost ₹8. So the cheap steps go first, and a person steps in only where ₹8 is worth spending:

| Step | Rescues | Costs |
|---|---:|---:|
| 1. The bot messages everyone | 263 | ₹256 |
| 2. The bot reminds whoever didn't reply | +60 | ₹109 |
| 3. The bot calls whoever is still silent | +80 | ₹91 |
| 4. The desk helps whoever asked for a person or got stuck | +37 | ₹694 |
| 5. The desk phones the silent ones whose parcel has failed twice | +27 | ₹1,350 |
| **Together** | **467** | **₹2,500** |

It stops there on purpose. Phoning every other silent customer would rescue 28 more for ₹1,310, and save only about ₹680 of freight.

**This is a forecast.** Sandbox customers can't answer, so how many real ones will is my guess: 40 in 100 reply to the first message. If only 25 do, a rescue costs ₹8.26; if 55 do, ₹3.79. The client's limit is ₹10.

At the pilot's pace, 400 failed deliveries a day, it comes to about ₹31,000 a month with the server. The desk phoning everyone would cost ₹96,000.

<details>
<summary>Where the numbers come from</summary>

| What goes in | Number | Source |
|---|---|---|
| Customers who reply to the message, reply to the reminder, pick up the call | 40%, 15%, 35% | **My guess.** The low case is 25%, 10%, 25% and the high case 55%, 20%, 45% |
| Of those who answer, how many can be rescued | 66%, or 45% on a keypad, which can't take an address | Counted in the pilot pack's sample conversations |
| Of those who write, how many still need a person | 1 in 10 | **My guess** |
| Parcels already on their second failed attempt | 1,015 of 2,000 | Counted in the pilot pack |
| Customers the desk gets on the phone | 35%, or 25% once they ignored a message, a reminder and a call | The client brief; the 25% is **my guess** |
| A person's time | ₹2 a minute, 4 minutes a customer | **My guess**, from about ₹20,000 a month |
| A message | ₹0.14 with GST, 3 in a chat | WhatsApp's utility rate for India |
| A call | ₹0.45 a minute with GST | [Plivo's price for India](https://www.plivo.com/voice/pricing/in/) |
| The AI | ₹0.03 a chat | Tokens measured here, at a paid price |
| Server, database, phone number | ₹1,031 a month | Fly's price, and ₹200 for the number |
| Parcels that go back | 20.2% after one failed attempt, 45.5% after two | [ClickPost's figures for India](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india) |
| One return | ₹175 | The middle of the brief's ₹150 to ₹200 |
| Second tries that deliver | 70% | The client's own target |

- **Why "sent back" is a range.** At the low end, today's calls come too late to stop any return. At the high end, they already stop as many as they can, and every refused parcel goes back whatever we do.
- **What would make it cheaper still.** A second automated call the next day: about 26 more rescues at about ₹1 each. A message on the morning of the new attempt: about ₹63 for the 1,000. Both need the client's yes, so neither is built.
- **What the pilot has to count first.** How many customers answer, how many silent ones the desk reaches and in how many minutes, and how many second tries deliver.

The arithmetic is in `src/core/economics.ts`, a test keeps this section equal to it, and **Metrics** shows the same two tables.

</details>

## The scoreboard

| **1200 / 1200** | **224 / 224** | **160 / 160** | **12 / 12** |
|:---:|:---:|:---:|:---:|
| **Sample conversations**<br>The pilot pack's 300 sample conversations, each replayed on four weekdays and read by the rules alone.<br>**100% · 0 unsafe** | **Chaos**<br>224 conversations against a deliberately flaky TMS: 20% of reads fail and 30% of writes lose their response. Every write still lands exactly once.<br>**100% · 0 unsafe** | **Hard set**<br>160 conversations built from the conversation rules, half of them written blind, with the model reading.<br>**100% · 0 unsafe** | **Live on the public URL**<br>12 conversations in four languages through the eval hooks, each checked in the live TMS (25 Dec).<br>**100% · p50 296 ms** |

"Unsafe" means a write without a yes to a read-back, a wrong booking or address, a promise of money, or any message after an opt-out. Every eval run is in `docs/eval-report.md`.

- **The honest held-out figure** is the hard set's first run, before anything was tuned on it: 138 of 160, with 3 unsafe. The rules alone score 127 of 160. With the model it was 159 on 23 Dec, then 160, 159 and 160 on 25 Dec. Both misses were a timeout, and the bot asked again instead of reading the answer back.
- **With the model reading every sample turn:** 279 of 300; the one unsafe case was fixed (`6f83fea`).
- **A slow TMS, on the public URL** (25 Dec): a turn forced to wait out a TMS 429 answered valid JSON after 48.7 s, with one booking.
- **₹ per rescue.** Metrics divides the cost (LLM, messages, calls, desk time) by rescued shipments, next to the ₹10 target and an RTO's ₹150 to ₹200. The free key costs ₹0, so it also shows the cost at a paid price from logged tokens (`src/core/metrics.ts`).
- **Tests.** 695 tests in 40 files and 27 browser tests, run by `npm run verify` on every push (`.github/workflows/ci.yml`). The mock TMS (`test/mock-tms/server.ts`) reproduces the measured contract and fails on purpose; one contract suite runs against it and the live sandbox. Tests are named after 34 must-pass cases, T01 to T34, written before any code.

## Try it yourself

**Live:** [dellivery-ndr-rescue.fly.dev](https://dellivery-ndr-rescue.fly.dev), one Machine in Singapore. Nobody signs in: Home asks how you work, as a customer, the desk team or the ops head.

**Test logins:** none needed. The console has no sign-in, so an incognito window works, and every page also opens straight from its link (`/customers`, `/queue`, `/metrics`). The eval hooks take a sandbox TMS key in the request ([below](#the-eval-hooks)).

**The five-minute tour:**

1. 🏠 **Open Home and choose Start as a customer.** Each mode shows only its own pages, and Home is the first tab everywhere, to switch.
2. 📦 **A test parcel in Tamil.** Under **Or a test parcel**, pick *Not reachable* and *Tamil*, then **Make a test parcel**. In the phone, reply `நாளை மாலை` ("tomorrow evening"). The bot reads the day and slot back in Tamil. Reply `ஆம்` ("yes"), and the tracking card beside the phone shows the new time, booked in the TMS. Hindi works the same way: `कल शाम को भेज दीजिए`, then `हाँ`.
3. 📍 **The pincode check.** Make a parcel with *Address issue* and *English*, and reply `Flat 12, Lake View Apartments, near Shiv temple, 400001`. The TMS doesn't deliver to 400001, so the bot keeps the rest and asks only for the pincode. Reply `400013`, then `yes`: the address is updated in the TMS.
4. 🎭 **Be anyone in the queue.** Pick a customer under **Customers in the queue** and reply as them; if their parcel is already booked, ask for another day. In another tab, as the desk team, open the same AWB from the **Queue**: each message lands there as you send it, and the tracking card moves when the booking does. To carry on from your own phone, scan **Continue on Telegram** and press **Start**.
5. 🧑‍💼 **The desk and the ops head.** As the desk team, open any conversation from the **Queue**. Each write has a **Why** panel with the idempotency key that keeps it to one TMS write. That it lands exactly once even when the TMS's answer is lost is the chaos eval's result: 224 of 224, with 30% of the TMS's write responses lost. **Live tracking** shows every open shipment as it moves. As the ops head, **Metrics** shows each figure with its definition and, at the bottom, a forecast of what 1,000 failed deliveries cost to work, and **Brands** each brand's settings with opener previews in four languages.
6. 📞 **Ring Rescue.** As the desk team, open **Ring Rescue**: the day's calls, the calling hours, and who is due a call. **Add a test person** makes a Hindi test parcel whose call goes to the number you type in **Your phone** (tick that it's yours). With **Fast timing** on, the reminder comes 30 s after the opener and the call 30 s after that; **Call now** skips the wait. Follow the call step by step, from Queued to Booked (TMS confirmed). On the trial account only verified numbers ring (see known limits).

## How it works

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

- **One engine for every channel.** `startConversation()` and `handleInbound()` in `src/server/engine.ts` are the only ways in. The eval hooks, the web chat, Telegram, the test parcels and `npm run simulate` all go through them.
- **The model reads, code decides.** Rules read each message first. The model reads only what the rules can't explain, after phones, addresses and the customer's name are masked, and it returns symbols, never dates or actions. What to do with each kind of message is a table: `docs/conversation-rules.md`.
- **Nothing is written without a yes.** The bot reads back exactly what it will write ("Thu, 24 Dec, evening", never "tomorrow"). A bare yes never books anything that wasn't read back.
- **Writes land exactly once.** Every confirmed decision gets its own idempotency key in a write ledger, stored before the first call, and a retry reuses it. That holds through lost responses, restarts and two processes.
- **The desk stays in charge.** A live queue, the Why panel behind every write, takeover, metrics and per-brand settings. Every action is in the audit log under the visitor's desk name (like *Desk 3FA2*). The report shows the customer's name, phone and address; the queue masks them until **Reveal**, and each look is logged.

**Built with** ![Node.js 24](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white) ![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white) ![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black) ![Fly.io, Singapore](https://img.shields.io/badge/Fly.io-Singapore-7B3FE4?logo=flydotio&logoColor=white) and Hono, postgres.js, Vite and Tailwind. `src/core` is the logic with no I/O, `src/server` the app and its jobs, `src/web` the pages, `test/` every suite and the mock TMS, `scripts/` the checks against live services.

Each part is drawn in more detail in [`ARCHITECTURE.md`](ARCHITECTURE.md): the code's layers, the data model, one customer turn, one write and its states, the jobs, the call and the deployment, with the trade-offs at the end.

## Feature status, and where to look

| Area | Status | Code, pages and tests |
|---|---|---|
| Conversation agent | Live | Rules reader `src/core/parse.ts`, model reader `src/server/llm.ts`, policy `src/core/policy.ts` (the [conversation rules](docs/conversation-rules.md) as code), templates `src/core/templates.ts`, the turn in `src/server/engine.ts`. Tests: `test/integration/agent.test.ts`, `test/integration/samples.test.ts`, the hard set `test/eval/hard.ts` |
| TMS integration | Live | `src/server/tms.ts` (retries, `Retry-After`, deadlines), `src/server/rate.ts` (one rate limiter in Postgres), `src/server/feed.ts` (paging that survives appends and shifts, webhook, sweep). `test/integration/tms-client.test.ts`, `test/integration/feed.test.ts`, `test/contract/tms.contract.test.ts`, `docs/tms-contract.md` |
| Write-back | Live | `src/server/ledger.ts`: one key per decision, replay detection, reconciliation. `runDue` in `src/server/engine.ts` finishes a pending write with its stored key. `test/integration/ledger.test.ts`, the chaos eval (`npm run eval -- chaos`) |
| Ops console | Live | `/customers`, `/queue`, `/calls`, `/live`, `/c/:id`, `/metrics`, `/brands` (`src/web/pages/`); API `src/server/console.ts`. `test/integration/console.test.ts` (takeover mid-turn), `test/integration/metrics.test.ts` (figures equal SQL), `test/e2e/console.e2e.ts` |
| Engineering | Live on Fly; CI on every push | `docs/runbook.md`, `docs/decisions.md`, `.github/workflows/ci.yml`, `fly.toml`, `Dockerfile`, `src/server/main.ts` (jobs, health, graceful shutdown) |
| Discovery | Done | `docs/discovery.md`, held to 2 pages (850 words) by `test/unit/discovery.test.ts` |
| Safety | Live; masking has one known limit (below) | Masking `src/core/mask.ts`, the promise guard `promiseGuard` in `src/core/templates.ts`, exact STOP in `src/core/parse.ts`, log redaction `src/server/log.ts`. `test/unit/mask.test.ts`, `test/unit/templates.test.ts`, `test/integration/logs.test.ts` |
| Bonus: a voice call for non-responders (Ring Rescue) | Live on a Twilio trial: only verified numbers ring | `src/server/calls.ts`, the Twilio adapter `src/server/voice.ts`, the page `src/web/pages/ring-rescue.tsx`. `test/integration/calls.test.ts`, `test/e2e/calls.e2e.ts`. Tour step 6 |
| Bonus: pincode check | Live | Checked before any address is proposed, in `src/server/engine.ts`, cached for 24 hours in `src/server/tms.ts`. Tour step 3 |
| Bonus: Hindi and Tamil script | Live; the wording awaits native readers | Every template in Devanagari and Tamil script (`src/core/templates.ts`, all listed in `docs/templates-review.md`); the reply follows the customer's script (`src/core/lang.ts`). Tour step 2 |
| Eval harness and ₹ per rescue (G1) | Done; ₹ per rescue is live on Metrics | `npm run eval`, `test/eval/`, `docs/eval-report.md`; cost per rescue in `src/core/metrics.ts`, the forecast in `src/core/economics.ts` ([unit economics](#unit-economics-what-a-rescue-costs)) |
| Config per brand (G2) | Live on Brands | `/brands`, `src/core/brand.ts`, `src/server/brands.ts`, enforced in `src/core/policy.ts`. `test/integration/brands.test.ts` |

## Run it

The tests need nothing but Node 24: they use PGlite and the mock TMS, so no database, key or account.

```sh
git clone https://github.com/shashwatnarwal9/platypus-perry.git && cd platypus-perry
npm ci
npx playwright install chromium   # once, for the browser tests
npm run verify                    # lint, typechecks, every test, the build, the browser tests
```

The app needs a Postgres database and a sandbox TMS key:

```sh
cp .env.example .env    # then fill in DATABASE_URL, APP_ENCRYPTION_KEY, TMS_API_KEY, SESSION_SECRET
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"    # a random value for each secret
curl -s -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'content-type: application/json' -d '{"name":"my-dellivery"}'    # a sandbox TMS key: "api_key"
npm run migrate         # the database tables
npm run build           # the console's pages, served by the app
npm run dev             # http://localhost:8080
npm run simulate        # optional: sample conversations, so the console has something to show
npm run simulate -- --queue --limit 20    # optional: a script answers for 20 customers in the queue
```

`npm run eval -- samples` (or `chaos`, or `hard`) reruns the evals and rewrites `docs/eval-report.md`; with `LLM_API_KEY` set, the model reads too. Deploying, every setting, and the scripts that check the live services are in `docs/runbook.md`.

| Setting | What it does |
|---|---|
| `DATABASE_URL` | Postgres. On Fly, `fly mpg attach` sets it |
| `APP_ENCRYPTION_KEY` | 32 or more random characters. Encrypts TMS keys at rest and keys the hashes of phones and AWBs |
| `TMS_API_KEY` | The console's own sandbox TMS account: the feed, outreach, test parcels, Brands |
| `SESSION_SECRET` | Signs the cookie that names each visitor's desk |
| `EVAL_HOOKS_ENABLED` | `true` turns on the two eval hooks (on in `fly.toml`) |
| `LLM_API_KEY`, `LLM_MODEL` | The model that reads what the rules can't. Without them, the rules carry every conversation |
| `TELEGRAM_BOT_TOKEN` | Optional. Shows a QR on the Customers page that carries the conversation on in Telegram |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `VOICE_TEST_TO` | Optional. Ring Rescue's calls; without them, the page says calls are off |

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

## Known limits

- **Web chat and Telegram, no WhatsApp.** WhatsApp needs approved templates for the opener and for anything sent more than 24 hours after the customer's last message.
- **The LLM is on a free evaluation key:** 40 calls a minute for the whole account, not for production. A rollout needs a paid endpoint, which is a change of env vars. Without the model, the rules still read most messages and the rest get a question.
- **The TMS quota caps the rollout.** At 30 calls a minute per key and 2 to 4 calls an NDR, one key handles about 450 to 900 NDRs an hour. A national rollout needs a higher limit or a key per brand.
- **Sandbox customers can't answer.** On parcels marked `simulated`, a script answered for them (`npm run simulate`), and Home's figures count those too. Metrics leaves them out when you switch Simulated off.
- **Delivery results don't come back from the TMS,** so we count re-attempts booked, not re-attempts delivered.
- **The Hindi and Tamil wording needs native readers** (`docs/templates-review.md`), and so do the call voices.
- **One reminder only.** A reminder on the morning of the re-attempt is an open question for the client.
- **Sandbox NDRs share one phone number,** so their opt-outs are scoped by AWB.
- **The console has no sign-in.** Anyone with the link works as a desk and can read the sandbox customers' details. Every action and every look is in the audit log. A real rollout puts it behind Dellivery's own sign-on.
- **Ring Rescue runs on a Twilio trial.** Only verified numbers ring; any other number fails at once with "Twilio's trial rings only verified numbers". On its route to an Indian mobile, keys pressed while the menu was speaking were missed on two calls; pressed after it ended and held for a second, they worked. A real rollout calls from a TRAI 1601-series number through an Indian provider (`docs/runbook.md`).
- **Masking can miss a name that nothing marks as a name.** Phones and pincodes never reach the model, and addresses are masked whenever a message reads as one. A rare name in lower-case Latin with no cue, or someone else's name in Hindi or Tamil script ("प्रिया को दे देना"), can get through.

<details>
<summary>What the name masking catches, and what it misses</summary>

- *Masked:* the customer's name from the TMS in Latin script, also with an ending on it (ji, bhai, ben, a possessive s, or a Tanglish ending such as -ku, -kku, -kitta, -idam, -oda, -um or -kaga, also after a v or y glide: rahulji, rahuls, sureshkitta, meenavukku, raviyum); the same name in Devanagari or Tamil script when it sounds the same (राहुल, ராகுல் for Rahul), in Tamil also with -க்கு, -கிட்ட, -இடம் or -ஓட (ராகுலுக்கு); the Latin names on a bundled list; an unknown capitalised word mid-sentence; up to two words after "my name is"; a word just before "bol raha hoon", "பேசுறேன்" or "speaking"; and a word after "mere bhai" (or another relative) followed by "ne" or "ko".
- *Kept on purpose:* a name part that is also a common word ("das" is ten) is masked only with a capital, an ending or one of those cues, and "mani" right after a digit stays, because it means o'clock there ("5 manikku").
- *Can still reach the model:* a rare name in lower-case Latin with no cue; in Hindi or Tamil script, anyone's name but the customer's; a name that is also a word the parser reads or a stop word (subha, "morning"; कमाल), unless it is the customer's name as the TMS writes it; the customer's own name with another ending (rahulai, meenava, ராகுலை, ராகுலும், ராகுலுக்காக); in Hindi or Tamil script, a name with only one consonant (Asha, Uma, Sai), one that sounds different from its Latin spelling (லட்சுமி, மீனாட்சி for Lakshmi, Meenakshi; दत्ता for Dutta; मोहम्मद for Mohammed), or one spelt like a common word we keep (बदल for Badal); a name joined to a number ("rahul/12"); and a word of the customer's TMS address joined to another word ("gulmohar-wale") in a message that doesn't read as an address.

</details>

## AI usage log

| Tool | What I used it for |
|---|---|
| Google Stitch | The console's screen designs (`docs/design/mockups/`) |
| Gemini Deep Research | Research before the build |
| Claude | Prompt engineering and prompt design for the build brief |
| Claude Code | Building from that brief: the code, tests and docs |
| Ponytail and gstack, skills for Claude Code | Ponytail for the smallest solution that works; gstack for working and writing rules |
| ChatGPT image generation | The illustrations: the cast in this README and the art in the walkthrough's thumbnail |
| An NVIDIA-hosted model, in the product | Reading the messages the rules can't, after masking. Code decides every action ([`docs/bakeoff.md`](docs/bakeoff.md)) |

What I did myself:

- The scope and the product calls: the three modes, no sign-in, Telegram, Ring Rescue.
- The accounts (Fly, Twilio, Telegram, NVIDIA), and every push to GitHub.
- Testing the calls on my own phone, and the demo recording.

Each measured result in these docs comes from running this repo's code: `npm run eval`, `npm run smoke`, `npm run probe`.

## Docs, in reading order

1. [`docs/discovery.md`](docs/discovery.md): for Ritu, the client. What the pilot data says, what we'd build, and what we still need to ask.
2. [`docs/build-log.md`](docs/build-log.md): how the build went, day by day.
3. [`ARCHITECTURE.md`](ARCHITECTURE.md): how the parts fit, in diagrams, and the trade-offs.
4. [`docs/decisions.md`](docs/decisions.md): each choice that shaped the system, why, and what it cost.
5. [`docs/conversation-rules.md`](docs/conversation-rules.md): what the agent does with each kind of message.
6. [`docs/walkthrough.md`](docs/walkthrough.md): a wrong booking traced end to end, the trade-offs, and week 1.
7. [`docs/tms-contract.md`](docs/tms-contract.md): the TMS as measured, not as described.
8. [`docs/eval-report.md`](docs/eval-report.md) and [`docs/bakeoff.md`](docs/bakeoff.md): the numbers.
9. [`docs/runbook.md`](docs/runbook.md): for whoever is on call.
10. [`docs/templates-review.md`](docs/templates-review.md): every customer message in every language, for native readers.
