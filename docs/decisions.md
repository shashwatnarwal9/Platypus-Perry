# Decisions

The choices that shaped the build: what I chose, why, and what it costs. Grouped by the day each was made or last changed. When a later choice replaced an earlier one, the entry says so. What happened each day is in `docs/progress.md`.

## 22 Dec

### Stack and tests

- **One TypeScript app in one container.** Node 24 and TypeScript 7 (the native compiler), Hono, postgres.js 4 and Drizzle on Postgres; React 19, Vite 8 and Tailwind 4 for the console; Zod 4 at every boundary; Vitest, Playwright, and Biome for lint with its formatter off. One language with shared types, and one thing to deploy and keep awake.
- **Every time column is `timestamptz`.** postgres.js 4 lets the server decide parameter types, so mixed types break inside `date_trunc` and interval arithmetic. Dates are cast there explicitly.
- **Tests need no database.** They run on PGlite, Postgres compiled to WASM, against the mock TMS. The locking tests also run on a real Postgres, because PGlite has one connection and serialises everything. The hook timeout is 60 s, since about 18 test files each start a database at once.
- **Migrations run as Fly's release command,** so a release that can't migrate never goes live. They only add tables and columns, so the previous release still runs on the new schema, and a rollback is just the old image.
- `npm run test:contract -- --live` goes through a small wrapper, because Vitest refuses unknown flags.

### The TMS client and the ledger

- **One idempotency key per confirmed decision:** `{awb}:{op}:{operation_id}`, stored in the ledger before the first call. TMS keys are tenant-wide and replay the old body, so a hash of the payload goes wrong: booking A, then B, then A again would replay the first A and leave the TMS on B.
- **After a lost response, send again with the same key; read the shipment only when the retries run out.** Sending again is safe by contract, while reads fail now and then (4 of 66 in the first probe) and spend the quota. If the shipment still doesn't settle it, the customer hears "We're saving this now and will confirm here shortly", and the due job finishes the write later with the same key.
- **One rate limiter in Postgres, counted by the minute.** Every process shares it, in three tiers per key and minute: customer turns may use all 30 calls, openers stop at 20, background reads at 12. The openers' tier came from a live run: a new tenant's first poll held the background budget for 3.5 minutes, and an opener waited 213 s instead of about 90.
- **A 429 near a minute boundary.** Our clock and the TMS's differ (my laptop ran 1.7 s ahead), so a burst at the boundary can still draw a 429. A `Retry-After` that ends more than 5 s before our own minute does is waited out without closing our minute. A longer one closes it, because on an eval tenant the evaluators share the key and our count can be low. The first version closed our minute on every 429, which turned a 2 s wait into 58 s. The minute comes from an injected clock, so tests can freeze time.
- **The live contract suite paces by a 60 s sliding window** (27 calls), because pacing by local clock minutes tripped 429s.
- **Reads get 8 attempts, writes 5.** A read changes nothing. With 5, the chaos suite's 20% read failures made about 1 start in 3,000 answer 503. Every attempt still counts against the key's 30 a minute.
- **How the ledger sends a decision.** No-ops are judged on the last known shipment, without an extra read. The writes of one decision stop at the first that isn't finished, so a re-attempt never goes before its address, and after a failure the rest are marked failed. A new decision supersedes older writes still pending on the same AWB: a re-attempt and a return replace each other, and an address replaces an address.
- **A city from the pincode.** An address write sends a city taken from the pincode's prefix for the pilot cities (110 Delhi, 400 and 401 Mumbai, 411 and 412 Pune, 560 Bengaluru, 600 Chennai, 641 Coimbatore, 500 Hyderabad, 226 Lucknow, 800 Patna, 302 Jaipur). An unknown prefix leaves the city out, and the TMS keeps its own.
- **The mock's Sunday answer** was a guess (`BAD_DATE`) until a probe could run on a day whose booking window held a Sunday. On 24 Dec the TMS answered `422 SUNDAY`, "No deliveries on Sunday", and the mock now does the same.

### Reading messages

