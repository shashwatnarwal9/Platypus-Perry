# Dellivery NDR Rescue: discovery note

For Ritu Malhotra, Head of Last-Mile Operations. 25 December 2026. Findings are marked **Fact** (measured) or **Assumption** (please confirm).

## Today's process

1. About 18% of cash-on-delivery shipments fail the first attempt and become NDRs.
2. The 40-person desk in Gurugram calls those customers from a spreadsheet. It reaches about 35%, usually after the courier has marked the parcel for return.
3. Those reached get a new slot, an address fix (the pincode is often wrong), a switch to prepaid, or a return if they insist they never ordered.
4. Each return costs the brand ₹150 to ₹200 in two-way freight, and brands are leaving over RTO rates. Mistakes cost too: a brand billed you for a discount the desk offered, and a retried reschedule put one parcel in a courier's run twice.

## Users

- **Customers** with a failed delivery: a message in their language within 30 minutes.
- **Fatima's desk**: supervising, not dialling. Every conversation on one screen, an English line under each customer message, a button to take over.
- **You and finance**: rescues, time to resolve and cost per rescued shipment on one page.
- **Couriers**: the new slot or address in the TMS on their next run, booked once.

## Scope and non-scope

**In scope:**

- A chat for every new NDR, in the customer's language and script (English, Hinglish, Hindi or Tamil), opening with a question that fits the failure reason.
- One outcome, read back for a yes: a new slot (today to 3 days ahead, no Sundays), a corrected address (pincode checked), a switch to prepaid, or a return if they insist.
- The outcome written to the TMS once, even when it fails or loses its reply.
- No reply: one reminder, one keypad call (10:00 to 19:00), then the desk. A polite close on abuse; nothing after STOP.

**Not in scope:** NDRs from before go-live (the desk keeps them), real WhatsApp (a web chat and Telegram stand in), refunds, discounts or free delivery, order changes, other brands.

**Before a real rollout:** WhatsApp needs approved templates for the opener and for anything sent over 24 hours after the customer's last reply, and the AI needs a paid endpoint: the free key is for evaluation only.

## Success metrics

| Measure | Definition | Target |
|---|---|---|
| RTO rate, pilot brands | RTO ÷ NDR shipments (question 1) | 31% to below 24% |
| Re-attempt success | Re-attempts delivered ÷ booked | Above 70% |
| Time to resolve | Median, failed attempt to outcome | Under 2 hours |
| Reached in 30 minutes | First message within 30 minutes ÷ new NDRs | Every NDR |
| Rescued | Fix confirmed by the TMS, not returned later ÷ contacted | Shown with counts |
| Cost per rescued shipment | (AI + messages + calls + desk time) ÷ rescued | Below ₹10 |
| Duplicate bookings | Two re-attempts for one decision | Zero |

## What we found

1. **Fact.** Half the NDRs (1,015 of 2,000) are already on their second failed attempt.
2. **Fact.** The TMS allows 30 calls a minute per key, 1,800 an hour, and an NDR needs 2 to 4: one key handles 450 to 900 an hour. Enough for the pilot; a national rollout needs a higher limit or a key per brand.
3. **Assumption.** A 31% RTO rate can't be a share of all COD orders if about 18% fail the first attempt, unless pilot brands fail far more often. We read it as RTO ÷ NDR shipments.
4. **Assumption.** Going from 31% to 24% on 2,000 NDRs avoids about 140 returns, or ₹21,000 to ₹28,000 in freight.
5. **Fact.** Fixing an address or switching to prepaid leaves no next attempt in the TMS, so the chat also asks for a day and time.
6. **Assumption.** Cost per rescued shipment stays below ₹10: ₹5.35 if 40% of customers answer our message ([working](../README.md#unit-economics-what-a-rescue-costs)). Messages (₹0.14 with GST), calls (₹0.45 a minute) and the AI (₹0.03 a chat) cost little. Desk time, ₹2 a minute, dominates, so it goes to customers who ask, then silent second attempts.

## Risks

- **Wrong booking:** every booking is read back with weekday, date and slot, and only a yes books it. An unsure reading gets a question, never a guess. In week 1 the desk reads 50 conversations a day.
- **Double booking:** each confirmed decision has its own key, so a retry can't book twice.
- **Customer data reaching an AI company:** names, phones and addresses are removed first. The AI only reads; it never replies or writes to the TMS.
- **False promises:** the bot speaks only from reviewed templates, and a filter blocks refund or discount wording, from the desk too.
- **Messaging after STOP:** one check guards every outgoing message.
- **Hindi and Tamil wording:** a native speaker reads each template before customers do.

## Questions only Dellivery can answer

1. How is the 31% RTO rate calculated?
2. Are these same-day cut-offs right: morning 09:00, afternoon 13:00, evening 17:00?
3. May we message customers at night? We do now.
4. Does STOP on one parcel cover the customer's other parcels? We assume yes.
5. Who may undo a confirmed return, and for how long? We give the customer 30 minutes, then the desk decides.
6. How will delivery results reach us, so we can measure re-attempt success?
