# Dellivery NDR Rescue: discovery note

For Ritu Malhotra, Head of Last-Mile Operations. Draft, 22 December 2026. Findings are marked **Fact** (measured) or **Assumption** (please confirm).

## The problem

About 18% of cash-on-delivery shipments fail on the first attempt. The 40-person desk in Gurugram calls customers from a spreadsheet and reaches about 35% of them, often after the courier has marked the parcel for return. Each return costs the brand ₹150 to ₹200 in freight, and brands are leaving over RTO rates.

## Who it is for

- **Customers** with a failed delivery: one chat message in their language within 30 minutes, fixed by replying.
- **Fatima's desk**: supervising, not dialling: every conversation on one screen, an English line under each customer message, a button to take over.
- **You and finance**: contacted, resolved, rescued, time to resolve and cost per rescued shipment on one page.
- **Couriers**: the new slot or address in the TMS on their next run, booked once.

## What the pilot does

- Opens a chat for every new NDR with a question that fits the failure reason. Older NDRs are worked newest first and reported separately.
- Understands English, Hinglish, Hindi and Tamil, and answers in the customer's language and script.
- Collects one outcome and reads it back for a yes: a new slot (today to 3 days ahead, no Sundays), a corrected address with the pincode checked first, a switch to prepaid (the TMS sends the payment link), or a return when the customer insists.
- Writes it to the TMS once, even when the TMS fails or loses its reply.
- Sends one reminder, then hands silent chats to the desk. Ends politely on abuse. Stops for good on STOP.

**Not in the pilot:** real WhatsApp sending (a WhatsApp-style web chat stands in), voice calls, refunds, discounts or free delivery (never offered), changes to the order, brands outside the pilot.

## How we will measure it

| Measure | Definition | Target |
|---|---|---|
| Reached in 30 minutes | First message within 30 minutes of the failed attempt ÷ NDRs that failed after go-live | Every NDR |
| Rescued | Fix confirmed by the TMS (slot, address or prepaid), no return afterwards ÷ contacted | Shown with counts |
| Re-attempt success | Re-attempts delivered ÷ booked | Above 70% |
| RTO rate, pilot brands | See question 1 | 31% to below 24% |
| Time to resolve | Median, failed attempt to outcome | Under 2 hours |
| Cost per rescued shipment | (AI + messages + desk time) ÷ rescued | Below ₹10 |
| Duplicate bookings | Two re-attempts for one decision | Zero |

## What we found

1. **Fact.** Half the NDRs (1,015 of 2,000) are already on their second failed attempt.
2. **Fact.** The TMS allows 30 calls a minute per key: 1,800 an hour. An NDR needs 2 to 4 calls, so one key handles roughly 450 to 900 NDRs an hour. Enough for the pilot; a national rollout needs a higher limit or a key per brand.
3. **Assumption.** A 31% RTO rate cannot be a share of all COD orders if about 18% fail the first attempt, unless pilot brands fail far more often. We read it as returns ÷ shipments with an NDR.
4. **Arithmetic.** Going from 31% to 24% on 2,000 NDRs avoids about 140 returns: ₹21,000 to ₹28,000.
5. **Fact.** Fixing an address or switching to prepaid does not bring the courier back: the TMS leaves no next attempt. The chat then asks for a day and time.
6. **Fact.** The TMS accepts a slot that is already over, a second return and a city that doesn't match the pincode. We check these ourselves before writing.
7. **Assumption.** Cost per rescued shipment stays well below ₹10. A message costs about ₹0.14 with GST; the AI is free on the trial key and about ₹0.03 a conversation at paid prices; desk time at ₹2 a minute dominates. If half of those contacted are rescued, the desk can spend 4 minutes on half the chats and stay under ₹10. We will report the measured figure, with and without desk time, beside the ₹150 to ₹200 cost of a return.

## Risks and how we handle them

- **Wrong booking:** every booking is read back with weekday, date and slot, and only a yes books it. The console shows why each booking was made.
- **Double booking:** each confirmed decision carries its own key, so a retried call cannot book twice.
- **Customer data reaching an AI company:** names, phones and addresses are removed first; the AI only interprets, never replies or writes to the TMS.
- **False promises:** the bot speaks only from reviewed templates, and a filter blocks refund or discount wording, from the desk too.
- **Messaging after STOP:** one check guards every outgoing message.
- **Hindi and Tamil wording:** a native speaker reviews the templates before customers see them.

## Questions for you

1. How is the 31% RTO rate calculated?
2. Same-day cut-offs: no morning slot after 09:00, afternoon after 13:00, evening after 17:00. Right?
3. May we message customers at night?
4. Does STOP on one parcel cover the customer's other parcels? We assume yes.
5. Who may undo a confirmed return, and for how long? We give the customer 30 minutes, then the desk decides.
6. How will delivery results reach us, so we can measure re-attempt success?

## Path to production

- WhatsApp needs approved templates for the first message and for anything sent more than 24 hours after the customer's last reply.
- The AI uses a free trial key meant for evaluation only. A rollout needs a paid endpoint (a configuration change).