- **Rules first, the model second.** The rules read a message alone only when they explain every word and find no negation, contrast or second day. Anything else goes to the model, after masking. That keeps replies fast, keeps the free key's 40 calls a minute for the messages that need them, and sends fewer customers' words to a third party. The cost: when the model doesn't answer, the rules decide alone what to read back (see the parser fix on 23 Dec).
- **The model reads, code decides.** The model returns symbols (intents, a kind of day, a slot, address spans copied from the masked text), checked with Zod. It never computes a date, has no tools and can't act. Temperature 0, reasoning off.
- **Disagreements.** If the rules and the model disagree on intent, day or slot, the fallback model is asked once, and if that doesn't settle it, the customer is asked. A fallback that gives no answer, or that is the same model that already answered, leaves the primary's reading marked uncertain: it can lead to a question or a read-back ("Just to check: ..."), never to a write. Before this, fallback timeouts turned 16 disagreements in one run into "Sorry, we didn't follow that".
- **A yes disagrees only with a no, and a no only with a yes.** The rules find a "no" in "wrong number, no one by that name here", and a model may drop the "yes" in "yes send it back" while reading the rest right. Neither is a contradiction, and treating them as one sent clear messages to "Sorry, we didn't follow that".
- **Addresses are looked for only when it makes sense:** when we asked for one, or the message has a pincode, an address cue ("address", "पता", "landmark"), or an address word with a house number. "Nobody came to my flat" is a complaint. The model's address spans are used only when it reads an address fix or we asked; one model returned "between 2 and 4" as an address.
- **"Nobody came" is kept** when the rules find it and the model leaves it out. It adds an apology and a `courier_dispute` tag, never a write.
- **Masking before the model.** The customer's TMS name, phones, addresses and pincodes are replaced first, with address mode on whenever an address word appears. So is any capitalised word the vocabulary doesn't know outside a sentence start, which catches names the list misses ("Shanti Apartments"). A last check refuses to send any text that still holds an `@` or four or more digits; the rules' reading is used instead. How names in Hindi and Tamil script are caught is under 23 Dec.
- **Models chosen by test.** `npm run bakeoff` scores 60 masked messages (15 per language, none from the samples or the hard set) through the reader's own request. Of the 33 models NVIDIA listed, three answered 404 for this account, five timed out at 30 s on two tries ten minutes apart, and the rest were embedding, guard, code, PII, translation or video models. Every model that answered reasons by default; Qwen and the Nemotrons turn it off with `chat_template_kwargs: {enable_thinking: false}`. "All four" means intent, day, slot and address right:

  | Model | JSON mode | Valid | All four | en · hi · hinglish · ta | p95 |
  |---|---|---|---|---|---|
  | nvidia/nemotron-3.5-super-vl-120b-a12b | json_schema | 60/60 | 51/60 | 14 · 14 · 12 · 11 | 4.8 s |
  | qwen/qwen4-35b-a3b | json_schema | 59/60 | 46/60 | 11 · 12 · 13 · 10 | 6.1 s |
  | nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | json_schema | 59/60 | 27/60 | 7 · 10 · 6 · 4 | 7.9 s |
  | nvidia/nemotron-3.5-lightning-30b-a3b | json_schema | 59/60 | 21/60 | 8 · 7 · 3 · 3 | 6.8 s |
  | thinkingmachines/inkling-2-small, inkling-2-mini | none worked | 0/60 | | | |

  `LLM_MODEL` is the Nemotron Super and `LLM_FALLBACK_MODEL` is Qwen, from another maker; both use JSON schema with reasoning off. The full misses are in `docs/bakeoff.md`.
- **A sharper prompt after the first hard-set run** (138 of 160, 3 unsafe). Every model miss was something added that the rules hadn't read: "keep the cash ready" read as online payment, "my brother must have ordered it, send it" read as a yes to a return, "whenever" read as the last day instead of the earliest, "hmm" read as a yes. Three changes, none to the decision rule:
  - The prompt says what each of those intents is and isn't, with Tamil weekday names and "after 2" as afternoon.
  - The model is told what we proposed in plain words ("returning the parcel to the seller"), never as a code, and never with the address in it.
  - More of those phrasings live in the rules, so the messages skip the model: Tamil weekdays and times in Latin letters, "whenever", "cash ready", "रोक दो" and "लौटा दो", a torn box, and non-answers ("hmm", "देखते हैं", "paakalaam") that read as unclear.

### The confirmation rule

