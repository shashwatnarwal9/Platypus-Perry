# Walkthrough for the interview

Three parts: a role-play explaining a wrong reschedule to Ritu, built on a real trace; the scoping trade-offs, each with what we gave up; and what to measure in week 1, with the number that pauses the rollout.

## 1. A wrong reschedule, explained to Ritu

**What is real here.** The trace is our system's own output: the engine, the TMS mock and the console's Why panel (`GET /api/console/conversations/:id`), replayed on 23 December with the parser as committed in `4c027dc` and the model's minute of calls used up. The AWB is a sandbox one and the customer is made up; no real customer was affected. We found the bug ourselves while preparing this walkthrough ([build log](build-log.md), 23 Dec). In the role-play I tell it as if it happened in the pilot.

### The trace

Times in IST.

```
18:10  Bot       Namaste ... Hamara courier aap tak nahi pahunch paaya. Aapke liye kaunsa din aur time theek rahega? ...
18:11  Customer  kal subah nahi, shaam ko        [rules_after_no_budget: says no; wants the delivery; tomorrow morning]
18:11  Bot       Theek hai. Delivery Thursday, 24 Dec ko subah mein hogi. Sahi hai?
18:13  Customer  haan                            [rules: says yes]
18:13  Bot       Ho gaya. Aapke order ki delivery Thursday, 24 Dec ko subah mein hogi.
```

The Why panel of the booking:

- **Understood:** "kal subah nahi, shaam ko" ("tomorrow, not the morning, the evening"), read as "says no; wants the delivery; tomorrow morning" by `rules_after_no_budget`: the model had no calls left that minute, so the rules read it alone.
- **Read back:** "Theek hai. Delivery Thursday, 24 Dec ko subah mein hogi. Sahi hai?"
- **Yes:** "haan", 18:13.
- **Rule:** "A re-attempt is written only after the customer says yes to the day and slot read back to them."
- **TMS:** one write, key `DLVS070DD5F2:reattempt:5e392ab4-…`, 200 on the first attempt in 4 ms, not a replay. The shipment's next attempt: `{"date":"2026-12-24","slot":"morning"}`.

The same conversation on the fixed parser: after "kal subah nahi, shaam ko" the bot asks "Aapke liye kaunsa din aur time theek rahega?"; "kal shaam" gets the read-back "Delivery Thursday, 24 Dec ko shaam mein hogi"; "haan" books `{"date":"2026-12-24","slot":"evening"}`.

The two paths side by side. The red box is the step that went wrong; every other step did what it was built to do.

```mermaid
flowchart LR
  subgraph BEFORE["23 Dec, the parser in 4c027dc"]
    direction TB
    A1["kal subah nahi, shaam ko"] --> B1["Model: no calls left this minute"]
    B1 --> C1["Rules alone: tomorrow, morning"]
    C1 --> D1["Read-back: Thursday, morning?"]
    D1 --> E1["haan"]
    E1 --> F1["Booked: 24 Dec, morning"]
  end
  subgraph AFTER["The fixed parser"]
    direction TB
    A2["kal subah nahi, shaam ko"] --> B2["Model: no calls left this minute"]
    B2 --> C2["Rules: a no next to a time, so ask"]
    C2 --> Q2["Which day and time suits you?"]
    Q2 --> R2["kal shaam"]
    R2 --> D2["Read-back: Thursday, evening?"]
    D2 --> E2["haan"]
    E2 --> F2["Booked: 24 Dec, evening"]
  end
  BEFORE ~~~ AFTER
  classDef wrong fill:#fde2e1,stroke:#c0392b,color:#000
  class C1 wrong
```

### The script

**Me:** We booked a customer's re-attempt for the morning after they had told us "not the morning, the evening". That's our mistake, not the customer's and not the courier's.

**Me:** On Wednesday at 6:11 in the evening the customer wrote "kal subah nahi, shaam ko": tomorrow, not the morning, the evening. At that minute our AI model had used up its calls, so our backup rules read the message alone. They picked up "tomorrow" and "morning" and missed that the "no" was about the morning. We replied "OK, delivery Thursday 24 December, in the morning. Is that right?" The customer said "haan", yes, and we booked Thursday morning.

**Ritu:** How do you know that's what happened?

**Me:** Every booking has a record behind it, the Why panel in our console. It shows the customer's words; how we read them and what read them (here the backup rules, because the model was out of calls); the exact message we read back; the yes and when it came; and the TMS's answer: one booking, accepted first time, for 24 December, morning. None of it is pieced together afterwards.

