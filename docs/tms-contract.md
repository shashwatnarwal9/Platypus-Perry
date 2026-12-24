# TMS contract, as measured

Source: `npm run probe` (`scripts/probe-tms.mjs`) against `https://d2fx6o52qv8n2b.cloudfront.net`, run 22 December 2026, 09:20 to 09:25 IST. 106 calls on two fresh sandbox tenants, 0 failed checks. Run again 24 December, 00:10 to 00:14 IST (18:40 to 18:44 UTC on the 23rd), when the window held a Sunday: 109 calls, 0 failed checks, and the Sunday and window rows below. The full log is in git-ignored `data/probe-*.json`. This file is what the TMS does, as measured. Where the brief or my earlier notes say otherwise, this file wins, and the differences are listed at the end.

Public docs (the whole page, `GET /`):

```
Auth: Authorization: Bearer <key>. Get a key: POST /v1/sandbox/tenants {"name"}.
Limits: 30 requests per minute per key (429 + Retry-After). The service is flaky; retry 5xx.
GET  /v1/ndr?status=open|closed&page=1&per_page=50     NDR events, paginated (next_page null at the end); ?awb= for one
GET  /v1/shipments/{awb}                                shipment, status and timeline
POST /v1/shipments/{awb}/reattempt  {"date":"YYYY-MM-DD","slot":"morning|afternoon|evening","note"}
POST /v1/shipments/{awb}/address    {"line1","landmark","city","pincode"}
POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}
POST /v1/shipments/{awb}/rto        {"reason"}
POST /v1/shipments/{awb}/opt-out    {}
GET  /v1/pincodes/{pincode}         serviceability
POST /v1/webhooks {"url"}           receive ndr.created events
POST /v1/sandbox/ndr {"reason_code","language","customer_name"}  create a fresh NDR for testing
Writes accept an Idempotency-Key header. Re-attempt dates: today to 3 days ahead (IST), not Sunday.
```

## Reads

| Call | Result |
|---|---|
| `POST /v1/sandbox/tenants {"name"}` | 201 `{tenant_id, api_key, ndr_events: 2000}`. Each tenant gets its own AWB and NDR id prefix (`DLV9F18…`, `NDR9F18…`) |
| `GET /v1/ndr?status=open&page=1&per_page=100` | 200 `{data, page, per_page, total, next_page}`. `per_page` comes back as 50 |
| `GET /v1/ndr?page=1` | Same total as `status=open` |
| Last page (`ceil(total/50)`) | `next_page: null` |
| Page past the end | 200, `data: []` |
| `GET /v1/ndr?status=closed` | Works. Items carry no `status` either |
| `GET /v1/ndr?awb=X` | 0 or 1 items; this item has `status: "open" \| "closed"`. Unknown AWB: 200, `data: []` |
| `GET /v1/shipments/{awb}` | `awb, brand, status, payment_mode, cod_amount, address, next_attempt, opted_out, timeline`, plus `payment_link` after a prepaid switch. No name, phone, language or reason code. Unknown AWB: 404 `NOT_FOUND` "No such shipment" |
| `GET /v1/pincodes/{6 digits}` | 200 `{pincode, valid: true, serviceable}`. 400001 and 110001 not serviceable; 560038, 641012 and the seeded 400013 serviceable |
| `GET /v1/pincodes/40001` | 200 `{valid: false, serviceable: false}` |
| `GET /v1/pincodes/abcdef` | 404 `NOT_FOUND` "No such route" |

List items: `ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount, customer{name, phone, preferred_language}, address{line1, city, pincode}, items[]`. No `status`, no opt-out flag.

Order: by `ndr_id` (creation order), not by `attempted_at`. New NDRs land on the last page: two sandbox NDRs created during the probe were both on the last page. Closing NDRs shrinks `total` (2,000 to 1,995 after 7 closes and 2 creates), so items shift towards page 1 while you page forwards.

That shift is why the poller reads from the last page back. Reading forwards, an item can slide onto a page you've already read:

```mermaid
sequenceDiagram
  participant P as Reading forwards
  participant T as TMS feed, 50 a page
  P->>T: page 2, items 51 to 100
  Note over T: two NDRs on page 1 close
  Note over T: everything moves up two places, items 101 and 102 are now on page 2
  P->>T: page 3, which now starts at item 103
  Note over P: items 101 and 102 are never read
```

Reading backwards, a shifted item lands on a page still to come, so it's read twice at worst, and the upsert by `ndr_id` keeps one copy:

```mermaid
sequenceDiagram
  participant P as Reading backwards
  participant T as TMS feed, 50 a page
  P->>T: page 3, items 101 to 150
  Note over T: two NDRs on page 1 close
  P->>T: page 2, now items 53 to 102
  Note over P: 101 and 102 are read twice, nothing is skipped
```