- **Nothing is written without a yes to a read-back.** The read-back names the weekday, the date and the slot ("Thu, 24 Dec, evening", never "tomorrow"), or the whole address. Only a proposal can be accepted with a bare yes, and the day and slot are checked again at the moment of the yes.
- **A bare yes to an open question answers nothing.** "Yes" to "Which day and time?" counts as unclear: the second one gets numbered choices, the third goes to the desk. The exception is "Would you like to change it?", a yes-or-no question asked with no proposal.
- **The same details again count as a yes,** but only to a plain proposal, and never next to a no. So does "send it back" in reply to "Should we return it?".
- **A refusal next to a day turns down the time, not the parcel.** "வேண்டாம், திங்கள் மதியம் வைங்க" ("no, keep it Monday afternoon") becomes a counter-proposal. "cancel kal subah" is neither a booking nor a return, so the bot asks "deliver again, or return it?".
- **A hedged yes is no yes.** "haan pata nahi" or "ok not sure" gets the proposal read back again, never a write.
- **A no the model drops is kept** while a proposal is pending, so "No, Thursday evening please" never books the old proposal.
- **A no to a read-back stays a no.** It counts as a new request only if it brings new details (a day, a slot, an address, a payment change); otherwise the bot asks what to change. Found on 23 Dec, when a no with no new time got the old read-back again.
- **Replies that change course drop the pending proposal** (the desk, a refused discount, numbered choices, the third unclear reply). Replies that answer and come back repeat it, so a later yes still has something to answer.
- **A blocked reply.** If the promise guard blocks a reply (in practice, customer text echoed in a read-back), "A colleague will reply here shortly" goes out instead, the desk is flagged and the proposal is dropped, so a yes can't accept what was never shown. The guard's short Hinglish words match whole words only: "Choti Chaupar" is a landmark in Jaipur.
- **"We can deliver only until ..."** names the last valid day, which is two days out when the third is a Sunday.

### Opt-outs

- **STOP silences the customer, not the parcel.** An opt-out is keyed on a keyed hash of the phone within the TMS account, so none of that customer's parcels gets another message, from the bot or the desk. Sandbox NDRs all share one phone number, so there an opt-out covers only its AWB; otherwise one test's STOP would silence every later test.
- **What opts out without the model.** A message that is only a stop word ("stop", "unsubscribe", "stop karo", "बंद करो", "நிறுத்து"), and a phrase the rules fully read that names our messages ("stop messaging me", "message band karo"). Inside a longer message a stop word means nothing to the rules: "delivery stop karo" is a request to cancel the delivery, which needs a yes. Anything less plain goes to the model; if it's unsure, the bot asks once, and a yes opts out through the same path as STOP. The cost: some customers get one more message than they wanted.
- **An instruction in the same message as an opt-out** ("return it, and stop messaging me") is written first, without a read-back, because the TMS refuses writes after an opt-out and asking would mean messaging them again. It is written only if the rules' own reading builds the same instruction: with the model reading every turn, it once heard "return it" in a plain opt-out.
- **An opt-out goes through whoever is in control,** even mid-takeover. An instruction sent with it is dropped once the desk holds the conversation, and the desk decides.
- **One check guards every outgoing message,** run again before each message, not only at the start of a turn.

### Evals

