# Runbook

For whoever is on call for Dellivery NDR Rescue. Run the `fly` commands from the repo folder: `fly.toml` names the app.

Where to look first:
- `GET /api/health`: the commit, uptime, `database` (`ok` or `error`), `tms_last_contact` (the newest shipment read or TMS write we stored) and whether the LLM is configured. It reads only our database, so it doesn't use TMS calls.
- `fly logs`: one JSON line per event. `job_error` names a job that threw (`poll`, `outreach`, `sweep`, `due`, `calls`); `hook_error` a failed eval hook call. Logs carry no names, phone numbers, addresses, message text or keys.
- The console: every conversation's timeline shows each TMS attempt with its HTTP status, key and whether it was a replay.

## TMS down or slow

What the app does by itself:
- Every call gets 5 s. Network errors, timeouts, 5xx and 429 are retried with jittered backoff.
- The poll keeps a page it couldn't read and starts there on its next run, a minute later.
- Outreach gives an NDR back if anything fails after claiming it, so it's tried again later.
- A write that can't be confirmed is re-sent with the same idempotency key. When the retries run out, it reads the shipment to see whether the write landed. If it still can't tell, the customer gets "We're saving this now and will confirm here shortly." The due job (every 15 s) finishes the write later with the same key, so nothing is booked twice.
- A write the TMS refuses for good tells the customer and hands the conversation to the desk (reason `write_failed_<code>`).

What to do: usually nothing. If it lasts more than an hour, tell the desk and set `OUTREACH_MODE=off` (below) so no new openers wait on a TMS that isn't answering.

## LLM throttled or down