**Me:** Who was affected: one customer, and the courier who would have knocked on an empty door on Thursday morning. That matters: half our NDRs are already on their second failed attempt, so a wasted attempt brings a return closer. The Why panel records which reader read every message, so I searched every booking since go-live that the backup rules read alone: this is the only one with a "no" in the customer's words.

**Me:** What is fixed. For the customer: our desk took over the chat, confirmed the evening, and moved the booking to Thursday evening before the courier went out. The customer has a message with the new time. For the cause: the backup rules now leave out any day or time next to a "no", in Hindi, Hinglish, Tamil and English, and when they can't tell which day or time is meant, the bot asks "which day and time suits you?" instead of guessing. I replayed this exact conversation on the fixed version: the bot asks, the customer says "kal shaam", and it books Thursday evening. We added 24 test messages, 14 of which the old version read wrong, and two whole conversations, one with no model and one where the model times out, that read back the morning before and book the evening now. Then we re-ran our test sets with the rules alone: 1,200 sample conversations and 224 with a deliberately flaky TMS, all passing, nothing unsafe.

**Me:** What stops a repeat. Four things. The rules now ask when they're unsure. Testing the fix, we found a second way a refused time could come back: a customer says no to the read-back but names no new time, and the old read-back came again. Now a no always gets a question, never the same read-back. Every booking still needs a yes to a message that names the day and the time, in the customer's language. Before rollout the model moves off the free trial key to a paid one, so it runs out of calls far less often. And for the first weeks your desk reads 50 conversations a day, with the bookings the backup rules made alone at the top of the pile.

**Me:** What I need from you. First, a decision: when the model is out, do we keep booking from the backup rules, or send every booking to the desk until it's back? I'd keep booking, because the rules now ask when unsure and the desk is already stretched, but they're your customers, so it's your call. Second, about an hour a day of a desk lead's time for that daily read, and a message to me the same day when a booking looks wrong. Third, approval for the paid model before rollout: at paid prices it adds under 3 paise a conversation.

**Ritu:** So can this happen again?

