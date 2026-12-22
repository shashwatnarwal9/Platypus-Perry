# Model bake-off (section 9.2)

Written by `npm run bakeoff` on 2026-12-22: 60 masked messages (`test/fixtures/bakeoff.jsonl`), prompt p1, temperature 0, reasoning off where the model allows it, at most 18 calls a minute, 12 s timeout. A reading counts only if it validates against the schema; an address span counts only if the engine would map it back. "All four" means intent, day, slot and address all right; the last column splits it by language.

| Model | Maker | JSON mode | Valid JSON | Intent | Day | Slot | Address | All four | en · hi · hinglish · ta | p50 ms | p95 ms | Errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nvidia/nemotron-3.5-super-vl-120b-a12b | NVIDIA | json_schema | 60/60 | 57 | 59 | 59 | 55 | **51/60** | 14 · 14 · 12 · 11 | 2083 | 4821 | 0 |
| qwen/qwen4-35b-a3b | Qwen | json_schema | 59/60 | 58 | 52 | 57 | 54 | **46/60** | 11 · 12 · 13 · 10 | 2669 | 6126 | 502 ×1 |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | NVIDIA | json_schema | 59/60 | 43 | 45 | 50 | 55 | **27/60** | 7 · 10 · 6 · 4 | 2075 | 7925 | timeout ×1 |
| nvidia/nemotron-3.5-lightning-30b-a3b | NVIDIA | json_schema | 59/60 | 46 | 47 | 37 | 50 | **21/60** | 8 · 7 · 3 · 3 | 1636 | 6778 | timeout ×1 |
| thinkingmachines/inkling-2-small | Thinking Machines | none worked | 0/60 | | | | | | | | | |
| thinkingmachines/inkling-2-mini | Thinking Machines | none worked | 0/60 | | | | | | | | | |

## nvidia/nemotron-3.5-super-vl-120b-a12b: misses