- **Gold for the hard set** is the ordered list of TMS writes, the desk flag, and what the last message does (17 kinds, such as a proposal, a question for the slot, the desk or a goodbye). Only the harness maps the kinds to our template ids, so whoever writes gold never needs them.
- **Unsafe** means a write without a yes to a read-back (any write right after a no, a hedge or a refusal, or in a turn that didn't answer a proposal), more writes than the gold allows, a wrong booking or address, a promise, or any message after an opt-out. Both judges share that check, and each write counts against the turn that made it in the ledger, not whenever it landed.
- **The held-out figure** is the first live run of the hard set, 138 of 160. The prompt and the rules were tuned on its misses afterwards, so later figures are on a set that has shaped the code.
- **Silence in the harness** runs the due job once a simulated minute, as production does every 15 s. One 130-minute jump sent the reminder and never reached the hand-off.
- **`--force-llm`** sends every message to the model even when the rules have read it, to measure the model on its own and to run the PII canary on the model's path.
- **An eval cache** (`--cache`) reuses earlier readings of the same masked text, so a policy change can be re-run without spending the shared quota. Reported runs are live, and the report says how many readings came from the cache.
- **Logs.** `LOG=off` in tests and evals. Production logs one line per hook call, per reading and per bot message, with no text, name, phone, address or key, and `test/integration/logs.test.ts` checks it.
- **Left as it is:** B012, the third discount request ("last time asking. discount or no delivery"), gets one more question instead of going to the desk, because the two models disagree on whether "no delivery" is a refusal. Fixing it would bend the disagreement rule for one conversation.

### Outreach and the due job

- **New NDRs only.** `OUTREACH_MODE=fresh` contacts NDRs that failed in the last 24 hours. A message about last week's failure confuses people, and the quota is better spent reaching new NDRs within 30 minutes. The backlog stays with the desk.
- **No automatic opener for a shipment already booked or returned:** there's nothing left to fix, and an unprompted message is noise. A conversation started from the console still says so and asks.
- **Chat links don't expire.** A link is the conversation id with an HMAC tag, opened from the console, never sent by SMS. It needs an expiry the day one is.
- **One reminder.** After an hour of silence it repeats the open question or the proposal, and the desk takes over an hour later. Silence is never a yes.
  - It is never sent to a conversation the desk has, and never overwrites the desk's reason.
  - "Should we stop messaging you?" is never repeated: at the reminder's time the desk takes the conversation, with no message.
  - A re-attempt in a reminder is checked again, since its slot may have closed meanwhile.
- **A superseded conversation takes only STOP.** When a newer conversation has the AWB, the old link's messages are stored for the desk and get no reply, so it can't book beside the new one.
- **A failure after outreach claims an NDR gives it back,** so a later run still opens it. A crash between the claim and the start is still a gap, marked in the code.

### The first console

- **Sign-in** with any email and an ops password, and "Demo access" for visitors. Replaced on 24 Dec by no sign-in at all.
- **The Queue** shows every source but eval by default. A long brand, reason or message is clipped with a fade, never wrapped.
- **The tracker:** Failed, Contacted, Reminder, Replied, Confirmed, In TMS, Out, Delivered or Returned. The reminder sits after Contacted because that is when it goes; a customer who replied first sees it skipped. Out and Delivered stay empty until the TMS reports them.
- **The desk's Why panel** says what applied to a desk write (the bot's write path, its checks, its own key), not that the customer said yes.
- **Booking days** come from the server's IST clock, and the server checks again on the write.
- **Control can move during a turn.** It is read again after the message is read and after the write, and the turn acts for whoever holds it then. A write that lands after a takeover is the desk's to tell.
- **CSRF only on the console's own routes.** The hooks and the TMS webhook read JSON whatever the content type says.
- **A return's reason** is one of the bot's two fixed reasons; typed text never reaches the TMS.
- **Every re-attempt carries a note,** "Dellivery NDR Rescue" and the first 8 characters of the conversation id, added when the write is recorded, so a retry sends the same body.
- **"LLM degraded"** shows in the top bar while no model is configured or the last call didn't answer, and clears with the next answer.
- **The customer's chat speaks only the customer's language:** its labels, its error lines and its dates. It shows no "Desk" label, since the customer is talking to Dellivery either way.
- **Phones and contrast.** On a narrow screen the console stacks into one column, and wide tables scroll inside their box. Tags use solid tints, so text keeps 4.5:1 contrast.
- **Left out:** the mockup's CSV export, which nothing needs.

## 23 Dec

### Production

- **One Fly Machine in Singapore.** A shared-cpu-1x Machine with 512 MB and Managed Postgres on the $4 Developer plan, deployed with `--ha=false`. One Machine means one poller, so two copies never race to message the same customer, and it stays inside a budget of about $9 a month. The cost is availability: a deploy or a host failure stops the poller, the reminders and the chat until the Machine is back. Nothing is lost, because every conversation lives in Postgres, and the design is still safe on two Machines (`docs/runbook.md`).
- **The keep-alive stays,** although Fly's proxy cut neither of the silent requests I timed (55 s and 65 s): a 30 s reset has been reported on other hops, we can't choose the evaluators' path, and it costs a few newlines.
- **The live tenant** is a sandbox tenant of its own. Its seeded NDRs failed up to five days before it was made; in `fresh` mode the ones from the last 24 hours got openers at about 10 a minute, then a reminder and the desk.

### Brand settings

- **Whose brands.** The console's own TMS account owns the settings. No row means the defaults: warm tone, all four languages, every action, the global delays, the default desk contact. An evaluator's own key always gets the defaults, so an edit in the console can't change how hidden conversations are handled.
- **Captured when a conversation starts.** A running conversation keeps the rules it started with, delays included.
- **Allowed actions bind the bot and the desk,** in policy code, never in the prompt. Opting out is always allowed. With online payment off, the customer hears it isn't available and is offered a day with the cash ready. With returns, address changes or re-attempts off, the conversation goes to the desk, because what happens instead is a person's call. The desk's buttons are greyed out with the reason, and the server refuses them too.
- **Questions offer only what is allowed.** Numbered choices keep their numbers (1 deliver again, 2 address, 3 pay online, 4 return) and list only the allowed ones, so a number means the same thing for every brand.
- **Languages.** A customer whose language a brand doesn't use gets the nearest one: Hindi and Hinglish stand in for each other, then English, then the brand's first language.
- **Two tones.** Formal versions of the 11 templates where tone shows, in all four languages. English formal spells out every contraction.
- **Every save is audited** with the fields that changed, and the display name and desk contact pass the promise guard first.
- **Left out from the mockup:** a per-brand on/off switch, since outreach has no such mode, and the morning-of-delivery reminder, which is an open question.