New NDRs are on the last page, so a backwards read meets them first and can stop at the first page that holds only NDRs it knows. `test/integration/feed.test.ts` (T13) shows a forward read skipping NDRs and the backward read finding them all.

`next_attempt` is an object: `{"date": "2026-12-23", "slot": "morning"}`.

Timeline entries: `{"at", "event", "detail"}`. Seen: `DELIVERY_FAILED` (detail = reason code), `REATTEMPT_SCHEDULED` ("2026-12-23 morning: probe", note after the colon), `ADDRESS_UPDATED`, `PAYMENT_LINK_SENT`, `RTO_CONFIRMED`, `CUSTOMER_OPTED_OUT`.

## Writes

Every successful write: 200 `{awb, status, next_attempt, address, payment_mode, payment_link, opted_out}`.

| Call | Shipment afterwards | NDR | Event |
|---|---|---|---|
| `reattempt {date, slot, note}` | `REATTEMPT_SCHEDULED`, `next_attempt` set | closed | `REATTEMPT_SCHEDULED` |
| `address {line1, landmark, city, pincode}` | address replaced, status `NDR`, `next_attempt` null | open | `ADDRESS_UPDATED` |
| `payment-mode {"mode":"prepaid"}` | `payment_mode: PREPAID_PENDING`, `payment_link` set, status `NDR` | open | `PAYMENT_LINK_SENT` |
| `rto {reason}` | `RTO_CONFIRMED`, earlier `next_attempt` kept | closed | `RTO_CONFIRMED` |
| `opt-out {}` | `opted_out: true`, status and booking unchanged | open | `CUSTOMER_OPTED_OUT` |

An address fix or a prepaid switch does not bring the courier back. Only a re-attempt sets `next_attempt`. After a re-attempt, an address write keeps the booking: its answer still shows `REATTEMPT_SCHEDULED` and the same `next_attempt` (probes of 23 Dec, 15:32 UTC, and 24 Dec, 00:11 IST).

Payment link format: `https://pay.dellivery.example/<AWB>`.

### What the TMS accepts that we must refuse ourselves

- Today's date with a slot that is over: "today, morning" accepted at 09:22 IST.
- A second RTO, a re-attempt after an RTO, a second opt-out, a second prepaid switch. Each adds an event; the second prepaid switch returns the same link and adds a second `PAYMENT_LINK_SENT`.
- A re-attempt after an RTO turns the shipment back to `REATTEMPT_SCHEDULED` with the new `next_attempt` (22 Dec, 5-call probe: events `DELIVERY_FAILED`, `RTO_CONFIRMED`, `REATTEMPT_SCHEDULED`). The contract suite now asserts it, because undoing a return (a customer who changes their mind within 30 minutes) depends on it.
- A city that doesn't match the pincode (Chennai with 400099).
- Missing `city`: the old city is kept. Missing `landmark`: it becomes null.

### Errors

Body: `{"error": {"code", "message"}}`.

| Status | Code | Message seen | When |
|---|---|---|---|
| 400 | `BAD_JSON` | "Body is not JSON" | Malformed body |
| 401 | `UNAUTHORIZED` | "Missing or invalid API key" | Bad key |
| 404 | `NOT_FOUND` | "No such shipment" / "No such route" | Unknown AWB / unknown path |
| 409 | `OPTED_OUT` | "Customer opted out of messages" | Re-attempt, address, RTO **and payment-mode** after opt-out |
| 422 | `BAD_DATE` | "date must be between 2026-12-22 and 2026-12-25" | Yesterday, or more than 3 days ahead. The message names the window, which follows the IST date: at 00:11 IST on 24 Dec, UTC's date (the 23rd) was refused and the message named 24 to 27 December, while today in IST (the 24th, morning) was accepted |
| 422 | `SUNDAY` | "No deliveries on Sunday" | A Sunday inside the window (27 Dec, probed 24 Dec) |
| 422 | `BAD_SLOT` | "slot must be morning, afternoon or evening" | Any other slot |
| 422 | `BAD_ADDRESS` | "line1 is required" | `line1` shorter than 5 characters ("B-17" fails, "12 AB" passes) |
| 422 | `BAD_PINCODE` | "pincode must be 6 digits" | Includes `" 400021"`: no trimming |
| 422 | `NOT_SERVICEABLE` | "We do not deliver to this pincode" | Valid pincode outside the network |
| 422 | `BAD_MODE` | "Only prepaid is supported" | Any mode but `prepaid` |
| 429 | `RATE_LIMITED` | "Too many requests" | 31st request of the clock minute; `Retry-After: 59` |
| 500 | `INTERNAL` | | 4 of 66 GETs, 0 of 36 writes; on 24 Dec 5 of 67 GETs, 0 of 38 writes |