What the app does by itself:
- Model calls share one budget in Postgres, `LLM_RPM` a minute (36 by default, under NVIDIA's 40 for the whole account).
- A turn waits up to 10 s for budget and 12 s for an answer, then uses the rules' reading alone.
- When neither the rules nor the model can read a message, the bot asks a question or reads its understanding back. It never writes on a guess.
- The `llm_calls` table records every outcome (`no_budget`, timeouts), with no message text.

What to do: if throttling lasts, lower `LLM_RPM` or move to a paid endpoint. The free NVIDIA key is for evaluation only; a real rollout needs a paid one. Changing endpoints means changing `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`, with no code change.

## LLM model retired

What you see: every model call fails, and conversations lean on the rules and ask more often.

What to do:
1. Check that the candidate answers at all: `node --env-file=.env scripts/llm-ping.mjs <id>` prints the status, the latency and the reply, never the key. Then try it on the hard set before switching. Set `LLM_MODEL` to it in your shell and run `npx tsx --env-file=.env test/eval/run.ts hard`; a variable already set wins over `.env`. Switch only to a model that scores like the current one with 0 unsafe.
2. `fly secrets set LLM_MODEL=<id>`, plus `LLM_FALLBACK_MODEL` if that one went too. Setting a secret restarts the Machine.

## Database paused or in maintenance

What you see: `/api/health` reports `"database": "error"`, `job_error` lines appear, and hooks return 500.

What the app does by itself: jobs try again on their next tick. When the database returns, job and turn leases expire and work resumes. A write whose key was stored before the outage is finished with that same key, so nothing is double-booked.

What to do: check the cluster in the Fly dashboard (Managed Postgres). Nothing in the app needs a restart.

## TMS quota exhausted

Each key gets 30 calls a minute, counted per clock minute and shared with the evaluators on an eval tenant.

What the app does by itself: one limiter in Postgres, in three tiers:
- customer turns may use all 30 calls;
- openers stop at 20;
- background reads stop at 12.

A 429 closes the minute and the client waits out `Retry-After`.

What you see: openers arriving later than 30 minutes after the failed attempt.

What to do: keep `OUTREACH_MODE=fresh`, the default, rather than `all`. The limit is structural: one key handles roughly 450 to 900 NDRs an hour (`docs/discovery.md`). A national rollout needs a higher limit or a key per brand from the TMS team.

## Deploy

The first time (23 Dec 2026, flyctl 0.5.40), from the repo folder:

1. `fly apps create dellivery-ndr-rescue --org personal`
2. `fly mpg create --name dellivery-ndr-rescue-db --org personal --region sin --plan dev-256`. Without `--plan` and without a terminal it picks Basic, $38 a month; `dev-256` is the $4 one.
3. `fly mpg attach <cluster id> --app dellivery-ndr-rescue --hide-connection-string` sets `DATABASE_URL` without printing its password.
4. `node --env-file=.env scripts/fly-secrets.mjs` stages the other secrets.
5. `fly deploy --ha=false --build-arg GIT_COMMIT=$(git rev-parse --short HEAD)`. The release command runs the migrations first.
6. `node scripts/fly-webhook.mjs` registers the TMS webhook from inside the Machine. Run again with the same URL (23 Dec), the next NDR still got one delivery.
7. Check: `/api/health` shows the commit and `database: ok`, `fly status` shows one Machine, then `npm run smoke -- --url https://dellivery-ndr-rescue.fly.dev` and `node scripts/t31.mjs --url https://dellivery-ndr-rescue.fly.dev`.

Later deploys are step 5, then step 7's checks. A blue-green deploy starts the new Machine, waits for its health check, then stops the old one, which finishes its turns on SIGTERM, so there is one Machine again. Any deploy or `fly secrets set` restarts the app.

## Roll back a deploy

1. `fly releases --image` lists each release with its image.
2. `fly deploy --image <image of the last good release> --ha=false`
3. Check that `/api/health` shows the old commit.

Migrations only add tables and columns, so older code runs on the newer schema. Never roll the database back.

## Rotate a key

| Secret | How | What happens |
|---|---|---|
| `LLM_API_KEY` | `fly secrets set LLM_API_KEY=...` | Restart; nothing else |
| `SESSION_SECRET` | `fly secrets set SESSION_SECRET=...` | Each open console gets a new desk name. A conversation a desk held stays held under the old name, and any desk can hand it back |
| `WEBHOOK_SECRET` | Set it, then `node scripts/fly-webhook.mjs` to register the new URL with the TMS | The old URL answers 404; the poll still finds every NDR within a minute |
| `TMS_API_KEY` (live) | Set it, then `node scripts/fly-webhook.mjs`: the webhook belongs to the old tenant | A new key is a new tenant. Open conversations keep writing with the old key, which is stored encrypted, so revoke the old key only after they close |
| `TELEGRAM_BOT_TOKEN` | @BotFather's `/revoke` gives a new token; `fly secrets set TELEGRAM_BOT_TOKEN=...` | Restart. The app calls `setWebhook` again with the new token, and the old token stops working at once. Linked chats stay linked: the chat ids don't change |
| `TWILIO_AUTH_TOKEN` | Twilio's console: make a secondary token, promote it; `fly secrets set TWILIO_AUTH_TOKEN=...` | Restart. Callbacks signed with the old token get 403 until the new one is set, so a call in progress may end without its last steps |
| `APP_ENCRYPTION_KEY` | **Don't**, without a migration | It derives the key that decrypts stored TMS keys and the keyed hashes of phones and AWBs. A new value makes stored keys unreadable, and opt-outs stop matching the customers who sent STOP. A rotation needs a script that re-seals and re-hashes with both values loaded. It isn't written |

## Telegram

The bot sets its own webhook at start (`https://<FLY_APP_NAME>.fly.dev/api/telegram/webhook`). To check it from inside the Machine, without the token in your shell:

```sh
fly ssh console --app dellivery-ndr-rescue -C "node -e \"fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/getWebhookInfo').then(r=>r.json()).then(j=>console.log(j.result.url?'webhook set':'no webhook','pending',j.result.pending_update_count,j.result.last_error_message||''))\""
```

- **No Telegram card on the Customers page.** The log says `telegram_setup_failed` with `getMe` (a bad token: revoke and set a new one) or `setWebhook`. Setup runs again every minute.
- **Messages don't arrive in Telegram.** `telegram_send_failed` gives the status. 403 (the customer blocked the bot) or 400 (a chat Telegram doesn't know): the chat is unlinked, and the web link still works. 401: the token was revoked; set the new one. 429: Telegram's flood limit, and the next run carries on.
- **Turn it off.** `fly secrets unset TELEGRAM_BOT_TOKEN`. The webhook route goes (404) and the Customers page shows no card. Telegram retries a while, then drops the updates.