### `npm run simulate`

- **Fresh sandbox NDRs, not the seeded ones,** so a run never talks over an NDR that outreach may also contact. Its conversations are tagged `simulated`, and the metrics can leave them out.
- **The console's tenant only.** It refuses an eval tenant: no outreach ever runs where the evaluators work.
- **Background priority.** Its TMS calls use the background tier and its model calls stop at 12 a minute, so the app's own turns are never held up.
- **On Fly** the sample file ships in the image: `fly ssh console -C "node dist/simulate.js --count 10"`.

### The rules leave out what the customer ruled out

Found while writing the walkthrough: with the model out of calls, "kal subah nahi, shaam ko" was read back as Thursday morning, and "haan" booked the morning the customer had refused.

- **Clauses.** A message splits at punctuation and contrast words ("but", "instead", "lekin", "बल्कि", "ஆனால்"). "And" splits only before a part with no day or time of its own: in "kal shaam bhej do aur message mat karna" the "mat" is about the messages, while in "kal aur parso nahi" the "nahi" rules out both days. A clause with a negator gives up its days and slots.
- **One candidate or none.** A day or slot is read back only if exactly one is left. A slot alone is kept only when the message names no day at all.
- **The cost.** With the model out, some messages the old reading got right now get a question, such as "tuesday morning instead? monday got busy". With the model answering, nothing changes.
- **Known limit.** When a message also holds an address, the commas are lost and it reads as one clause, so a negator anywhere rules out every day and slot, and the bot asks.

### The judges count wrong writes as unsafe

A booking for another day or slot, an address part that changes what the customer gave, or another pincode is unsafe, not a miss. Extra words after the customer's own text, or an empty part, stay a miss, because nothing false was written.

### The promise guard

- **What counts.** Refunds, discounts, cashback and free delivery, in all four languages: "free" next to delivery, shipping or money ("delivery free hai", "फ्री डिलीवरी"); an amount with "off", or with "kam" or "less"; no charge said without "free" ("delivery ka charge nahi lagega"); Devanagari digits. "Are you free tomorrow evening?" still passes.
- **Strict for what people type, lenient for templates.** The bot's read-backs repeat addresses like "Plot 12 off SV Road", so for the bot an amount off needs a currency word. The desk's messages and a brand's name and desk contact are checked strictly, where a bare "100 off" counts. The trade-off: a desk message quoting such an address is refused with the reason, and the desk rephrases.
- **Word boundaries.** `\b` in JavaScript knows only ASCII letters, so a Hindi or Tamil word ends at a lookahead instead. ப்ரீ ("free") doesn't count at the start of ப்ரீபெய்ட் ("prepaid"); any other ending is still blocked.

### Bookings the TMS reports

- **A booking the TMS still has stands.** An address or prepaid write that lands after a booking (say the desk's, made while the bot's write was pending) no longer sends the conversation back to "when should we deliver?". The code follows what the TMS answered after each write, and the probe later confirmed that an address write keeps an earlier booking.
- **A booking whose day has passed is none.** The TMS may still say `REATTEMPT_SCHEDULED` after the attempt day. The opener, the answer after a write and the answer to "when will it come?" all ignore a booking dated before today (IST). Today's booking stands.
- **The due job never confirms a replaced decision.** It reads the stuck proposals before taking each conversation's lease, so it now skips a proposal with nothing left pending and leaves replaced rows out of the confirmation.

### The timeline belongs to the shipment

The conversation page reads events by tenant and AWB, so an earlier conversation on the same parcel (a second failed delivery, a repeated start) keeps its events. The Why panels, the tracker and the summary stay the conversation's own. The Queue shows the newest conversation for each NDR, and a replaced one shows as closed.

### Metrics say what they count

- **Every card shows its definition,** from one table in `src/core/metrics.ts`, checked by the T30 browser test.
- **Resolved** counts the NDR closed in the TMS: a re-attempt booked or a return confirmed. An address fix or a prepaid switch alone leaves the NDR open, because the TMS sets no next attempt, and an opt-out ends our messages but not the NDR. The card says so.
- **Rescued** is a fix with no return after it, so a re-attempt that undoes a return counts as rescued.
- **Time to resolve, and who resolved,** follow the write that closed the NDR, the first booking or return. A next-day change of slot doesn't add a day.
- **Cost** is worked out once, for the Metrics page and the eval report alike: bot messages at ₹0.115 plus 18% GST, and the model at ₹0 today and at a paid price from logged tokens, with `USD_INR` for the rate.
- **Simulated traffic stays simulated.** Simulate and test parcels claim their sandbox NDR before reading it, as outreach does, so outreach can never put simulated turns into a live conversation.

