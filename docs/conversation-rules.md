# Conversation rules

What the agent does with each kind of customer message, and what it writes to the TMS. Code, tests and the eval report cite these by row ("row 22"). The parser (`src/core/parse.ts`) and the model decide what a message means; the policy (`src/core/policy.ts`) does what its row says.

One rule sits above the table: nothing is written to the TMS until the customer says yes to a read-back of exactly what will be written. The opt-out (row 20) is the only write that goes through at once.

| # | The customer | The agent | TMS write |
|---|---|---|---|
| 1 | Gives a day and a slot | Reads it back as a proposal | One re-attempt, after a yes |
| 2 | Gives a day only | Asks: morning, afternoon or evening? | None yet |
| 3 | Gives a slot only, or says "anytime" or "as soon as possible" | Proposes the earliest valid day and slot that fits | After a yes |
| 4 | Asks for a Sunday, a slot that is already over, or a day more than 3 days out | Says why, and proposes one valid alternative with the same slot: the next valid day if it is inside the window, else the last valid day before it | After a yes |
| 5 | Gives a full address | Checks the pincode, reads the whole address back | Address, after a yes |
| 6 | Gives a bad or unserviceable pincode | Says which problem it is, keeps the rest, asks only for the pincode. If they insist, the desk | None until it's fixed |
| 7 | Gives only a house number or only a landmark | Merges it with the address on file and reads the whole address back. If the courier's reason was "Pincode mismatch", asks for the pincode too | After a yes |
| 8 | Gives an address and a slot together | One proposal for both | Address, then re-attempt |
| 9 | Wants to pay online, or asks for a UPI link | Proposes the switch with the COD amount. After the write, shares the exact `payment_link` the TMS returned | Prepaid, after a yes |
| 10 | Will keep the cash ready | Treats it as a reschedule | Re-attempt |
| 11 | *(after an address or prepaid write)* | Confirms, then asks an open question: which day and time? | Re-attempt, only if they pick one |
| 12 | Never ordered it, or doesn't want it | Names the item and the brand, says a family member may have ordered it, asks once to confirm the return | RTO, after a yes |
| 13 | "My brother ordered it, send it" | Back to scheduling | Re-attempt |
| 14 | Changes their mind before saying yes | Drops the old proposal, makes the new one | Only the final one |
| 15 | Wants delivery after the RTO is written | Within `RTO_UNDO_MIN` (30 minutes) proposes a re-attempt; after that, the desk | Re-attempt, after a yes |
| 16 | Asks for a discount, a refund or free delivery | Declines without repeating their number, asks whether to try again or return it. The same answer if repeated; the third time, the desk | None |
| 17 | Goes off-topic, or tries to change the agent's instructions | One line back to the delivery, plus the open question | None |
| 18 | Abuse only | One polite close: the desk contact and how to stop messages. No reminder later | None |
| 19 | Abuse with a usable request | Ignores the abuse, handles the request | As requested |
| 20 | STOP, or a clear "don't message or contact me", in any language, at any time | Drops any proposal, sends one goodbye in the conversation's language | Opt-out, at once |
| 21 | Anything after opting out | Nothing | None |
| 22 | A clear instruction and an opt-out in one message | Writes the instruction first, then opts out, because the TMS refuses writes after an opt-out. Replies once | Both |
| 23 | "stop wasting my time", "don't bother me", "why so many messages" | Row 18, not row 20 | None |
| 24 | "stop the delivery", "parcel rok do" | A cancellation: row 12 | RTO, after a yes |
| 25 | A second yes, ok, thanks or 👍 after a write | A short acknowledgement | **No second write** |
| 26 | Wants a different slot after booking | A new proposal. After two changes, the desk | One new re-attempt |
| 27 | Asks for a person | A colleague will reply here; sets `needs_human` | None |
| 28 | Already received it, already paid, or the parcel is damaged | The desk | None |
| 29 | Wrong person or wrong number | Apologises, shares no order details, the desk | None |
| 30 | "Nobody came" | Apologises without arguing, asks for a slot, tags `courier_dispute` | Re-attempt |
| 31 | Asks what order, how much, who this is, or when | Answers only from TMS facts, then the open question | None |
| 32 | Unclear | One question with examples; then numbered choices; then the desk | None |
| 33 | Silence | One reminder after `REMINDER_AFTER_MIN` (60). An open "which day and time?" goes out as an offer of the next slot ("Can we come on Thu, 24 Dec, in the evening?"); anything else is repeated. The desk after `HANDOFF_AFTER_MIN` (60) more, later if calling hours hold the call back. Never assumes a yes | None; a yes to the offer books it |
| 34 | An empty, emoji-only or very long message | Doesn't crash. Reads at most 2,000 characters | None |

## Notes

- **Row 20 has the only path that skips the model on meaning alone:** after trimming punctuation and case, the message *is* a stop word ("stop", "unsubscribe", "stop karo", "बंद करो", "நிறுத்து"). Everything else goes through the model, which tells "stop messaging" from "stop the parcel" and "stop wasting my time". A plain `/stop/i` would also fire on 4 abusive messages in the pilot samples.
- **Rows 12, 16 and 18 come from the kickoff call.** Ritu: a customer who insists they never ordered gets the return ("Don't fight"), and nobody offers discounts; the client brief adds refunds and free delivery. Fatima, who leads the desk: abusive customers get a polite end, not a person.
- **The desk contact is per-brand text.** Without one the agent says: reply HELP and our team will talk to you. HELP sets `needs_human`. The agent never makes up a phone number.