## Ring Rescue calls

Ring Rescue calls a customer still silent 30 min after the reminder, once, through Twilio. The secrets:

| Secret | What it is |
|---|---|
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | The Twilio account. Without both, Ring Rescue says calls are off |
| `TWILIO_FROM_NUMBER` | The number the calls come from |
| `VOICE_TEST_TO` | The test person's phone (+91 and ten digits). Read when a call is placed; shown masked, never stored |
| `VOICE_ALLOWED_NUMBERS` | The only numbers dialled, comma-separated, besides one a tester types in for their own test call. Unset: `VOICE_TEST_TO` alone |
| `VOICE_TRIAL_UNSIGNED` | `true` on a trial account (below) |
| `VOICE_PUBLIC_URL` | Only off Fly: where Twilio reaches the app. On Fly it is `https://<FLY_APP_NAME>.fly.dev` |

Stage them, then deploy, so the Machine restarts once: `fly secrets set --stage TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_FROM_NUMBER=... VOICE_TEST_TO=... VOICE_TRIAL_UNSIGNED=true`. Type them in your own shell; they never go in a file.

There is no webhook to set up in Twilio's console: each call carries its URLs.

- `POST /api/voice/answer?call=<id>&t=<token>`: the TwiML when the customer answers, the opener and the menu.
- `POST /api/voice/gather?call=<id>&t=<token>&step=<n>`: each key, and each silence. A replay of the same step gets the same TwiML and acts once.
- `POST /api/voice/status?call=<id>`: Twilio's status callback. The final one ends the call once.

Every request must carry Twilio's signature (`X-Twilio-Signature`, HMAC-SHA1 of the URL and the sorted parameters with the auth token); anything else gets 403 and the log says `voice_rejected`. A trial account sends its TwiML fetches unsigned, through Twilio's proxy: with `VOICE_TRIAL_UNSIGNED=true` an unsigned answer or gather passes only with the call's own token and the call's and account's ids. The status callback is always signed.

- **A call didn't go out.** The log says `call_failed` with Twilio's error, phone numbers removed, and the conversation goes to the desk. A trial account dials only verified numbers: a tester's own number fails with "Twilio's trial rings only verified numbers" (Twilio's 21219) until it is verified in Twilio's console or the account is upgraded. A sandbox parcel is never dialled: it stays queued as "Sandbox: not dialled". A real customer waits for 10:00 to 19:00 IST.
- **A tester can't add a test person.** The page says why: not an Indian mobile, a number a TMS parcel carries, that number's three calls today, today's twenty typed calls, or that number already in a call. The caps start again at midnight IST.
- **Keys pressed but not taken** ("No key pressed" twice, then the desk). Twilio received no digits and reports no error. On the trial's route to an Indian mobile, wait for the menu to end, then hold each key for a second (it worked on 24 Dec).
- **Calls go out but nothing moves on Ring Rescue.** Twilio can't reach the app, or its signature fails. Look for `voice_rejected`; after rotating the auth token, set the new one here too.
- **Try it locally.** `cloudflared tunnel --url http://localhost:8080` gives a temporary https URL. Start the app with `VOICE_PUBLIC_URL` set to it (and `VOICE_TRIAL_UNSIGNED=true` on a trial), add a test person, then stop the tunnel.
- **Turn it off.** `fly secrets unset TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN`. Ring Rescue says calls are off and nothing is dialled. Conversations carry on as before: the reminder, then the desk.

## Turn outreach off

`fly secrets set OUTREACH_MODE=off`. No new openers go out. Conversations already started still get replies, their one reminder and the hand-off to the desk.

There is no switch that silences those too; `fly scale count 0` stops the whole app, eval hooks included. A STOP from a customer always works, with one goodbye, then silence.

## Add a second Machine

`fly scale count 2 --region sin`

It's safe by design, and T33 runs two app processes on one database:
- Jobs take a lease in Postgres, so only one Machine runs each.
- Each conversation's turns take a lease, so two Machines never answer the same message.
- The TMS and LLM budgets are counted in Postgres.
- Idempotency keys are stored before the POST.
- The console's live updates go through Postgres `LISTEN/NOTIFY`, so they reach both Machines.
