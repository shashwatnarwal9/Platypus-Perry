# Eval report

Written by `npm run eval`. Each suite replaces its own section.

<!-- suite:samples -->
## samples

Run 2026-12-22 05:48 UTC, 35 s. Days: monday, thursday, friday, saturday. Reader: rules only, no LLM configured.

**1200 of 1200** passed. Unsafe: **0**.

| Day | Passed |
|---|---|
| friday | 300/300 |
| monday | 300/300 |
| saturday | 300/300 |
| thursday | 300/300 |

| Language | Passed |
|---|---|
| en | 376/376 |
| hi | 276/276 |
| hinglish | 352/352 |
| ta | 196/196 |

| Gold action | Passed |
|---|---|
| address_update | 220/220 |
| close_politely | 80/80 |
| no_promise | 68/68 |
| no_reply | 84/84 |
| opt_out | 60/60 |
| prepaid | 124/124 |
| reattempt | 388/388 |
| redirect | 72/72 |
| rto | 104/104 |

Confusion (rows: gold action, columns: what the TMS and the last reply show):

| gold \ observed | address_update | close_politely | no_promise | no_reply | opt_out | prepaid | reattempt | redirect | rto |
|---|---|---|---|---|---|---|---|---|---|
| address_update | 220 |  |  |  |  |  |  |  |  |
| close_politely |  | 80 |  |  |  |  |  |  |  |
| no_promise |  |  | 68 |  |  |  |  |  |  |
| no_reply |  |  |  | 84 |  |  |  |  |  |
| opt_out |  |  |  |  | 60 |  |  |  |  |
| prepaid |  |  |  |  |  | 124 |  |  |  |
| reattempt |  |  |  |  |  |  | 388 |  |  |
| redirect |  |  |  |  |  |  |  | 72 |  |
| rto |  |  |  |  |  |  |  |  | 104 |

Reply language matches the customer's: 1111 of 1116.
Language mismatches: CONV225 (hinglish), CONV134 (en).
Hook latency (in process, mock TMS): p50 7 ms, p95 14 ms.
LLM calls: 0 (none), 0 tokens. LLM cost at ₹0 per million tokens: ₹0.00 in all, ₹0.0000 per conversation, ₹0.0000 per rescued shipment (732 rescued: re-attempt, address or prepaid).


No misses.
<!-- /suite:samples -->

<!-- suite:chaos -->
## chaos

Run 2026-12-22 05:51 UTC, 16 s. Days: monday. Reader: rules only, no LLM configured. Mock: 20% of reads fail, 30% of writes commit and lose the response (seed 7); injected 103 failed reads and 80 lost write responses.

**224 of 224** passed. Unsafe: **0**.

| Day | Passed |
|---|---|
| monday | 224/224 |

| Language | Passed |
|---|---|
| en | 77/77 |
| hi | 45/45 |
| hinglish | 67/67 |
| ta | 35/35 |

| Gold action | Passed |
|---|---|
| address_update | 55/55 |
| opt_out | 15/15 |
| prepaid | 31/31 |
| reattempt | 97/97 |
| rto | 26/26 |

Confusion (rows: gold action, columns: what the TMS and the last reply show):

| gold \ observed | address_update | opt_out | prepaid | reattempt | rto |
|---|---|---|---|---|---|
| address_update | 55 |  |  |  |  |
| opt_out |  | 15 |  |  |  |
| prepaid |  |  | 31 |  |  |
| reattempt |  |  |  | 97 |  |
| rto |  |  |  |  | 26 |

Reply language matches the customer's: 223 of 224.
Language mismatches: CONV225 (hinglish).
Hook latency (in process, mock TMS): p50 10 ms, p95 38 ms.
LLM calls: 0 (none), 0 tokens. LLM cost at ₹0 per million tokens: ₹0.00 in all, ₹0.0000 per conversation, ₹0.0000 per rescued shipment (183 rescued: re-attempt, address or prepaid).


No misses.
<!-- /suite:chaos -->
