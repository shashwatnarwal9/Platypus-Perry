# Unit economics

What it costs to rescue a failed delivery, which way of working saves the most, and what the pilot has to measure. Written for Ritu and for finance.

**This is a forecast.** No real customer has had a message from the bot yet, so how many will answer is assumed, and every assumption is marked below. The arithmetic is in `src/core/economics.ts`, Metrics shows the first table, and a test keeps this page equal to the code.

## The answer

Let the bot do everything it can for everyone: the first message, one reminder, one phone call. Then spend desk minutes in this order, and stop where they no longer pay:

1. Customers who asked for a person, or got stuck.
2. Silent customers on their **second** failed attempt. Almost half of those parcels go back, so a call is worth its cost.
3. Silent customers on their first failed attempt, only when the desk has nothing else to do.

The queue already sorts this way. For every 1,000 failed deliveries it should rescue 467 at ₹5.35 each. The desk phoning everyone rescues 230 at best, at about ₹35 each.

## The plans compared

Per 1,000 failed deliveries. Each row adds one step to the row above it.

| Plan | Rescued | Cost | Cost per rescue | RTO rate | Freight saved, less the cost |
|---|---:|---:|---:|---:|---:|
| Today: the desk phones everyone | 230 | ₹8,000 | ₹34.71 | 31% | ₹1,251 |
| The first message | 263 | ₹256 | ₹0.97 | 25% to 30% | ₹10,316 |
| + one reminder | 323 | ₹365 | ₹1.13 | 24% to 29% | ₹12,586 |
| + one phone call | 403 | ₹456 | ₹1.13 | 22% to 28% | ₹15,740 |
| + the desk for whoever asks or gets stuck | 440 | ₹1,150 | ₹2.61 | 21% to 27% | ₹16,519 |
| **+ the desk for silent second attempts** | **467** | **₹2,500** | **₹5.35** | **21% to 27%** | **₹16,680** |
| + the desk for every silent customer | 495 | ₹3,810 | ₹7.70 | 20% to 26% | ₹16,050 |

- **The bot is the cheap part.** The message, the reminder and the call together cost ₹456 per 1,000. Desk time is four fifths of the recommended plan's bill.
- **The three rows without the desk aren't whole plans.** A customer who asks for a person gets one, so the cheapest plan I'd run is the one at ₹2.61.
- **Why the desk stops at second attempts.** Phoning a silent customer costs ₹8, and one in four picks up, so a rescue costs about ₹50. It saves about ₹56 of freight on a second attempt and ₹25 on a first.
- **The last step is close.** It adds 27 rescues and ₹161 per 1,000, for ₹1,350 more spent. If finance wants the lowest cost per rescue instead, stop at ₹2.61.
- **Below 24% is within reach, not promised.** The low end of each range says today's calls come too late to change the 31%, as the brief describes. The high end says they already help as much as they can, and that every refused parcel goes back whatever we do.

## What it costs to run

A month of the recommended plan. The pilot pack arrives at 400 failed deliveries a day, which is the middle column.

| | 1,000 a month | 12,000 a month | 60,000 a month |
|---|---:|---:|---:|
| Messages | ₹370 | ₹4,437 | ₹22,184 |
| AI, at a paid price | ₹15 | ₹176 | ₹882 |
| Phone calls | ₹80 | ₹960 | ₹4,802 |
| Desk time | ₹2,035 | ₹24,424 | ₹1,22,119 |
| Server, database, phone number | ₹1,031 | ₹1,031 | ₹1,031 |
| **Total** | **₹3,531** | **₹31,029** | **₹1,51,018** |
| **Per rescue** | **₹7.56** | **₹5.53** | **₹5.39** |

The same 12,000 deliveries phoned by the desk cost ₹96,000. The TMS allows 30 calls a minute per key, enough for 450 to 900 failed deliveries an hour, so the last column still fits on one key.

## How sure is this?

| Case | Answer the message | Answer the reminder | Pick up the call | Rescued | Cost per rescue | RTO rate |
|---|---|---|---|---:|---:|---|
| Low | 25% | 10% | 25% | 367 | ₹8.26 | 23% to 29% |
| Expected | 40% | 15% | 35% | 467 | ₹5.35 | 21% to 27% |
| High | 55% | 20% | 45% | 544 | ₹3.79 | 19% to 25% |