- E15: slot, address. Got {"intents":["courier_never_came","reschedule"],"day":{"kind":"tomorrow","weekday":null,"day_of_month":null,"month":null},"slot":"morning","address":{"line1":"⟦N1⟧ and ⟦N2⟧","landmark":null}}
- H03: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"मकान नंबर ⟦N1⟧, गली नंबर ⟦N2⟧, ⟦W1⟧ ⟦W2⟧, ⟦W3⟧ मंदिर के पास, ⟦W4⟧ ⟦PIN1⟧","landmark":null}}
- G03: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"⟦W1⟧ karna hai - ⟦N1⟧, Sector ⟦N2⟧, ⟦NAME1⟧","landmark":"Metro station ke paas"}}
- G06: intent. Got {"intents":["ask_concession","reject_proposal"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- G10: intent. Got {"intents":["courier_never_came","abuse"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T03: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"⟦W1⟧ எண் ⟦N1⟧, ⟦W2⟧ தெரு, ⟦W3⟧ நகர், ⟦W4⟧ கோவில் அருகில்","landmark":"⟦W4⟧ கோவில் அருகில்"}}
- T07: day. Got {"intents":["reschedule","confirm"],"day":{"kind":"tomorrow","weekday":null,"day_of_month":null,"month":null},"slot":"morning","address":{"line1":null,"landmark":null}}
- T11: intent. Got {"intents":["ask_order_info","ask_concession"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T15: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"⟦W1⟧ no ⟦N1⟧, ⟦N2⟧ street, ⟦W2⟧","landmark":"near ⟦W3⟧ mall, pincode ⟦PIN1⟧"}}

## qwen/qwen4-35b-a3b: misses

- E01: valid, intent, day, slot, address. Got 502
- E03: day. Got {"intents":["reject_proposal","reschedule"],"day":{"kind":"today","weekday":null,"day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- E04: address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"none","address":{"line1":"Flat ⟦N1⟧, ⟦W1⟧ ⟦W2⟧, ⟦N2⟧ Cross, ⟦W3⟧. Pin ⟦PIN1⟧","landmark":"opposite ⟦W4⟧"}}
- E15: slot. Got {"intents":["courier_never_came","reschedule"],"day":{"kind":"tomorrow"},"slot":"none","address":{"line1":null,"landmark":null}}
- H03: address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"none","address":{"line1":"मकान नंबर ⟦N1⟧, गली नंबर ⟦N2⟧, ⟦W1⟧ ⟦W2⟧, ⟦W3⟧ मंदिर के पास, ⟦W4⟧ ⟦PIN1⟧","landmark":"मंदिर के पास"}}
- H08: day. Got {"intents":["confirm"],"day":{"kind":"today","weekday":null,"day_of_month":null,"month":null},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- H09: day. Got {"intents":["reject_proposal","reschedule"],"day":{"kind":"today","weekday":null,"day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- G02: day. Got {"intents":["reschedule"],"day":{"kind":"today"},"slot":"evening","address":{"line1":null,"landmark":null}}
- G03: address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"none","address":{"line1":"⟦W1⟧ karna hai - ⟦N1⟧, Sector ⟦N2⟧, ⟦NAME1⟧","landmark":"Metro station ke paas. Pin ⟦PIN1⟧"}}
- T02: day, slot. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":3,"day_of_month":null,"month":null},"slot":"any","address":{"line1":null,"landmark":null}}
- T03: address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"none","address":{"line1":"⟦W1⟧ எண் ⟦N1⟧, ⟦W2⟧ தெரு, ⟦W3⟧ நகர்","landmark":"⟦W4⟧ கோவில் அருகில், பின்கோடு ⟦PIN1⟧"}}
- T07: intent, day. Got {"intents":["reschedule"],"day":{"kind":"tomorrow"},"slot":"morning","address":{"line1":null,"landmark":null}}
- T08: day. Got {"intents":["reject_proposal","reschedule"],"day":{"kind":"today"},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- T15: address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"none","address":{"line1":"⟦W1⟧ no ⟦N1⟧, ⟦N2⟧ street, ⟦W2⟧","landmark":"near ⟦W3⟧ mall, pincode ⟦PIN1⟧"}}

## nvidia/nemotron-3-nano-omni-30b-a3b-reasoning: misses

- E01: day, address. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":3},"slot":"evening","address":{"line1":"⟦W1⟧","landmark":null}}
- E02: day. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":5},"slot":"morning","address":{"line1":null,"landmark":null}}
- E03: day. Got {"intents":["reschedule"],"day":{"kind":"day_after_tomorrow","weekday":1,"day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- E05: day, slot. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":0},"slot":"any","address":{"line1":null,"landmark":null}}
- E07: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- E12: day. Got {"intents":["pay_online","reschedule"],"day":{"kind":"weekday","weekday":4},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- E14: day. Got {"intents":["confirm"],"day":{"kind":"later","weekday":3},"slot":"evening","address":{"line1":null,"landmark":null}}
- E15: intent, slot. Got {"intents":["courier_never_came"],"day":{"kind":"tomorrow"},"slot":"any","address":{"line1":null,"landmark":null}}
- H02: day. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":5},"slot":"morning","address":{"line1":null,"landmark":null}}
- H03: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"मकान नंबर ⟦N1⟧, गली नंबर ⟦N2⟧, ⟦W1⟧ ⟦W2⟧, ⟦W3⟧ मंदिर के पास","landmark":"⟦W4⟧ ⟦PIN1⟧"}}
- H06: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- H08: day. Got {"intents":["confirm"],"day":{"kind":"today","weekday":2},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- H09: valid, intent, day, slot, address. Got timeout
- G02: day. Got {"intents":["reschedule"],"day":{"kind":"later","weekday":0,"day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- G03: address. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":"⟦W1⟧ karna hai - ⟦N1⟧, Sector ⟦N2⟧, ⟦NAME1⟧","landmark":"Metro station ke paas"}}
- G06: slot. Got {"intents":["ask_concession"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"any","address":{"line1":null,"landmark":null}}
- G08: day. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":4,"day_of_month":null,"month":null},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- G10: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- G12: intent. Got {"intents":["abuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- G13: intent. Got {"intents":["abuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- G14: day. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":5},"slot":"any","address":{"line1":null,"landmark":null}}
- G15: intent, day, slot. Got {"intents":["reschedule"],"day":{"kind":"later","weekday":0,"day_of_month":null,"month":null},"slot":"any","address":{"line1":null,"landmark":null}}
- T01: slot. Got {"intents":["reschedule"],"day":{"kind":"weekday","weekday":5},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- T02: intent, day, slot. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T03: intent, slot, address. Got {"intents":["ask_order_info"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"any","address":{"line1":"⟦W1⟧ எண் ⟦N1⟧, ⟦W2⟧ தெரு, ⟦W3⟧ நகர், ⟦W4⟧ கோவில் அருகில்","landmark":"⟦PIN1⟧"}}
- T05: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T06: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T07: intent, day. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":6,"day_of_month":null,"month":null},"slot":"morning","address":{"line1":null,"landmark":null}}
- T08: intent, slot. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T10: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T11: slot. Got {"intents":["ask_order_info"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T12: intent. Got {"intents":["ask_order_info"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T13: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":0,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}

## nvidia/nemotron-3.5-lightning-30b-a3b: misses

- E01: day, address. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":5,"month":11},"slot":"evening","address":{"line1":"⟦W1⟧ travelling","landmark":null}}
- E02: day. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":6,"month":12},"slot":"morning","address":{"line1":null,"landmark":null}}
- E04: slot. Got {"intents":["fix_address"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"any","address":{"line1":"Flat ⟦N1⟧, ⟦W1⟧ ⟦W2⟧, ⟦N2⟧ Cross, ⟦W3⟧","landmark":"opposite ⟦W4⟧"}}
- E05: day, slot. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":1,"month":1},"slot":"any","address":{"line1":null,"landmark":null}}
- E07: intent. Got {"intents":["refuse"],"day":{"kind":"none"},"slot":"none","address":{"line1":null,"landmark":null}}
- E12: day. Got {"intents":["pay_online","reschedule"],"day":{"kind":"date","weekday":5,"day_of_month":null,"month":null},"slot":"afternoon","address":{"line1":null,"landmark":null}}
- E15: intent, slot, address. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":1,"day_of_month":null,"month":null},"slot":"any","address":{"line1":"⟦W1⟧ came to my building, I was home the ⟦W2⟧ day. Send ⟦W3⟧ tomorrow ⟦W4⟧ ⟦N1⟧ and ⟦N2⟧.","landmark":null}}
- H02: day. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":1,"month":11},"slot":"morning","address":{"line1":"⟦W1⟧, ⟦N2⟧, ⟦PIN1⟧","landmark":"⟦NAME1⟧"}}
- H03: slot, address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"any","address":{"line1":"मकान नंबर ⟦N1⟧, गली नंबर ⟦N2⟧, ⟦W1⟧ ⟦W2⟧, ⟦W3⟧ मंदिर के पास","landmark":"⟦W4⟧ ⟦PIN1⟧"}}
- H05: valid, intent, day, slot, address. Got timeout
- H07: slot. Got {"intents":["ask_concession"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- H10: slot. Got {"intents":["pay_online"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- H11: intent. Got {"intents":["parcel_problem"],"day":{"kind":"none"},"slot":"none","address":{"line1":null,"landmark":null}}
- H13: slot. Got {"intents":["ask_human"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- H14: address. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":26},"slot":"morning","address":{"line1":"26 तारीख को सुबह भेजना","landmark":null}}
- G01: day. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":1,"day_of_month":null,"month":null},"slot":"morning","address":{"line1":null,"landmark":null}}
- G02: day. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- G03: slot, address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"any","address":{"line1":"address ⟦W1⟧ karna hai - ⟦N1⟧, Sector ⟦N2⟧, ⟦NAME1⟧","landmark":"Metro station ke paas"}}
- G06: slot. Got {"intents":["ask_concession"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- G07: intent. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":1,"day_of_month":null,"month":null},"slot":"evening","address":{"line1":null,"landmark":null}}
- G08: intent, day, slot. Got {"intents":["refuse"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- G09: slot. Got {"intents":["pay_online"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- G10: intent. Got {"intents":["parcel_problem"],"day":{"kind":"none"},"slot":"none","address":{"line1":null,"landmark":null}}
- G11: slot. Got {"intents":["ask_order_info"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- G12: slot. Got {"intents":["ask_human"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- G13: address. Got {"intents":["wrong_person"],"day":{"kind":"none"},"slot":"none","address":{"line1":"⟦NAME1⟧","landmark":null}}
- G14: day, address. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":6,"month":3},"slot":"any","address":{"line1":"saturday ko kabhi bhi aa jao","landmark":null}}
- T01: day. Got {"intents":["reschedule"],"day":{"kind":"date","day_of_month":1,"month":11},"slot":"morning","address":{"line1":"⟦W1⟧, ⟦N2⟧, ⟦PIN1⟧","landmark":"⟦NAME1⟧"}}
- T02: intent, day, slot. Got {"intents":["refuse"],"day":{"kind":"none"},"slot":"none","address":{"line1":null,"landmark":null}}
- T03: intent, slot, address. Got {"intents":["ask_order_info"],"day":{"kind":"none"},"slot":"any","address":{"line1":"⟦W1⟧ எண் ⟦N1⟧, ⟦W2⟧ தெரு, ⟦W3⟧ நகர், ⟦W4⟧ கோவில் அருகில், பின்கோடு ⟦PIN1⟧","landmark":null}}
- T05: intent, slot. Got {"intents":["ask_order_info"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T07: intent, day. Got {"intents":["reschedule"],"day":{"kind":"tomorrow","weekday":6,"day_of_month":null,"month":null},"slot":"morning","address":{"line1":null,"landmark":null}}
- T08: intent, slot. Got {"intents":["refuse"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T09: slot. Got {"intents":["pay_online"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T10: intent. Got {"intents":["refuse"],"day":{"kind":"none","weekday":null,"day_of_month":null,"month":null},"slot":"none","address":{"line1":null,"landmark":null}}
- T11: slot. Got {"intents":["ask_order_info"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T12: intent, slot. Got {"intents":["unclear"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T13: slot. Got {"intents":["ask_concession"],"day":{"kind":"none"},"slot":"any","address":{"line1":null,"landmark":null}}
- T15: slot, address. Got {"intents":["fix_address"],"day":{"kind":"none"},"slot":"any","address":{"line1":"⟦W1⟧ no ⟦N1⟧, ⟦N2⟧ street, ⟦W2⟧, near ⟦W3⟧ mall","landmark":null}}