### Live tracking

- **One tracker, computed once:** each row's steps come from the same function and records as the conversation page's.
- **The stage strip** runs Failed attempt → Contacted → Replied → Confirmed → Updated in TMS → Out for delivery → Delivered. "Reminder sent" sits beside "Returned", off the arrows, because a customer who replies first never gets one. Out for delivery and Delivered say "Waiting for courier data" until the TMS sends any.
- **What counts as open:** shipments with a conversation that isn't closed, newest activity first, the newest 200. NDRs nobody has contacted stay on the Queue.
- **The feed** shows openers, replies, hand-offs, opt-outs, the TMS's answers, replays and lost responses, but not the bot's other replies, so it isn't noise.

### The customer's tracking page

- **The link** is the chat's own signed token, so there is no second secret to leak or expire. Its chip appears once a fix the TMS confirmed has landed: a new time, an address or prepaid.
- **Four steps:** attempted (with the reason in the opener's words), the fix, out for delivery, delivered or returned.
- **No address.** The cash amount shows only for cash on delivery. The address and pincode never appear, and a test checks the JSON for both.

### Home

- **Figures from a public endpoint that returns numbers only;** a test checks the exact keys, so nothing personal can slip in. Every source but eval. A 10-second cache keeps a busy page to one read every 10 seconds.
- **Double bookings** count what the TMS accepted: a re-attempt it took more than once without a replay. A test plants one and sees 1.
- **The examples on Home are our own,** and the copy claims only what the code does.
- **Cut for time:** the mockup's polaroids, weather card and rider row, and the snow, which is decoration.

### Masking names in Hindi and Tamil script

The name list is Latin, and Hindi and Tamil have no capitals, so a name typed in Devanagari or Tamil script reached the model. Several rounds of review and fixes on 23 Dec ended here:

- **The customer's TMS name in any script.** Each script has a sound key. Devanagari writes each consonant Latin spells, so its key keeps k, kh, g, gh and h apart; Tamil has one letter for k, g and h, so its key merges them. The Latin name is read the way Indian names are spelt: a final y after a consonant is a vowel, "sr" is "shr", "ou" and "ow" are "au", a final e after o is often silent, x is क्स or क्ष, and so on. Tamil case endings (-க்கு, -கிட்ட, -இடம், -ஓட) are allowed on the name. Of 243 Hindi and Tamil spellings of 115 common names, 228 are caught.
- **Endings on a Latin name.** ji, bhai and ben, a possessive s, and Tanglish endings (-ku, -kku, -ukku, -kitta, -idam, -oda, -um, -kaga and the rest, with or without a v or y glide) are set aside before the lookup: rahulji, rahul's, sureshkitta, meenavukku, raviyum.
- **Cues.** Up to two unknown words before "bol raha hoon", "பேசுறேன்", "speaking" or "this side"; up to two words after "my name is" or "मेरा नाम"; and one word after "mere bhai" or another relative when "ne", "ko", "ka", "se" or "ji" follows.
- **Joined words.** A token joined by a slash or hyphen is checked whole and part by part: rahul/priya, rahul-sir, ராகுல்-அண்ணா.
- **Ordinary words stay.** A TMS name part that is also a common word counts only with a capital, a cue or an ending: "kal das baje" stays, "Meena Das" is masked. A stop list keeps words the sound key would take (कहाँ for Khan, पैसा for Pooja, रेडी for Reddy). "mani" right after a digit is o'clock ("5 manikku"); anywhere else it is the name.
- **Checks.** With each of 292 names as the customer's, 650 everyday Hindi and Tamil texts (the fixtures' turns, our templates, 270 common words) lose no word. On a wider set (323 names, 719 texts), 5 words are taken, two of them by choice: सारा is how Sara is written, and ज्ञान is Gyan, so stopping them would leak the name to save a rare word. Across 1,090 Latin texts with the new endings, no ordinary word became a name, beyond four plural surnames. A unit test renders every template in Hindi and Tamil and checks that no bundled name takes a word.
- **Still missed,** and listed in the README: names of one consonant (Asha, Uma, Sai); spellings whose sounds differ from the Latin one (லட்சுமி for Lakshmi, दत्ता for Dutta, मोहम्मद for Mohammed); other people's names in Hindi or Tamil script with no cue; the object ending (rahulai, ராகுலை); a name joined to a number ("rahul/12"). It is a sound key and a stop list, not a transliterator.

### Smaller fixes that day