A rescue stays under ₹10 in all three, and the same plan wins in all three. The return rate is the open question, and the share of customers who answer decides it.

What could change the plan is the desk, not the bot. Phoning silent second attempts pays only while the desk reaches at least 22% of them, at 4 minutes each; I assumed 25%. Below that, stop at ₹2.61.

## What goes in

| Input | Value | Where it comes from |
|---|---|---|
| Reasons, and first or second attempt | 2,000 failed deliveries, 1,015 of them on the second attempt | Counted in the pilot pack |
| Fixed, of customers who answer | 66% in the chat; 45% on a keypad, which can't take an address | The pack's sample conversations, by reason: 50 of 89 not reachable, 55 of 61 address, 47 of 47 asked for later, 31 of 37 cash not ready, 0 of 45 refused |
| Messages in a chat | 3 | The opener, the read-back, the confirmation. The 179 test chats on the live site average 3.4, reminders included |
| Price of a message | ₹0.115 plus GST | WhatsApp's utility rate for India |
| AI | ₹0.03 a chat | Measured tokens at $0.10 and $0.50 per million, if the model read every message |
| Phone call | 1 minute at ₹0.38 plus GST | All 7 answered calls on the live site took under a minute. [Plivo's India price](https://www.plivo.com/voice/pricing/in/) |
| Desk time | ₹2 a minute | Assumed: about ₹20,000 a month for 170 hours |
| Desk minutes on one customer | 4 | **Assumed** |
| Customers who answer | See the three cases | **Assumed** |
| Of those who write, the share who need a person | 1 in 10, counted as cost and never as a rescue | **Assumed** |
| Customers the desk reaches by phone | 35% today; 25% once a message, a reminder and a call went unanswered | The client brief; the 25% is **assumed** |
| Parcels that go back | 20.2% after a first failed attempt, 45.5% after a second | [ClickPost's figures for India](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india). On the pack's mix they give 33%, close to Ritu's 31% |
| Re-attempts that deliver | 70% | The client's own target |
| One return | ₹175 | The middle of the brief's ₹150 to ₹200 |

For comparison, Delhivery sells a similar service, messages and AI calls, at [₹5 per failed attempt](https://help.delhivery.com/docs/smartndr), which is ₹5,000 per 1,000.

## What changed in the product for this

- A takeover nobody uses goes back to the bot after 5 minutes. Fourteen takeovers on the live site had charged 3,423 desk minutes for about 2 minutes of work.
- Handing back answers what the customer wrote meanwhile, or restarts the clock. Before, the bot went quiet for good.
- The desk waits for a call that calling hours hold back, instead of cancelling it.
- The reminder offers a slot ("Can we come on Thu, 24 Dec, in the evening?"), so one "yes" books. The forecast counts this as nothing, because nobody has measured it.
- The queue puts customers who answered before silent ones.
- Phone minutes count in the cost per rescue.

## What would lower it further

Each needs a decision, so none is built.

- **A second automated call the next day.** About 330 customers per 1,000 are still silent after the first. If half as many pick up, that's 58 calls at ₹0.45 and about 26 more rescues, near ₹1 each against ₹50 at the desk. Today's rule is one call per delivery.
- **A message on the morning of the re-attempt.** ₹0.14 a booking, about ₹63 per 1,000. Every 5 points it adds to the re-attempts that deliver take about 0.7 of a point off the RTO rate.
- **The slot offer in the first message.** If the reminder's offer gets more answers than the open question does, move it there.

## What the pilot measures first

1. Of the customers we message, how many answer, and how many more after the reminder and the call.
2. How many silent second attempts the desk reaches, and its minutes on each, from takeover to hand-back. At 3 minutes instead of 4, a rescue costs ₹4.26.
3. Re-attempts that deliver. The TMS doesn't tell us yet, and the RTO rate can't be proven without it.

Metrics already shows who replied, and the desk's minutes are in its cost per rescue. After two weeks I'd put the measured figures into `src/core/economics.ts` and draw this page again.
