# Architecture

How Dellivery NDR Rescue fits together, drawn from the code. The first diagram shows the whole system on one page. Each section after it zooms into one part and names the file that does the work, so you can check any box against the code. GitHub draws the diagrams from the Mermaid source in this file. The main trade-offs are in a table at the end, and each is argued in full in [decisions](docs/decisions.md).

- [The system on one page](#the-system-on-one-page)
- [Code layers](#code-layers)
- [Data model](#data-model)
- [One customer turn](#one-customer-turn)
- [Reading a message](#reading-a-message)
- [Writing to the TMS](#writing-to-the-tms)
- [Conversation states](#conversation-states)
- [Finding NDRs and reaching customers](#finding-ndrs-and-reaching-customers)
- [Jobs](#jobs)
- [Ways in](#ways-in)
- [Ring Rescue](#ring-rescue)
- [The console](#the-console)
- [Where personal data goes](#where-personal-data-goes)
- [Deployment](#deployment)
- [Migrations](#migrations)
- [Settings that change the shape](#settings-that-change-the-shape)
- [How it's tested](#how-its-tested)
- [Trade-offs](#trade-offs)

## The system on one page

```mermaid
flowchart TB
  subgraph PEOPLE["Who uses it"]
    direction LR
    C(["Customer"])
    D(["Desk agent"])
    O(["Ops head"])
    E(["Evaluator"])
  end
  subgraph WAYS["Ways in"]
    direction LR
    WEB["Web chat link"]
    TG["Telegram"]
    PH["One phone call<br/>Twilio"]
    CON["Console"]
    HOOK["Eval hooks"]
  end
  subgraph APP["The app: one Node process"]
    direction LR
    H["HTTP routes"] --> EN["Engine"]
    J["Jobs"] --> EN
    EN --> CORE["Rules, masker,<br/>policy, templates"]
    EN --> L["Write ledger"]
  end
  PG[("Postgres<br/>all state")]
  LLM["NVIDIA LLM"]
  TMS[("Dellivery TMS")]

  C --> WEB & TG & PH
  D --> CON
  O --> CON
  E --> HOOK
  WAYS --> H
  APP --> PG
  EN -->|"masked text only"| LLM
  L -->|"one key per decision"| TMS
  J -->|"read the feed"| TMS
```

Read it from the top. Customers reach the app three ways: the link to the web chat, Telegram, and one phone call for those who never reply. The desk and the ops head use the console. Evaluators use the two eval hooks. Inside the app, every way in goes to the same engine. The rules read each message first. The model reads only what the rules can't, and only after masking. The policy decides what to do, and the ledger makes each confirmed write to the TMS exactly once. Jobs find new NDRs, send openers and reminders, place calls and deliver Telegram messages (drawn in [Ways in](#ways-in) and [Ring Rescue](#ring-rescue)). Postgres holds all the state, so a restart loses nothing.

| Part | What it does | Code |
|---|---|---|
| HTTP routes | The chat, the eval hooks, the console API, and the TMS, Telegram and Twilio webhooks | `src/server/app.ts`, `src/server/console.ts`, `src/server/calls.ts`, `src/server/telegram.ts` |
| Engine | Starts conversations, runs every customer turn, the desk's actions and the phone's keys | `src/server/engine.ts` |
| Pure logic | Reads a message, masks it, picks the action, words the reply, checks a slot against the clock | `src/core` |
| Write ledger | Stores one key per confirmed write, then sends, retries and reconciles | `src/server/ledger.ts` |
| TMS client | Every TMS call: takes budget first, then retries with backoff | `src/server/tms.ts`, `src/server/rate.ts` |
| Model client | One call turns masked text into intents, a day and a slot | `src/server/llm.ts` |
| Jobs | Poll, sweep, outreach, due, calls, Telegram outbox | wired in `src/server/main.ts`, run by `src/server/app.ts` |
| Postgres | All state, in 15 tables | `src/server/schema.ts` |

## Code layers

```mermaid
flowchart TB
  subgraph WEB["Browser: src/web"]
    PAGES["Pages<br/>Home, Customers, Queue, Conversation, Ring Rescue,<br/>Live tracking, Metrics, Brands, Chat, Track"]
  end
  subgraph SERVER["Server: src/server"]
    ROUTES["Routes<br/>app.ts, console.ts, calls.ts, telegram.ts"]
    JOBS["Jobs<br/>feed.ts, runDue, runCalls, Telegram deliver"]
    ENGINE["Engine<br/>engine.ts"]
    LEDGER["Ledger<br/>ledger.ts"]
    CLIENTS["Clients: the only code that talks to the outside<br/>tms.ts, llm.ts, voice.ts, telegram.ts"]
    STORE["Storage<br/>schema.ts, db.ts, rate.ts, crypto.ts"]
  end
  subgraph CORE["Pure logic: src/core, no I/O"]
    LOGIC["parse.ts, mask.ts, policy.ts, templates.ts, slots.ts,<br/>lang.ts, brand.ts, metrics.ts, economics.ts, view.ts"]
  end
  PAGES -->|"JSON over HTTP, server-sent events"| ROUTES
  ROUTES --> ENGINE
  JOBS --> ENGINE
  ENGINE --> LEDGER
  ENGINE --> CLIENTS
  LEDGER --> CLIENTS
  ENGINE --> STORE
  LEDGER --> STORE
  CLIENTS --> STORE
  ENGINE --> LOGIC
  PAGES --> LOGIC
```

The arrows point one way:

- **`src/core` imports nothing outside `src/core`.** It has no database, no network and no clock: the time comes in as an argument. So the parser, the masker and the policy are plain functions, tested in `test/unit` without a database.
- **The pages import `src/core`, never `src/server`.** They share types and words with the server. `src/core/view.ts` is what the console shows: the server builds it and the pages draw it.
- **Nothing in `src/server` imports the pages.**
- **Inside the server, the calls go downwards.** Routes and jobs call the engine, the engine calls the ledger, and only the clients make calls outside the app.

<details>
<summary>File by file</summary>

| File | What it holds |
|---|---|
| `src/core/parse.ts` | The rules parser: a message into intents, a day, a slot, an address and a pincode, in the same shape the model returns |
| `src/core/mask.ts` | Masking before the model: phones, emails, UPI ids, digit runs, the customer's name, address and pincode |
| `src/core/policy.ts` | The [conversation rules](docs/conversation-rules.md) as code: state, meaning and clock in; what to say and what to write out |
| `src/core/templates.ts` | Every word the bot sends, in English, Hindi, Hinglish and Tamil, and the promise guard |
| `src/core/slots.ts` | IST dates and slots: today to 3 days ahead, not Sunday, slot not over |
| `src/core/lang.ts` | Which language a message is in, and which one to answer in |
| `src/core/brand.ts` | A brand's settings and their defaults |
| `src/core/metrics.ts` | Every metric's definition, with its count and denominator |
| `src/core/economics.ts` | The forecast: what 1,000 failed deliveries cost and how many are rescued, step by step ([unit economics](README.md#unit-economics-what-a-rescue-costs)) |
| `src/core/view.ts` | The console's view types, shared by the server and the pages |
| `src/core/chips.ts`, `src/core/page-text.ts` | The chat's quick replies, and its words when the server can't be reached |
| `src/server/main.ts` | Reads the settings, wires the engine, picks the jobs, handles SIGTERM |
| `src/server/app.ts` | The routes for chat, tracking, hooks, health and webhooks, plus the job runner and graceful stop |
| `src/server/engine.ts` | Conversations: start, turn, desk actions, phone actions, the due job |
| `src/server/ledger.ts` | The write path: decide, then execute |
| `src/server/tms.ts`, `src/server/rate.ts` | The TMS client and the rate limiter in Postgres |
| `src/server/llm.ts` | The model client: primary, then fallback, with a budget |
| `src/server/feed.ts` | Poll, sweep and outreach |
| `src/server/console.ts` | The console API and its live event stream |
| `src/server/telegram.ts` | Telegram: start links, the webhook handler, the outbox |
| `src/server/calls.ts`, `src/server/voice.ts` | Ring Rescue: the calls job, Twilio's webhooks, the Twilio adapter |
| `src/server/crypto.ts` | Keyed hashes, encryption of TMS keys, signed chat links |
| `src/server/keepalive.ts` | The eval hooks' keep-alive newlines |
| `src/server/log.ts` | Structured JSON logs that leave out text, names, addresses and keys |
| `src/server/brands.ts` | Brand settings per TMS account and brand |
| `src/server/simulate.ts`, `src/simulate.ts` | Sample conversations played through the real pipeline; with `--queue`, a script answers for the customer on every parcel waiting in the queue |
| `src/server/schema.ts`, `src/server/db.ts`, `src/migrate.ts` | Tables, the connection, and the migration runner |

</details>

## Data model

Fifteen tables. The first diagram is the path from a TMS key to a write: the feed, the conversation, its messages and the ledger.

```mermaid
erDiagram
  tenants ||--o{ ndrs : "feed items"
  tenants ||--o{ shipments : "last known state"
  tenants ||--o{ conversations : "has"
  tenants ||--o{ brand_configs : "per brand"
  ndrs ||..o{ conversations : "ndr_id"
  conversations ||--o{ messages : "thread"
  conversations |o--o{ tms_operations : "decided in"
  tenants ||--o{ tms_operations : "writes"

  tenants {
    uuid id PK
    text kind
    text key_hash UK
    text key_enc
  }
  ndrs {
    uuid tenant_id PK, FK
    text ndr_id PK
    text awb
    jsonb data
    timestamptz contacted_at
  }
  shipments {
    uuid tenant_id PK, FK
    text awb PK
    jsonb state
  }
  brand_configs {
    uuid tenant_id PK, FK
    text brand PK
    jsonb config
  }
  conversations {
    uuid id PK
    uuid tenant_id FK
    text awb
    text phase
    text control
    int control_version
    jsonb pending_proposal
    jsonb ctx
    timestamptz next_action_at
    timestamptz lease_until
  }
  messages {
    bigint id PK
    uuid conversation_id FK
    int seq
    text author
    text text
    jsonb understood
  }
  tms_operations {
    uuid id PK
    uuid conversation_id FK
    uuid proposal_id
    text op_type
    text idempotency_key UK
    jsonb body
    text status
  }
```

The second is what gathers around a conversation: its timeline, its call, the desk's actions and the model's calls.

```mermaid
erDiagram
  conversations ||..o{ timeline_events : "every event"
  conversations ||..o| calls : "Ring Rescue"
  conversations ||..o{ audit_log : "desk actions"
  conversations |o..o{ llm_calls : "model calls"

  conversations {
    uuid id PK
  }
  timeline_events {
    bigint id PK
    uuid conversation_id
    text kind
    jsonb detail
  }
  calls {
    uuid id PK
    uuid conversation_id
    text ndr_id
    text status
    int step
    text to_sealed
  }
  audit_log {
    bigint id PK
    uuid conversation_id
    text actor
    text action
  }
  llm_calls {
    bigint id PK
    uuid conversation_id
    text model
    text outcome
    int ms
  }
```

Solid lines are foreign keys. Dashed lines join by id, without a foreign key. A tenant is one TMS key. The live demo's key comes from `TMS_API_KEY`, and each key an evaluator sends to the hooks gets a tenant of its own. A key keeps the kind it was first seen with.

Columns worth knowing:
- `tenants.key_enc` is the TMS key, encrypted with AES-256-GCM. `key_hash` is a keyed hash of it, used to find the tenant.
- `ndrs.data` is the feed item as received. `contacted_at` is outreach's claim on it.
- `conversations.ctx` holds the facts from the TMS, what we last asked and the details collected so far. `next_action_at` is the alarm for the reminder, then for the hand-off. `lease_until` is the turn lease.
- `messages.seq` is unique within a conversation. `understood` is the reading behind a customer's message: intents, an English line for the desk, and which reader made it.
- `tms_operations.id` is the operation id inside the idempotency key. `status` is one of the states [below](#a-writes-states).
- `calls.step` is the prompt the next key answers. `to_sealed` is a tester's typed number, cleared when the call ends.

The other four tables stand alone:

| Table | Key | What it holds |
|---|---|---|
| `opt_outs` | tenant, scope, subject hash | Who said STOP: a keyed hash of the phone number, or of the AWB for sandbox parcels, which all share one phone number |
| `tms_rate` | key hash, minute | Calls used this minute for each TMS key, and the model's budget under the key `llm` |
| `job_leases` | job name | Which process runs each job, and until when |
| `pincode_cache` | pincode | The TMS's pincode answers, kept for 24 hours |

### What Postgres enforces

Some rules hold even if the code that should keep them has a bug, because Postgres refuses to break them:

| Rule | How | Added in |
|---|---|---|
| A TMS key belongs to one tenant | unique `key_hash` | `drizzle/0000_init.sql` |
| An idempotency key is never used for two writes | unique `idempotency_key` | `drizzle/0000_init.sql` |
| Two quick yeses make one write | unique (`proposal_id`, `op_type`) | `drizzle/0000_init.sql` |
| A message has one place in its thread | unique (`conversation_id`, `seq`): a writer that loses the race takes the next number | `drizzle/0002_phase2_agent.sql` |
| One call per NDR | unique (`tenant_id`, `ndr_id`) on `calls` | `drizzle/0007_calls.sql` |
| The timeline and the audit log can't be changed | triggers reject UPDATE and DELETE | `drizzle/0001_timeline_append_only.sql`, `drizzle/0004_phase5_console.sql` |
| A tester's typed number doesn't outlive the call | a trigger clears `to_sealed` when the call ends or is cancelled | `drizzle/0008_calls_typed_number.sql` |
| The console hears every change | triggers on five tables call `pg_notify('console', conversation_id)` | `drizzle/0004_phase5_console.sql`, `drizzle/0007_calls.sql` |

And some checks are written as single conditional statements, so two processes can't both win:

| Check | The statement | Code |
|---|---|---|
| One opener per NDR | set `contacted_at` only where it is null | `src/server/feed.ts` |
| One turn at a time per conversation | set `lease_until` only where it has passed | `src/server/engine.ts` |
| One process per job | upsert into `job_leases` only over an expired lease or our own | `src/server/app.ts` |
| 30 TMS calls a minute | upsert into `tms_rate` adding one only below the limit | `src/server/rate.ts` |

### Defence in depth

Each rule that matters is checked in the app and again in the database:

| Rule | In the app | In the database |
|---|---|---|
| A confirmed write lands once | one key per decision, stored before the first POST; a retry reuses it | unique `idempotency_key`, and unique (`proposal_id`, `op_type`) |
| No write without a yes | only a yes to the read-back of the pending proposal reaches `decide()` | `decide()` locks the conversation row and clears `pending_proposal` in the same transaction, so a second yes finds the writes already stored |
| The desk's takeover wins | a turn checks `control_version` before it saves a reply or sends a write | the version goes up by one on every takeover and hand-back, and `decide()` compares it under the row lock |
| Nothing after STOP | `canMessage()` runs before every send, and an exact STOP skips the model | `opt_outs` is keyed by tenant and phone hash, so a new conversation for the same phone is silent too |
| History stays as it happened | the code only inserts timeline and audit rows | append-only triggers |
| The TMS isn't flooded | the client takes budget before each call, in tiers | `tms_rate` counts per key and minute for every process |

## One customer turn

Every way in (the web chat, Telegram, the eval hook) ends in `handleInbound()`. This is one turn, from the message to the reply.

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant R as Route
  participant E as Engine
  participant DB as Postgres
  participant K as src/core
  participant AI as LLM
  participant L as Ledger
  participant T as TMS

  C->>R: a message
  R->>E: handleInbound(conversation, text)
  E->>DB: store the message, then take the turn lease
  E->>DB: opted out? an exact STOP?
  E->>K: parse(text)
  alt the rules explain it completely
    K-->>E: the reading
  else they don't
    E->>K: mask(text)
    K-->>E: masked text
    E->>AI: masked text and what we last asked
    AI-->>E: intents, day and slot, as symbols
  end
  E->>DB: has the desk taken over meanwhile?
  E->>K: plan(state, reading, brand, clock)
  K-->>E: what to say, and a proposal or a yes to one
  opt a yes to the read-back
    E->>L: decide, then execute
    L->>T: POST with the stored key
    T-->>L: the new state
  end
  E->>DB: control check again, then save the reply and the state
  E->>DB: release the lease
  E-->>R: the bot's messages
  R-->>C: the reply
```

The eight steps, as `src/server/engine.ts` runs them:

| Step | What happens | Why |
|---|---|---|
| 1 | Store the message, then take the conversation's turn lease. A second message waits for it | A lost turn never loses a message, and two messages are never answered at once |
| 2 | Already opted out: send nothing. An exact STOP: opt out now, with no model, whoever is in control | STOP must work even when the model is down |
| 3 | The desk in control: read the message so the desk gets an English line, honour an opt-out, send nothing else | The desk speaks for us once it takes over |
| 4 | The rules parser. A bare yes or no to a proposal, a bare pincode we asked for, or a message the rules explain completely skips the model | Most messages don't need a model |
| 5 | Otherwise mask the text and ask the model | The model sees no personal data |
| 6 | The policy picks the action from the conversation, the meaning, the brand and the clock | Code decides, not the model |
| 7 | Do the work (a pincode check, the writes), then pick the template from what actually happened | The reply never claims a write that didn't land |
| 8 | Check that the desk hasn't taken over before saving a reply or sending a write | A takeover in the middle of a turn wins |

## Reading a message

```mermaid
flowchart TD
  A["Customer message"] --> B{"Exact STOP?"}
  B -->|yes| STOP["Opt out now, no model"]
  B -->|no| C["Rules parser"]
  C --> D{"Do the rules<br/>explain it?"}
  D -->|yes| R1["Rules reading"]
  D -->|no| F{"Model configured?"}
  F -->|no| U1["Rules reading, marked uncertain"]
  F -->|yes| G{"Masker sure the text is clean?"}
  G -->|no| U1
  G -->|yes| H["Model reads the masked text<br/>LLM_MODEL, then LLM_FALLBACK_MODEL if it fails"]
  H --> I{"A model answered with valid JSON?"}
  I -->|"no: timeouts, 429, 5xx, no budget"| U1
  I -->|yes| J{"Agrees with the rules on intent, day and slot?"}
  J -->|yes| R2["Model reading"]
  J -->|no| K["Ask the fallback model"]
  K --> L{"An answer from a second, different model?"}
  L -->|"yes, and it agrees"| R2
  L -->|"no second opinion"| U2["Model reading, uncertain"]
  L -->|"yes, and it disagrees"| U3["Unclear: ask again"]
```

The rules explain a message when they read all of it with no negation in it, or when it is a bare yes or no to a proposal, or a bare pincode we asked for. An uncertain reading is never written on its own. The bot reads it back or asks, and only a clear yes to that read-back books anything. The model gets the masked text and one line in English saying what we last asked. It returns intents, a day and a slot as symbols. It never returns a date or an action. Code turns the symbols into a date with the clock (`src/core/slots.ts`), so the model never does date arithmetic. Every call to the model is logged in `llm_calls` with its model, outcome, time and tokens. The text is never logged.

## Writing to the TMS

Every write goes through the ledger: the customer's yes, the desk's buttons, the phone's key 1 and the due job's retries. Here is one write whose response is lost.

```mermaid
sequenceDiagram
  autonumber
  participant E as Engine
  participant L as Ledger
  participant DB as Postgres
  participant C as TMS client
  participant T as TMS

  E->>L: decide(conversation, proposal, control_version)
  L->>DB: begin, lock the conversation row
  L->>DB: proposal still pending? control unchanged? not opted out? slot still open?
  L->>DB: one tms_operations row per write, key awb:op:operation_id
  L->>DB: older pending writes on this AWB become superseded, phase writing, commit
  E->>L: execute(proposal)
  loop each write in order: address, payment-mode, reattempt, rto, opt-out
    L->>DB: does the stored shipment already show it? then noop
    L->>C: write(awb, op, body, key)
    C->>DB: take one call from this minute's budget
    C->>T: POST /v1/shipments/awb/op with the Idempotency-Key
    T--xC: the write lands, the response is lost
    C->>DB: take one call from this minute's budget
    C->>T: the same POST with the same key, after a jittered backoff
    T-->>C: 200, the first write's result replayed
    C-->>L: the new state
    L->>DB: status done, the shipment updated, one timeline event per attempt
  end
  L-->>E: done, pending or failed
```

What makes the write land exactly once:

- **One key per confirmed decision**, made before the first call and stored with the write: `{awb}:{op_type}:{operation_id}`, where the operation id is a new UUID. It's never a hash of the body, because evening, morning and evening again must reach the TMS as three writes. The TMS's keys are tenant-wide and replay the old body silently, so reusing a key for a new decision would lose it.
- **A retry reuses the key.** Each attempt has 5 s. Network errors, timeouts and 5xx are retried after about 200, 400, 800 and 1,600 ms (with jitter), and a 429 waits for its Retry-After. A write gets 5 attempts and a read 8, all inside the turn's 55 s. Any other 4xx is never retried.
- **Out of retries, one read decides.** A GET of the shipment either shows the change (`reconciled`) or doesn't, and then the write stays `pending`. The due job sends it again with the same key once it has been quiet for 60 s.
- **Order matters.** Writes go out in a fixed order: address, payment mode, re-attempt, return, opt-out. A re-attempt never goes out before its address. After a failure the rest are skipped, except an opt-out, which always goes.
- **A 200 that doesn't show the change is a failure** (`MISMATCH`), never a success.

### A write's states

```mermaid
stateDiagram-v2
  [*] --> pending: decide stores the row and its key
  pending --> done: the TMS answer shows the change
  pending --> noop: the stored state already showed it
  pending --> reconciled: retries ran out, one GET shows it landed
  pending --> failed: a 4xx, a 200 that does not match, or skipped
  pending --> superseded: a newer decision on the same AWB
  pending --> pending: no proof either way, the due job retries with the same key
  done --> [*]
  noop --> [*]
  reconciled --> [*]
  failed --> [*]
  superseded --> [*]
```

| From | To | Who | When | What the customer hears |
|---|---|---|---|---|
| (new) | `pending` | `decide()` | a yes to the read-back, the desk's button or key 1 on a call | nothing yet |
| `pending` | `done` | `execute()` | the TMS's answer shows the change | the confirmation, with the TMS's own date and slot |
| `pending` | `noop` | `execute()` | the stored shipment already showed it | the same confirmation |
| `pending` | `reconciled` | `execute()` | retries ran out, the GET shows it landed | the same confirmation |
| `pending` | `pending` | `execute()` | retries ran out, no proof either way | "saving", never "done"; the due job finishes it and then confirms |
| `pending` | `failed` | `execute()` | a 4xx, a mismatch, or skipped after an earlier failure | an apology; the conversation goes to the desk with the TMS's code |
| `pending` | `superseded` | a later `decide()` | a newer decision on the same AWB (a re-attempt or return replaces older ones; an address replaces an older address) | nothing; the newer decision speaks |

### Rate tiers

The TMS allows 30 calls a minute per key. Our count lives in `tms_rate`, so it holds across restarts and Machines. Each tier gives way to the ones above it:

| Tier | Calls a minute | Used by |
|---|---|---|
| interactive | up to 30 | a turn a customer is waiting on, the desk's actions |
| outreach | up to 20 | an opener's shipment read, `npm run simulate -- --queue` |
| background | up to 12 | poll, sweep, `npm run simulate` |

A sweep that has used its 12 still leaves openers 8 calls and customer turns the last 10. A 429 means someone else is using the same key (the evaluators share the eval tenants' keys), so it also closes our count for that minute. The model has its own budget in the same table: 36 calls a minute by default (`LLM_RPM`), under NVIDIA's 40 for the account.

## Conversation states

A conversation has a phase (where the talk is) and a control (who talks).

```mermaid
stateDiagram-v2
  [*] --> awaiting_customer: the opener is sent
  awaiting_customer --> collecting: a detail is missing
  awaiting_customer --> confirming: a proposal is read back
  collecting --> confirming: a proposal is read back
  confirming --> collecting: a no, or new details
  confirming --> writing: a yes to the read-back
  writing --> resolved: the TMS shows the change
  writing --> collecting: a write failed, or the day is still to pick
  resolved --> confirming: a new change, read back
  resolved --> [*]
```

While a write is still pending, the conversation stays in `writing` and the customer hears that it's being saved, never that it's done. Two moves can happen from any phase:

```mermaid
stateDiagram-v2
  direction LR
  state "any phase" as ANY
  ANY --> opted_out: STOP
  ANY --> closed: abuse, or a newer conversation
  opted_out --> [*]
  closed --> [*]
```

- **To `opted_out`:** an exact STOP, a "stop messages" the customer confirms, the desk's opt-out, key 9 on a call, or the TMS reporting the shipment opted out. The opt-out is stored on our side first, then written to the TMS, then the bot sends one goodbye. After that nothing more is sent.
- **To `closed`:** abusive messages get a polite end, or a newer conversation started for the same AWB (outcome `superseded`).

The three asking phases (`awaiting_customer`, `collecting`, `confirming`) set `next_action_at`: the time of the one reminder, and after the reminder, the time of the hand-off to the desk. A reply clears it, and a new question from the bot sets it again.

```mermaid
stateDiagram-v2
  [*] --> bot
  bot --> human: a desk agent takes over
  human --> bot: the desk hands back,<br/>or leaves it for 5 minutes
```

Every takeover and hand-back adds one to `control_version`. A turn notes the version when it starts and checks it again before it saves a reply or sends a write. If the version changed, the bot sends nothing, and an opt-out still goes through. Only the desk agent holding the conversation (`control_by`) can act on it.

A takeover with nothing happening in it for 5 minutes goes back to the bot. An open takeover counts as desk time at ₹2 a minute, so 5 idle minutes already cost the ₹10 a whole rescue may cost. Either way back, the due job answers what the customer wrote meanwhile, or the clock towards the reminder and the desk starts again.

`needs_human` is a flag, not a control. It stops the reminders and shows the conversation first in the desk's queue, with the reason. Handing back clears it; a takeover that ran out keeps it, because nobody has dealt with it yet. Some reasons: `no_reply` after the reminder, `write_failed_<code>`, `reply_blocked` by the promise guard, `call_no_answer`, or the customer pressing 3 on a call. The customer who pressed 3 ranks first, and the bot stops messaging until the desk calls back. Next come customers who answered and got stuck, then the silent ones; within each group, second attempts, then the higher COD.

## Finding NDRs and reaching customers

The TMS feed is paged, and the pages move. New NDRs are added to the last page, and closed ones shift the later items towards page 1. So reading forwards skips NDRs ([TMS contract](docs/tms-contract.md#reads)). The poll reads from the last page back.

```mermaid
flowchart LR
  WH["TMS webhook<br/>ndr.created"] -->|"at most once in 20 s"| POLL
  T60["Every 60 s"] --> POLL["Poll: page 1 for the total,<br/>then from the last page back,<br/>until a page holds only known NDRs"]
  T1H["Every hour"] --> SWEEP["Sweep: every page,<br/>last to first"]
  POLL -->|"upsert by ndr_id"| NDRS[("ndrs")]
  SWEEP -->|"upsert by ndr_id"| NDRS
```

Then outreach sends the openers:

```mermaid
flowchart LR
  T30["Every 30 s"] --> PICK["Up to 5 NDRs never contacted,<br/>failed in the last 24 hours,<br/>newest first"]
  PICK --> CL{"Claim it"}
  CL -->|"another process<br/>has it"| SKIP["Skip"]
  CL -->|claimed| SH["Read the shipment"]
  SH --> ST{"Still an NDR?"}
  ST -->|"no: booked,<br/>returned or gone"| SKIP
  ST -->|yes| OPENER["The opener, unless<br/>the phone opted out"]
```

- The webhook is only a doorbell. Its body is never trusted, only its shape is logged, and it starts a poll.
- If the poll can't read a page, its next run reads down to that page. The hourly sweep reads every page anyway.
- Outreach claims the row before it reads the shipment, so two processes never both send an opener. If the TMS is down, the claim is given back and the run stops. A claim that still has no conversation after ten minutes means the app was stopped in between: it goes back too, if the feed still lists the NDR.
- Outreach never runs on an eval tenant: it would use the evaluators' quota. `OUTREACH_MODE` picks `fresh` (the default), `all` or `off`.

## Jobs

Six jobs run on timers in the app process. Each takes a lease in `job_leases` before it runs, held for four times its interval, so with two Machines each job still runs on only one. A run still going when its timer fires again is skipped.

| Job | Every | Runs when | What it does | Code |
|---|---|---|---|---|
| `poll` | 60 s, and on a webhook | `TMS_API_KEY` is set | New NDRs, from the last page back | `src/server/feed.ts` |
| `sweep` | 1 hour | `TMS_API_KEY` is set | Every page, for what a poll missed | `src/server/feed.ts` |
| `outreach` | 30 s | `TMS_API_KEY` is set, outreach not off | Openers, up to 5 a run | `src/server/feed.ts` |
| `due` | 15 s | always | Pending writes, takeovers left alone, messages still unanswered, the reminder, hand-offs | `src/server/engine.ts` |
| `calls` | 5 s | Twilio is configured | Places due calls, cancels the ones no longer needed | `src/server/calls.ts` |
| `telegram` | 2 s | a bot token is set | The outbox: bot and desk messages, in order | `src/server/telegram.ts` |

One pass of the due job:

```mermaid
flowchart TD
  S["Due job, every 15 s"] --> A["Writes still pending and quiet for 60 s"]
  A --> B["For each proposal: take the turn lease, send again with the stored keys,<br/>then the confirmation the customer is owed"]
  B --> H["Takeovers with 5 quiet minutes: back to the bot"]
  H --> C["Conversations past next_action_at,<br/>the bot in control"]
  C --> W{"Did the customer write<br/>while the desk had it?"}
  W -->|yes| T["Answer it, as one turn"]
  W -->|"no, and it's asking"| D{"Reminder sent yet?"}
  D -->|no| E["Re-check a proposed slot against the clock,<br/>send the one reminder, queue a Ring Rescue call"]
  D -->|yes| G{"A call still<br/>to come?"}
  G -->|yes| L["Wait until 30 minutes after it"]
  G -->|no| F["Hand to the desk: needs_human, reason no_reply"]
```

A reminder repeats the open question or the proposal, with one exception: "Which day and time?" goes out as an offer of the next slot ("Can we come on Thu, 24 Dec, in the evening?"), so a yes is enough. Silence is never taken as a yes. When a proposed evening has passed by the time of the reminder, the reminder offers what is still open. "Should we stop messaging you?" is never asked twice: at the reminder's time it goes to the desk instead.

## Ways in

```mermaid
flowchart LR
  W["Web chat<br/>/chat/:token"] -->|"signed link"| ENG
  TG["Telegram<br/>start code from the chat link"] -->|"webhook with a secret header"| ENG
  EV["Eval hooks<br/>/api/eval/conversations"] -->|"EVAL_HOOKS_ENABLED"| ENG
  PH["Phone call<br/>Twilio keypad"] -->|"signed callbacks"| ENG
  DK["Console<br/>/api/console"] -->|"desk session cookie"| ENG
  ENG["The engine<br/>startConversation, handleInbound,<br/>desk actions, phone actions"]
```

| Way in | Who can use it | How it's checked | How replies go out |
|---|---|---|---|
| Web chat | whoever holds the link | the link is the conversation id and a keyed MAC of it; a bad link gets the same 404 as a missing conversation | in the HTTP response |
| Telegram | the customer who pressed Start with the code from their own chat link | Telegram sends back the webhook's secret token in a header | the outbox job, every 2 s, in order |
| Eval hooks | evaluators, when `EVAL_HOOKS_ENABLED=true` | the TMS key in the body must work against the TMS | in the HTTP response; past 10 s, a newline every 10 s keeps the connection open |
| Phone | a customer still silent after the reminder, on the allowlist | Twilio's signature over the URL and parameters | spoken by Twilio from our TwiML |
| Console | anyone who opens it | a signed session cookie names the desk (like *Desk 3FA2*) for the audit log; CSRF checks on the console's own paths | through the engine, so the same checks apply |

### API by group

| Group | Routes |
|---|---|
| Health | `GET /healthz` (for Fly, no database), `GET /api/health` (commit, uptime, database, last TMS contact) |
| Eval hooks | `POST /api/eval/conversations`, `POST /api/eval/conversations/:id/messages` |
| Customer | `GET /api/chat/:token`, `POST /api/chat/:token/messages`, `GET /api/track/:token` |
| Webhooks | `POST /api/tms/webhook/:secret`, `POST /api/telegram/webhook`, `POST /api/voice/answer`, `/gather`, `/status` |
| Console reads | `GET /api/console/me`, `/queue`, `/conversations/:id`, `/live`, `/metrics`, `/calls`, `/brands`, `/brands/:brand/history`, `/events` (server-sent events), and `GET /api/home` |
| Console actions | `POST /api/console/conversations/:id/takeover`, `/handback`, `/messages`, `/actions`, `/reveal`; `POST /api/console/try` (a test parcel); `POST /api/console/calls/test-person`, `/calls/:id/now`; `POST /api/console/brands/:brand` |

The console's reads use stored records only. The desk's actions and test parcels are the only TMS calls made from the console.

## Ring Rescue

One keypad call for a customer still silent 30 minutes after the reminder, before the desk takes over. When calling hours hold it until 10:00, the desk waits too. It uses no speech recognition, no model and no recording.

```mermaid
sequenceDiagram
  autonumber
  participant DJ as Due job
  participant DB as Postgres
  participant CJ as Calls job
  participant TW as Twilio
  actor C as Customer
  participant V as Voice routes
  participant L as Ledger
  participant T as TMS

  DJ->>DB: the reminder goes, the call is queued for 30 minutes later
  CJ->>DB: due calls. Replied, opted out, with the desk or resolved? Cancel
  CJ->>CJ: number on the allowlist? Between 10:00 and 19:00 IST?
  CJ->>TW: create the call
  TW->>C: rings
  C-->>TW: picks up
  TW->>V: POST /answer, signed
  V->>DB: step 1, the slots offered
  V-->>TW: menu: 1 or 2 for a slot, 3 for a person, 9 to stop
  C-->>TW: presses 1
  TW->>V: POST /gather, step 1
  V->>DB: claim step 1, so a retried callback finds it taken
  V-->>TW: the read-back, press 1 to confirm
  C-->>TW: presses 1
  TW->>V: POST /gather, step 2
  V->>L: the same decide and execute as a yes in the chat
  L->>T: POST reattempt with its key
  T-->>L: booked
  V-->>TW: done, if the TMS answered within 3.5 s
  TW->>V: POST /status, completed
  V->>DB: the call ended, outcome booked
```

- **Every key acts once.** Each prompt carries its step number, and the step is claimed with the new state in one update. A callback Twilio retries for a step already taken gets the same answer and changes nothing.
- **A slow TMS isn't a lost booking.** If the write takes longer than 3.5 s, the caller hears "saving" and the chat confirms later. If the write fails, the conversation goes to the desk.
- **Keys:** when the conversation is waiting for a day, 1 and 2 are tomorrow evening and morning, or the next open day for each. 3 asks for a person, 9 stops messages. No key, or a wrong one, gets the menu once more. A second miss ends the call and sends the conversation to the desk.
- **Who gets dialled:** only numbers on `VOICE_ALLOWED_NUMBERS` (by default `VOICE_TEST_TO`), and a number a tester types for their own test call. A sandbox parcel's own number is never dialled, because every sandbox parcel shares one number that may belong to a real person.

```mermaid
stateDiagram-v2
  [*] --> waiting: a tester's call
  [*] --> queued: at the reminder
  waiting --> queued: at the reminder
  queued --> dialling: due and allowed
  dialling --> ringing: ringing
  dialling --> answered: picked up
  ringing --> answered: picked up
  answered --> ended: call over
  dialling --> ended: busy or failed
  ringing --> ended: no answer
  waiting --> cancelled: not needed
  queued --> cancelled: not needed
  ended --> [*]
  cancelled --> [*]
```

A call is dialled when it's due, the number is allowed, and it's between 10:00 and 19:00 IST (a tester's call can go at any time). A call still waiting or queued is cancelled when the customer has replied, opted out, gone to the desk or been resolved, or when a tester's newer call replaces it.

## The console

Nobody signs in. Home offers three modes, and each mode sees only its own pages:

| Path | Page | Mode |
|---|---|---|
| `/` | Home: today's numbers, and the choice of mode | anyone |
| `/customers` | Act as any customer in the queue, the Telegram QR code, live tracking | Customer |
| `/queue`, `/c/:id` | The desk's queue, and one conversation with its Why panel and takeover | Desk team |
| `/calls` | Ring Rescue | Desk team |
| `/live` | Live tracking | Desk team, Ops head |
| `/c/:id/report` | The full report, with name, phone and address | Desk team, Ops head |
| `/metrics`, `/brands` | Metrics, brand settings | Ops head |
| `/chat/:token`, `/track/:token` | The customer's own chat and tracking page | whoever holds the signed link |
| `/ui` | Every component in every state | Desk team, Ops head |

Known limit: a mode is a view, not access control. Anyone can pick any mode, and the server doesn't check it.

The pages update live, without polling:

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as App
  participant DB as Postgres
  participant W as Any write

  B->>S: GET /api/console/events
  S->>DB: LISTEN console
  S-->>B: hello, live
  W->>DB: insert or update a conversation, message, timeline event, write or call
  DB-->>S: NOTIFY console, the conversation id, from a trigger
  S-->>B: changed, with the ids batched every 250 ms
  B->>S: GET the changed conversations
  S-->>B: fresh views
```

The notification carries only the conversation id, and the page fetches what it shows. Every app process listens, so a second Machine's writes reach the first one's pages. If the app can't listen, the page polls every 15 s instead. A ping every 15 s keeps proxies from closing the stream.

## Where personal data goes

```mermaid
flowchart LR
  TMS[("TMS<br/>names, phones,<br/>addresses, orders")] -->|"feed items, shipments"| APP["The app"]
  APP -->|"everything, TMS keys encrypted"| PG[("Postgres")]
  APP -->|"masked text and our last question"| LLM["NVIDIA LLM"]
  APP -->|"bot and desk messages, to a linked chat"| TG["Telegram"]
  APP -->|"an allowed number, the spoken words"| TW["Twilio"]
  APP -->|"ids, counts, times, masked phones"| LOGS["Fly logs"]
  APP -->|"phones masked until Reveal"| CON["Console queue"]
```

| Where | What it gets | What it never gets |
|---|---|---|
| Postgres | The feed items as received, the messages, the TMS state. TMS keys are encrypted with AES-256-GCM and found by keyed hash. Opt-outs are keyed hashes. A tester's typed number is sealed, then cleared by a trigger when the call ends | A TMS key in plain text |
| NVIDIA LLM | The masked message and our last question in English | Phones, emails, UPI ids, digit runs, the customer's name and address as the TMS has them, keys, tools or any way to act. Known limit: a rare name with no sign (lower case, no cue) can slip through; the README's Known limits lists the cases |
| Telegram | The bot's and the desk's messages, for chats whose customer pressed Start with their own code | Anything from another conversation |
| Twilio | The number dialled and the words it speaks: the greeting, the menu and the read-back | A recording, speech, or a number not on the allowlist |
| Fly logs | Event names, ids, counts, times; phones as `91670•••21`; keys by their last 4 characters | Message text, names, addresses, keys, `Authorization` headers |
| Console | The queue masks phones. Reveal shows them and writes the look to the audit log. The report shows name, phone and address in full | |

Errors are logged by route and error name only, because a failed query's message can hold its parameters.

## Deployment

```mermaid
flowchart TB
  U(["Customers, desk, evaluators"]) -->|"HTTPS"| PX
  subgraph FLY["Fly.io, region sin (Singapore)"]
    PX["Fly proxy, HTTPS only"] --> M["One Machine, shared-cpu-1x, 512 MB<br/>node dist/server/main.js on port 8080<br/>the routes and the six jobs"]
    M --> DB[("Fly Managed Postgres")]
    REL["Release command<br/>node dist/migrate.js"] --> DB
  end
  subgraph OUT["Outside services, over HTTPS"]
    direction LR
    TMS["Dellivery TMS"]
    NV["NVIDIA API"]
    TGA["Telegram"]
    TWI["Twilio"]
  end
  M --> OUT
```

The TMS, Telegram and Twilio call back through the same proxy, on their webhooks. The proxy checks `GET /healthz` every 15 s. Fly secrets hold the database URL, the encryption key and the TMS, model, Telegram and Twilio keys. The release command applies the migrations before traffic moves to a new Machine.

- **One Machine on purpose.** One poller means two copies never race to message the same customer, and the bill stays near $9 a month. The design is still safe on two Machines: jobs and turns take leases, the budgets are counted in Postgres, keys are stored before the POST, and the live updates go through Postgres. The [runbook](docs/runbook.md#add-a-second-machine) has the steps.
- **`auto_stop_machines = "off"`**: the jobs must keep running when nobody is browsing.
- **The image** is built on Fly's builders from the two-stage `Dockerfile`. The first stage runs `npm ci` and the build. The second copies the build, the production `node_modules`, the migrations and the sample conversations onto `node:24-slim`. Node is the entry point, not npm, so SIGTERM reaches the process.

A deploy, and how the old Machine stops:

```mermaid
sequenceDiagram
  participant D as fly deploy
  participant F as Fly
  participant DB as Postgres
  participant N as New Machine
  participant O as Old Machine

  D->>F: the image, built from the Dockerfile
  F->>DB: release command, the migrations
  F->>N: start
  F->>N: GET /healthz until it answers ok
  F->>F: move traffic to the new Machine
  F->>O: SIGTERM
  O->>O: stop the jobs and new requests
  O->>O: let running turns finish, up to 85 s
  O->>DB: release its job leases, close the pool
  O-->>F: exit
```

Fly waits 90 s (`kill_timeout`) after SIGTERM. The app gives itself 85 s, then exits anyway. A turn that was still running is safe either way: the customer's message was stored first, and a write's key was stored before the POST.

## Migrations

The release command applies them in order before traffic moves. Each was added with the feature that needed it:

| Migration | What it adds |
|---|---|
| `drizzle/0000_init.sql` | `tenants`, `ndrs`, `shipments`, `conversations`, `tms_operations` (the ledger and its unique keys), `timeline_events`, `opt_outs`, `tms_rate`, `pincode_cache` |
| `drizzle/0001_timeline_append_only.sql` | The trigger that makes the timeline append-only |
| `drizzle/0002_phase2_agent.sql` | `messages`, `llm_calls`, `job_leases`; the conversation's context, reminder alarm and turn lease |
| `drizzle/0003_phase4_outreach.sql` | `ndrs.contacted_at`: the outreach claim |
| `drizzle/0004_phase5_console.sql` | `audit_log` (append-only), `control_by`, and the NOTIFY triggers for the live console |
| `drizzle/0005_phase6_brands.sql` | `brand_configs` |
| `drizzle/0006_telegram.sql` | The linked Telegram chat and the outbox's count |
| `drizzle/0007_calls.sql` | `calls`, one per NDR, with its NOTIFY trigger |
| `drizzle/0008_calls_typed_number.sql` | A tester's typed number, sealed, and the trigger that clears it when the call ends |

## Settings that change the shape

The full list is in the [runbook](docs/runbook.md#every-setting). These are the settings that turn whole parts on or off:

| Setting | Without it | With it |
|---|---|---|
| `DATABASE_URL` | The app doesn't start | Everything |
| `APP_ENCRYPTION_KEY` | The first hash or seal fails: no tenant, no chat link | TMS keys are sealed with it, and the keyed hashes and chat links derive from it |
| `TMS_API_KEY` | No live tenant: no poll, sweep or outreach (the hooks still work) | The live demo's feed and openers |
| `LLM_API_KEY`, `LLM_MODEL` | The rules alone; what they can't read is asked about | The model reads what the rules can't |
| `EVAL_HOOKS_ENABLED=true` | No eval hook routes | The two eval hooks |
| `WEBHOOK_SECRET` | No TMS webhook route; the 60 s poll alone | The doorbell |
| `TELEGRAM_BOT_TOKEN` | No Telegram | The webhook, the start links, the outbox |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | No calls; the desk takes the silent customers after the reminder | Ring Rescue |
| `SESSION_SECRET` | Desk names change at each restart | Stable desk names in the audit log |

## How it's tested

Each layer has its own tests. Only the live contract run and the model's eval need the network: the rest run on PGlite (Postgres in WebAssembly) and the mock TMS, with no account and no database to start.

| Suite | What it covers | Where |
|---|---|---|
| Unit | `src/core`: the parser, the masker, the policy, the templates, slots, metrics | `test/unit` |
| Integration | The real app against a mock TMS that can fail reads, hang, or commit a write and then lose its response | `test/integration`, `test/mock-tms/server.ts` |
| Contract | The TMS calls we rely on, against the mock, or against the live sandbox with `-- --live` | `test/contract/tms.contract.test.ts`, `npm run test:contract` |
| Browser | The pages, driven by Playwright; each file starts its own app | `test/e2e`, `npm run test:e2e` |
| Eval | The hard sets, scored for gold and unsafe | `test/eval/run.ts`, `npm run eval`, results in [the eval report](docs/eval-report.md) |

`npm run verify` runs lint, both typechecks, every Vitest suite, the build and the browser tests. `test/integration/outreach.test.ts` runs two app processes on one database to show that two Machines don't double-send. The two test configs sit beside the suites, in `test/vitest.config.ts` and `test/playwright.config.ts`, and the npm scripts point the tools at them.

## Trade-offs

Each choice bought something and cost something. The full reasoning, and the day each was made, is in [decisions](docs/decisions.md).

| Choice | What it buys | What it costs |
|---|---|---|
| One Machine, all state in Postgres | One poller, so two copies never race to message a customer. A restart, a second process and a rollback all see the same truth. About $9 a month | A deploy or a host failure pauses polling, reminders and the chat until the Machine is back. Nothing is lost, and the design is still safe on two Machines |
| Migrations only add | The previous image still runs on the new schema, so a rollback is just the old image | Nothing ever drops a column. Cleanup is a later, deliberate migration |
| One idempotency key per confirmed decision, stored before the first call; after a lost response, send again with it | A lost response, a retry or a restart still makes one TMS write | Every write needs its ledger row first, so the ledger has to be right. When the retries run out, the customer hears "We're saving this now" and the due job finishes the write |
| One rate limiter in Postgres, in tiers | Openers stop at 20 calls a minute and background reads at 12, so customer turns always have calls left | Background work slows down whenever customers are busy |
| Rules first; the model only reads, and code decides | Fast replies, fewer customers' words sent to a third party, and a model that can't book anything | Some customers get one more question. With the model out, the rules decide alone what to read back |
| Mask before the model | Phones and pincodes never reach it, and addresses are masked whenever a message reads as one | A rare name can still get through (the README's known limits) |
| Nothing written without a yes to a read-back | No write the customer didn't confirm | A booking takes two messages from the customer, or one if they say yes to the slot the reminder offers |
| Web chat and Telegram, not WhatsApp | No template approval to wait for | The customer has to open a link |
| No sign-in, three modes | People evaluating the pilot need no password | Anyone with the link can act on the sandbox tenant. Every action is in the audit log, and a rollout adds Dellivery's own sign-on |
| Keypad-only calls | The chat's own write path and yes rule, and a key can't be misheard | On the Twilio trial, only verified numbers ring |
| "Resolved" means the NDR closed in the TMS | The metrics don't flatter the bot | A customer who fixed an address but never picked a day shows as unresolved |
| Tests on PGlite and a mock TMS | `npm ci && npm run verify` works on a fresh clone with no account | The mock can drift from the TMS. One contract suite runs against both, and `npm run probe` re-measures the TMS |