## Idempotency (`Idempotency-Key` header)

- No key: the same re-attempt twice gives two `REATTEMPT_SCHEDULED` events. This is the double booking.
- Same key again: 200 with `Idempotent-Replay: true`, one event. The first response has no such header.
- Same key, different body (evening, then morning): 200 with the **old** result; the TMS stays on evening.
- Keys are tenant-wide: the same key on another AWB returns the first AWB's data and writes nothing; on `/rto` it replays the re-attempt.
- Three parallel sends with one key: one event; two of the three responses were replays.
- A 422 is not stored: after `BAD_DATE`, the same key with a fixed body wrote normally (no replay header).

## Limits and failures

- 30 requests per key per clock minute. The 31st got 429 with `Retry-After: 59`; the next minute worked. The two 500s in that minute counted towards the 30.
- No remaining-quota headers. Response headers seen: `connection, content-type, date, idempotent-replay, retry-after, transfer-encoding, via, x-amz-cf-id, x-amz-cf-pop, x-cache`.
- Latency from India (CloudFront DEL54): p50 35 ms, p95 90 ms.
- The window follows the TMS's clock, which ran about 1.7 s behind this laptop (22 Dec, from the `Date` header). Pacing by local clock minutes still drew 429s at minute boundaries; a 60 s sliding window did not.

The contract suite (`test/contract/tms.contract.test.ts`, 18 checks) holds these facts. It runs against the mock in `npm run verify` and against the live sandbox with `npm run test:contract -- --live`: 18 of 18 passed live on 22 Dec.

## Sandbox NDRs (`POST /v1/sandbox/ndr`)

201 with the full NDR item. Both NDRs made in the probe cloned the first seeded NDR: phone `91670•••21`, Mumbai address with pincode 400013, brand Wakefit, item Kurta, `cod_amount` 399, `attempt_no` 2, and remark "Phone switched off, no answer at door" whatever the reason code. `customer_name`, `reason_code` and `preferred_language` are taken as given: `NOPE` and `hinglish` were accepted. `attempted_at` is the creation time. Ids look like `NDRS71F55840`, AWBs like `DLVS2EA62A07`, matching `^DLVS[0-9A-F]{8}$`.

## Webhook (`POST /v1/webhooks`)

Registered on 23 Dec 2026, about 16:47 UTC, from inside the Fly Machine for the live tenant (key ending `337f`): 200 `{"url": "<the URL as sent>"}`. The URL, secret included, goes only to the TMS; the code read the secret from the Machine's environment and printed the reply with it replaced. That code is now `scripts/fly-webhook.mjs`. The reply holds no signing secret and the docs name none, so a signature couldn't be checked even if one came. The route trusts only the secret path segment and treats the body as a doorbell: it starts a poll, and the poll reads the NDR from the list.

The first real event came 0.9 s after `POST /v1/sandbox/ndr` on that tenant (16:53:24.7 to 16:53:25.6 UTC). As the route's shape logger recorded it (values only for ids, the reason, the attempt and the time):

```json
{"event": "ndr.created", "data": {"ndr_id": "NDRSAC55E3D7", "awb": "DLVS17E4BEB1", "brand": "string",
  "reason_code": "CUSTOMER_NOT_REACHABLE", "courier_remark": "string", "attempt_no": 2,
  "attempted_at": "2026-12-23T16:53:24.745Z", "payment_mode": "string", "cod_amount": "number",
  "customer": {"name": "string", "phone": "string", "preferred_language": "string"},
  "address": {"line1": "string", "city": "string", "pincode": "string"},
  "items": [{"sku": "string", "name": "string", "qty": "number"}]}}
```

`data` is the list item, field for field, so it carries the customer's name, phone and address; the route logs only the shape. Registering the same URL again (17:26 UTC) still gave one delivery for the next NDR, 0.8 s after it was made. Whether a new URL replaces the old one, and retries after a failed delivery, were not tested. A missed event costs at most a minute, because the poll finds a new NDR on the last page without it (`test/integration/feed.test.ts` checks that).

## Not yet known

- How the evaluators' TMS loses a write's response (5xx, hang or dropped connection). The sandbox never lost one.

## Differences from my earlier notes

1. `payment-mode` after opt-out is also refused with 409 `OPTED_OUT` (the notes listed re-attempt, address and RTO).
2. A second prepaid switch returns the same `payment_link`, while adding a second `PAYMENT_LINK_SENT` event (the notes said a second switch sends another payment link).
3. `status=closed` list items also have no `status` field.