**Me:** It can, two ways, and I'd rather you hear them from me. One: a misread plus a careless yes. If a customer writes something the rules don't understand while the model is out ("evening is impossible for me": "impossible" isn't a "no" to our rules), the bot can still read back the wrong time, and a customer who says yes without reading gets it. What limits it: the read-back names the day and time, the customer can change the booking twice in the same chat before a person takes over, and the daily read catches what slips through. Two: a desk agent booking by hand. In the console an agent picks the day and time; we run the same checks (no Sundays, at most three days out, one booking per decision), send the customer a message naming what was booked, and record who booked it. But nothing compares the agent's pick with what the customer wrote. And an agent who books in the TMS directly, outside the console, bypasses all of it: it shows up only in the TMS, as a second booking. That's why duplicate bookings are the first number I watch, and why I'd ask that pilot shipments be booked only through the console.

## 2. Scoping trade-offs

- **Rules first, the model second.** The rules read plain messages ("kal shaam", "yes", a pincode) alone; the model reads anything with a word the rules don't know, a "not", a contrast, or two possible days or times. That keeps replies fast, keeps the free key's 40 calls a minute for the messages that need it, and sends fewer customers' words to a third party. *Gave up:* when the model doesn't answer, the rules decide alone what to read back. The wrong reschedule in part 1 is the price; the rules now ask instead of guessing.
- **A read-back and a yes before every write.** Nothing is booked, changed or returned until the customer says yes to a message that names the day and the time. *Gave up:* one more message per booking, so one more chance for the customer to drop off. And it relies on the customer reading it: a careless yes gets through.
- **Web chat and Telegram, not WhatsApp.** Customers get a signed chat link, and can carry the same conversation on in Telegram. WhatsApp needs a business account and approved templates for the opener and for anything sent more than 24 hours after the customer's last message. *Gave up:* the channel customers actually answer on, so our reply rates say little about WhatsApp's. A Telegram bot can't write to anyone first, so the customer still starts from the link.
- **The free model key.** *Gave up:* throughput (40 calls a minute for the whole account) and permission: the key is for evaluation only. Production needs a paid endpoint; the Metrics page already prices one.
- **One Machine in Singapore.** One server, within the budget of about $9 a month, and one poller, so two copies never race to message the same customer. *Gave up:* availability. A deploy or a host failure stops the poller, the reminders and the chat until the Machine is back. Nothing is lost, because every conversation lives in Postgres and the feed catches up, but a customer can wait a few minutes.
- **New NDRs only.** Outreach contacts NDRs that failed after go-live or in the day before it. A message about a failure from last week confuses people, and the quota (30 TMS calls a minute) is better spent reaching new NDRs within 30 minutes. *Gave up:* the backlog of older open NDRs, which stays with the desk.
- **Opt-outs read strictly.** A bare "STOP", "stop karo", "बंद करो" or "நிறுத்து", or a message that plainly names our messages ("stop messaging me", "message band karo"), opts out at once, with or without the model. Anything less plain goes to the model; if the model is out, the bot asks once and a yes opts out. *Gave up:* some customers get one more message than they wanted. *Kept:* "delivery stop karo" is read as a request to cancel the delivery, which needs a yes, never as an opt-out.
- **One phone call, keypad only.** A customer still silent 30 minutes after the reminder gets one call, between 10:00 and 19:00, that speaks the opener and takes keys: 1 and 2 for the next two slots, 3 for the desk, 9 to stop. The choice is read back and books only on a 1 to confirm, through the same write path as the chat. *Gave up:* speech. Someone who wants to explain an address, or can't use a keypad, goes to the desk. No speech recognition, no model and no recording, so a customer's voice is never transcribed or stored. And on a trial telephony account only verified numbers ring; a rollout in India needs a TRAI 1601-series number through an Indian provider.

## 3. What to measure in week 1

| Measure | How it's counted | Where it comes from | What makes me act |
| --- | --- | --- | --- |
| Contacted within 30 minutes | Openers sent within 30 minutes of the failed attempt ÷ NDRs that failed after go-live | Metrics page | Under 95% on any day: check the quota and the feed |
| Reply rate by language | Conversations with at least one customer message ÷ conversations opened, for Hindi, Hinglish, Tamil and English | Metrics shows how many replied; by language it's still a query on the conversations | One language 15 points under the others: its opener goes to a native reader |
| Duplicate bookings | Shipments whose TMS timeline shows more re-attempt bookings than we made for them | A nightly check of every pilot shipment, one TMS call each on the background budget; still to write. Our own side is covered by the chaos run: 224 of 224 with exactly one TMS event per write | Any. It must be 0 |
| Wrong bookings | A desk lead reads 50 conversations a day, bookings read without the model first, and marks each booking right or wrong against what the customer wrote | The Why panel of each conversation; a shared sheet | One: a review like part 1, the same day. Two in a day: pause |
| Opt-out rate | Customers who opted out ÷ customers contacted, by brand and language | The timeline's opt-out events | Above 3%, or rising three days running: rewrite the opener or change its timing. On WhatsApp, many blocks also lower the sender's quality rating |
| Takeovers by reason | Hand-offs to the desk by reason (message still unclear, asked for a person, asked for a discount again, pincode refused twice, changed the booking twice, a failed write, no reply), plus takeovers the desk started itself | The timeline's hand-off events. A takeover the desk starts itself has no reason recorded | "Unclear" above 10% of conversations: read them, because that's where the reading fails |
| Re-attempts delivered | Re-attempts that ended in a delivery ÷ re-attempts booked | Not measurable yet: the TMS doesn't send us delivery results. Until it does, the Metrics page counts re-attempts booked | Needs Ritu: a daily file or an API field with the result |
| Cost per rescue | (Model + messages + calls + desk time) ÷ shipments rescued, with and without desk time | Metrics page. The model costs ₹0 on the free key; the page also shows what a paid endpoint would cost | Above ₹10, Ritu's line for finance |

**The number that pauses the rollout: one duplicate booking.** Couriers are penalised for a double booking, and the design says it can't happen: one idempotency key per confirmed decision, and the chaos run proves it on our side. So one duplicate means either our guarantee broke or someone booked outside the console, and we stop until we know which. Pausing is `fly secrets set OUTREACH_MODE=off` (`docs/runbook.md`): no new openers, while conversations already open still get their replies, their reminder, their one call and the desk. Unsetting the telephony secrets stops the calls too. Two wrong bookings in one day's read of 50 pause it the same way.

Not in week 1: the RTO rate and re-attempt success. They need the delivery results and four weeks of data (targets: RTO from 31% to under 24%, re-attempt success above 70%, median time to resolve under 2 hours).