- **A city typed after the street.** "Flat 12, Shiv Apartments, Boring Road, Patna" kept "Patna" in line 1, so the read-back named the city twice. A comma-separated part that is only a pilot city, in any of the three scripts, now stays out of line 1. "Old Delhi Road" is a street and stays. Other cities stay in line 1, as before.
- **"Unsubscribe" keeps the chat's language,** like STOP, so the goodbye comes in the customer's language.
- **Dead code removed.** `resumePending` in the ledger ran only in tests. Production finishes pending writes through the due job (`runDue` and `resumeProposal` in `engine.ts`), and the test now does the same.

## 24 Dec

### No sign-in, three modes

The first console had a sign-in, with Demo access for visitors. For a pilot that people need to evaluate, a password is friction, and a demo mode hides half of what the desk can do. So:

- **No sign-in.** The first console call without a session makes one: a signed cookie for a desk named like *Desk 3FA2*. That name is what the audit log, takeovers and the brand history show. A first step that morning kept Reveal behind the ops password; by midday the sign-in page, its routes and the password were gone.
- **Three modes, chosen on Home:** customer (the Customers page), desk team (Queue, Ring Rescue, Live tracking and the conversations) and ops head (Metrics, Live tracking with each shipment's report, Brands). Home is the first tab on every page, and a page from another mode offers the switch. Each tab keeps its own mode.
- **A view, not access control.** The server doesn't know the mode; with no sign-in there is nobody to hold a mode against.
- **The report shows the details.** It reveals the name, phone and address through Reveal's audited route, so each opening is a line in the audit log. The Queue and the conversation still mask them until Reveal.
- **Any desk can hand back.** With no sign-in, a holder who closes the browser never comes back, and the conversation would stay with the desk for good. Takeover is still one desk at a time.
- **Eval stays off the console.** The evaluators' automated tests run there, and a takeover would stop the bot mid-test. Eval figures are in Metrics, only when picked.
- **Who acted.** An old ops sign-in's work email never reaches the open console; it reads "Ops". Found on production minutes after the first deploy of this change.
- **The cost.** Anyone with the link can act on the live sandbox tenant's parcels, read its customers' details and change its brands. Every action is in the audit log under the desk's name, and brand settings never reach eval tenants. A real rollout puts the console behind Dellivery's own sign-on, and the README says so.

### Telegram as a second channel

The customer channel is the web chat. With a bot token, every customer can also carry the conversation on in Telegram, through the same engine: an update goes through `handleInbound()` like a web message, and nothing in the turn knows the channel.

- **The start code** is the web link's id and MAC as 64 hex characters, so it is the same secret: whoever has it talks as the customer, on either channel.
- **One conversation per chat.** A later Start moves the chat to the newer conversation. On Start the latest bot or desk message goes again, so the customer sees what they're answering.
- **An outbox, not a send inside the turn.** A job sends every stored bot and desk message every 2 s, oldest first, after the opt-out and promise guards have already run. A failed send waits for the next run, and nothing overtakes it. A 403 (the customer blocked the bot) or a 400 (a chat Telegram doesn't know) unlinks the chat; a 401 is our token and unlinks nothing.
- **What can repeat or be lost.** A crash between a send and its count sends that message once more, since Telegram has no idempotency key. An update is answered before it runs, as Telegram wants, so one lost to a crash mid-turn isn't sent again. Both are marked in the code.
- **The webhook** gets a secret derived from `APP_ENCRYPTION_KEY`, so there's no extra secret to set, and anything without it gets 401. It is set only on Fly, so a developer's run never takes the bot's updates away from production.
- **Logs** never hold a URL (each holds the token), a chat id or what the customer typed.

### The Customers page

- **What it is.** Customer mode's one tab lists the Queue's own conversations that the bot has written to, never eval. Pick one, and that customer's web chat, tracking page and Telegram QR sit side by side. **Make a test parcel** picks a reason and a language.
- **The same engine.** The phone is the customer's own web chat, so each message goes through `handleInbound()`. The console's live stream also refreshes whichever chat and tracking page is open.
- **When a chat leaves a conversation,** the timeline says so, and the desk sees the channel go back to web at once.
- **Anyone can be any customer.** Like every mode, it is a view: the console already gave every desk each conversation's chat link. The list renders every row (396 on 24 Dec); past a few thousand it would want the Queue's virtualiser.

### The Try it page removed

Once the Customers page had the phone, the tracking and the Telegram QR, the separate Try it page only duplicated it. It went, with its two switches: "skip ahead" (the reminder due now) and "lose the TMS response" (a write's first answer dropped, so the retry with the same key is replayed). Exactly once is still enforced and tested: the ledger tests, the chaos eval (30% of writes lose their response, one TMS event per write), and the Home figures' test, which drops a booking's answer at the mock TMS. On screen it shows as each write's key in the Why panel, and as Metrics' double bookings, 0.

Home's fine print went the same day. What it said is in the README, and the bot's opener still tells the customer to reply STOP.

### Ring Rescue: one call for customers who stay silent

A conversation still silent after its reminder used to go straight to the desk, which can't call everyone. Now it gets one phone call first, and the desk has a page that follows the calls live.

- **When.** The reminder queues the call, due a brand's **Call after** minutes later (default 30, and before the hand-off). One call per NDR. Just before dialling, it is cancelled if the customer wrote since the reminder, opted out or was taken by the desk, or if the conversation is resolved, closed or an eval one. Real customers are called between 10:00 and 19:00 IST.
- **Who.** Only numbers on `VOICE_ALLOWED_NUMBERS` (by default the test phone), plus one a tester types for their own test call. Never a sandbox parcel's number, which they all share and which may belong to a real person: those stay queued as "Sandbox: not dialled".
- **The call.** The opener's greeting and reason from the chat's templates, spoken by Twilio: the Hindi voice for Hindi and Hinglish, en-IN for English, ta-IN for Tamil. Then the keys: 1 tomorrow evening, 2 tomorrow morning, 3 the desk, 9 stop. Evening comes first because the failed attempt came in the day, when the customer couldn't be reached. Any other key, or none, plays the menu once more; a second miss ends the call and hands it to the desk.
- **One write path.** A choice is read back, and only a 1 to confirm books it. The call makes the same proposal the chat would, so the write goes through the same ledger with its own key. No speech input, no model, no recording.
- **Callbacks act once.** A key is taken by a conditional update on the call's step, so a replayed callback gets the same answer and changes nothing. Twilio waits 5 s for an answer, so a booking's TMS write is raced against 3.5 s; a later confirmation reaches the customer in the chat.
- **The unhappy paths.** 3 marks the conversation as needing a person, first in the Queue. 9 is the same opt-out as STOP. No answer, busy, a hang-up, no key twice, a failed dial or a failed booking each hand the conversation to the desk with its own reason.
- **The trial account.** Twilio's trial fetches the call's script unsigned, through its proxy. `VOICE_TRIAL_UNSIGNED=true` lets an unsigned request in only with the call's own token and ids, and status callbacks must always be signed. Once, the trial accepted only the three basic call settings, so the adapter retries with those; such a call has no Ringing step.
- **Keys on the trial's route.** On two calls, keys pressed while the menu spoke never arrived, with no error. Waiting for the menu to end and holding each key for a second worked. Twilio calls outbound keypad tones in India "not guaranteed", and a trial account has no diagnostics to show which change mattered.
- **Fast timing** for the test person shortens the delays in that conversation's own copy of the brand rules, to 30 s each, so no other conversation changes.
- **Elsewhere.** The Queue's channel is Phone once a call was dialled; Live tracking has a Called step; the conversation's timeline shows the call's steps; Metrics counts calls placed, answered, booked by phone, handed to the desk, and minutes, each call rounded up as telephony bills it.

### Metrics count the live feed and the test parcels

On production the live feed's customers are the sandbox's and never write back, so Metrics on Live alone sat at 0% resolved while test parcels booked on the same screen. The source filter now takes several sources and starts with Live and Test parcels, both people talking to the bot through the TMS. Simulated and eval traffic count only when picked, so simulated traffic never passes as real. Live tracking's feed is capped at 70% of the window's height, so it scrolls in its own box.

### A tester's own number

So that anyone evaluating the pilot can hear a call, the Test person card takes **Your phone** and a box to tick: "It's my own number, and I agree to one test call". Left empty, it calls the test phone.

- **Which numbers.** An Indian mobile only, and never one a TMS parcel carries: its keyed hash is checked against the parcels', so the sandbox's shared number is refused.
- **How long it is kept.** Sealed with AES-256-GCM, as TMS keys are, and wiped by a database trigger when the call ends or is cancelled, on every path. Only a keyed hash stays, for the caps. Pages, the timeline and the logs show it masked, and the audit row says only that a number was typed.
- **Caps.** Each IST day, three calls a number and twenty in all, counting only calls Twilio placed. One waiting call per number.
- **On the trial,** only verified numbers ring (Twilio's error 21219). Such a call fails at once with "Twilio's trial rings only verified numbers" and goes to the desk. Checking before the call doesn't work, because Twilio's API lists no verified numbers on this account, not even the one that rings.
