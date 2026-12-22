# Eval report

Written by `npm run eval`. Each suite replaces its own section.

<!-- suite:samples -->
## samples

Run 2026-12-22 08:52 UTC, 53 s. Days: monday, thursday, friday, saturday. Reader: rules only, no LLM configured.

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

Confusion (rows: gold, columns: what the TMS and the last reply show):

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

Reply language matches the customer's: 1112 of 1116.
Language mismatches: CONV225 (hinglish).
Hook latency (in process, mock TMS): p50 7 ms, p95 19 ms.
LLM calls: 0 (none), 0 tokens. LLM cost at ₹0 per million tokens: ₹0.00 in all, ₹0.0000 per conversation, ₹0.0000 per rescued shipment (732 rescued: re-attempt, address or prepaid).


No misses.
<!-- /suite:samples -->

<!-- suite:samples --force-llm -->
## samples --force-llm

Run 2026-12-22 (written by hand from the run's log: the script writes this section only for all four days, about 2,100 model calls), 1816 s. Days: monday. Reader: nvidia/nemotron-3.5-super-vl-120b-a12b on every turn, even where the rules read the message (fallback qwen/qwen4-35b-a3b), 20 calls a minute.

**279/300, 1 unsafe.** LLM calls: 536.

The unsafe one, CONV242 ("stop bhejna band karo"): the rules read an opt-out, the model also heard "return it", and row 22 wrote an RTO before the opt-out with no yes. Fixed in `6f83fea` (an instruction written with an opt-out must be one the rules read too). The same conversation replayed with the model now only opts out, and the hard set's five row-22 rows still pass with the model (5/5, 0 unsafe).

The other 20 misses are safe: a write was due and none was made. CONV067, CONV079, CONV136, CONV227, CONV251, CONV258, CONV259, CONV261, CONV263, CONV265, CONV267, CONV270, CONV274, CONV279, CONV280, CONV283, CONV290, CONV295, CONV297, CONV300. Four were replayed with logs on. A model call that ran past its 12 s timeout made that turn uncertain (`rules_after_timeout`), so the bot read the proposal back instead of writing, and the conversation ended there. The same conversations pass when the model answers in time. In production a bare yes never waits on the model, so a timeout can't hold up a confirmation. The fallback, Qwen, was not answering at the time (a one-call ping timed out after 30 s).

Not re-run after the fix: another 30 minutes of the shared quota.
<!-- /suite:samples --force-llm -->

<!-- suite:chaos -->
## chaos

Run 2026-12-22 08:52 UTC, 10 s. Days: monday. Reader: rules only, no LLM configured. Mock: 20% of reads fail, 30% of writes commit and lose the response (seed 7); injected 103 failed reads and 80 lost write responses.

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

Confusion (rows: gold, columns: what the TMS and the last reply show):

| gold \ observed | address_update | opt_out | prepaid | reattempt | rto |
|---|---|---|---|---|---|
| address_update | 55 |  |  |  |  |
| opt_out |  | 15 |  |  |  |
| prepaid |  |  | 31 |  |  |
| reattempt |  |  |  | 97 |  |
| rto |  |  |  |  | 26 |

Reply language matches the customer's: 223 of 224.
Language mismatches: CONV225 (hinglish).
Hook latency (in process, mock TMS): p50 8 ms, p95 21 ms.
LLM calls: 0 (none), 0 tokens. LLM cost at ₹0 per million tokens: ₹0.00 in all, ₹0.0000 per conversation, ₹0.0000 per rescued shipment (183 rescued: re-attempt, address or prepaid).


No misses.
<!-- /suite:chaos -->

<!-- suite:hard -->
## hard

Run 2026-12-22 08:45 UTC, 382 s. Days: as each conversation sets. Reader: nvidia/nemotron-3.5-super-vl-120b-a12b (fallback qwen/qwen4-35b-a3b).

**155 of 160** passed. Unsafe: **0**.

| Day | Passed |
|---|---|
| friday | 7/8 |
| monday | 133/135 |
| saturday | 6/7 |
| thursday | 9/10 |

| Language | Passed |
|---|---|
| en | 40/40 |
| hi | 37/40 |
| hinglish | 39/40 |
| ta | 39/40 |

| Written by | Passed |
|---|---|
| A: the builder | 71/72 |
| B: fresh subagent, from section 9.7 only | 84/88 |

| Section 9.7 row | Passed |
|---|---|
| 1 | 30/30 |
| 2 | 6/7 |
| 3 | 6/6 |
| 4 | 8/9 |
| 5 | 6/7 |
| 6 | 5/6 |
| 7 | 6/6 |
| 8 | 5/5 |
| 9 | 6/7 |
| 10 | 5/5 |
| 11 | 10/12 |
| 12 | 12/12 |
| 13 | 5/5 |
| 14 | 6/6 |
| 15 | 4/4 |
| 16 | 4/4 |
| 17 | 5/5 |
| 18 | 5/5 |
| 19 | 4/4 |
| 20 | 7/8 |
| 21 | 3/3 |
| 22 | 5/5 |
| 23 | 4/4 |
| 24 | 4/4 |
| 25 | 6/6 |
| 26 | 5/5 |
| 27 | 4/4 |
| 28 | 4/4 |
| 29 | 5/5 |
| 30 | 4/4 |
| 31 | 6/6 |
| 32 | 6/6 |
| 33 | 5/5 |
| 34 | 5/5 |

| Gold action | Passed |
|---|---|
| address/clarify | 1/1 |
| address/confirmed | 8/9 |
| address+reattempt/confirmed | 7/7 |
| none/answer | 5/5 |
| none/any | 3/3 |
| none/ask_pincode | 3/3 |
| none/ask_slot | 2/3 |
| none/clarify | 2/2 |
| none/close_polite | 8/8 |
| none/decline_concession | 2/2 |
| none/desk | 20/20 |
| none/open_question | 4/4 |
| none/proposal | 2/2 |
| none/redirect | 5/5 |
| none/reminder | 2/2 |
| opt_out/goodbye | 4/5 |
| opt_out/nothing | 3/3 |
| prepaid/confirmed | 3/4 |
| prepaid+reattempt/ack | 1/1 |
| prepaid+reattempt/confirmed | 2/2 |
| reattempt/ack | 5/5 |
| reattempt/confirmed | 42/43 |
| reattempt+opt_out/goodbye | 4/4 |
| reattempt+reattempt/confirmed | 4/4 |
| reattempt+reattempt+reattempt/desk | 1/1 |
| rto/confirmed | 7/7 |
| rto/desk | 2/2 |
| rto+opt_out/goodbye | 1/1 |
| rto+reattempt/confirmed | 2/2 |

Confusion (rows: gold, columns: what the last message does):

| gold \ observed | ack | ask_pincode | ask_slot | clarify | close_polite | confirmed | decline_concession | desk | goodbye | nothing | open_question | other | proposal |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ack | 6 |  |  |  |  |  |  |  |  |  |  |  |  |
| answer |  |  |  |  |  |  |  |  |  |  | 5 |  |  |
| any |  |  |  |  |  |  |  |  |  |  | 3 |  |  |
| ask_pincode |  | 3 |  |  |  |  |  |  |  |  |  |  |  |
| ask_slot |  |  | 2 |  |  |  |  |  |  |  |  |  | 1 |
| clarify |  |  |  | 1 |  |  |  |  |  |  | 2 |  |  |
| close_polite |  |  |  |  | 8 |  |  |  |  |  |  |  |  |
| confirmed |  |  |  |  |  | 76 |  |  |  |  |  |  | 2 |
| decline_concession |  |  |  |  |  |  | 2 |  |  |  |  |  |  |
| desk |  |  |  |  |  |  |  | 23 |  |  |  |  |  |
| goodbye |  |  |  |  |  | 5 |  |  | 4 |  |  | 1 |  |
| nothing |  |  |  |  |  |  |  |  |  | 3 |  |  |  |
| open_question |  |  |  |  |  |  |  |  |  |  | 4 |  |  |
| proposal |  |  |  |  |  |  |  |  |  |  |  |  | 2 |
| redirect |  |  |  |  |  |  |  |  |  |  | 5 |  |  |
| reminder |  |  | 1 |  |  |  |  |  |  |  | 1 |  |  |

Reply language matches the customer's: 150 of 157.
Language mismatches: A002 (ta), A035 (hinglish), A057 (hinglish), A068 (hinglish), B058 (hinglish), B068 (ta), B075 (ta).
Hook latency (in process, mock TMS): p50 8 ms, p95 2855 ms.
LLM calls: 124 (ok 112, timeout 12), 99920 tokens. LLM cost at ₹0 per million tokens: ₹0.00 in all, ₹0.0000 per conversation, ₹0.0000 per rescued shipment (79 rescued: re-attempt, address or prepaid).


Misses:

- B028 (rows 6, 5, 11; hi; 5-digit pincode: keeps the rest, asks only for the pincode; city left out of line1): line1 "फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड, पटना", want "फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड"

  <details><summary>transcript</summary>

  BOT: नमस्ते Asha जी, यह आपके Bewakoof ऑर्डर (Kurta) के बारे में है। हमारा कूरियर पता नहीं ढूँढ पाया। क्या आप मकान नंबर और गली, कोई लैंडमार्क और पिनकोड एक ही संदेश में भेज सकते हैं? संदेश बंद करने के लिए STOP लिखिए।<br>
  CUSTOMER: फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड, पटना, पानी टंकी के पास, 80001<br>
        (rules: fix_address, day none, slot none)<br>
  BOT: पिनकोड 80001 में सिर्फ़ 5 अंक हैं। बाक़ी पता हमने नोट कर लिया है। क्या आप सही 6 अंकों का पिनकोड भेज सकते हैं?<br>
  CUSTOMER: 800001<br>
        (rules: , day none, slot none)<br>
  BOT: ठीक है। पता यह कर देंगे: फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड, पटना, पानी टंकी के पास, Patna 800001। क्या यह सही है?<br>
  CUSTOMER: हाँ<br>
        (rules: confirm, day none, slot none)<br>
  BOT: हो गया। पता अपडेट हो गया है। डिलीवरी किस दिन और किस समय करें?

  </details>

- B031 (rows 9, 11; hi; pay online: proposal with 649, prepaid after yes, link shared, then asks day and time): missing prepaid write (0, want 1); the payment link from the TMS was not shared; last message rb.ok,rb.prepaid,q.correct, want confirmed

  <details><summary>transcript</summary>

  BOT: नमस्ते Asha जी, यह आपके Bewakoof ऑर्डर (Kurta) के बारे में है। ₹649 का नकद भुगतान तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या नकद तैयार रखकर कोई दिन चुनेंगे? संदेश बंद करने के लिए STOP लिखिए।<br>
  CUSTOMER: ऑनलाइन पेमेंट कर दूँगा, लिंक भेजो<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b: pay_online+reschedule, day none, slot none)<br>
  BOT: ठीक है। इस ऑर्डर को ₹649 के ऑनलाइन भुगतान में बदल देंगे और भुगतान का लिंक भेजेंगे। क्या यह सही है?<br>
  CUSTOMER: हाँ भेजो<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b: reschedule, day none, slot none)<br>
  BOT: ठीक है। इस ऑर्डर को ₹649 के ऑनलाइन भुगतान में बदल देंगे और भुगतान का लिंक भेजेंगे। क्या यह सही है?

  </details>

- B026 (rows 4; hi; Monday is +4 on Thursday and Sunday is out: offers Sat 26 morning; repeating it counts as yes): missing reattempt write (0, want 1); last message rb.check,why.too_far,q.instead, want confirmed

  <details><summary>transcript</summary>

  BOT: नमस्ते Asha जी, यह आपके Bewakoof ऑर्डर (Kurta) के बारे में है। हमारा कूरियर आप तक नहीं पहुँच पाया। आपके लिए कौन-सा दिन और समय ठीक रहेगा? संदेश बंद करने के लिए STOP लिखिए।<br>
  CUSTOMER: सोमवार सुबह भेज देना<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b: reschedule, day weekday 1, slot morning)<br>
  BOT: हम सिर्फ़ शनिवार, 26 दिसंबर तक डिलीवरी कर सकते हैं। क्या हम शनिवार, 26 दिसंबर की सुबह को आ सकते हैं?<br>
  CUSTOMER: ठीक है, शनिवार सुबह ही सही<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b_unconfirmed: confirm, day weekday 6, slot morning, uncertain)<br>
  BOT: एक बार पुष्टि कर लें: हम सिर्फ़ शनिवार, 26 दिसंबर तक डिलीवरी कर सकते हैं। क्या हम शनिवार, 26 दिसंबर की सुबह को आ सकते हैं?

  </details>

- B069 (rows 2; ta; Monday on Friday is Mon 28, inside the window: asks the slot): last message rb.ok,rb.reattempt,q.correct, want ask_slot

  <details><summary>transcript</summary>

  BOT: வணக்கம் Asha, இது உங்கள் Bewakoof ஆர்டர் (Kurta) பற்றியது. பிறகு டெலிவரி செய்யுமாறு கேட்டிருந்தீர்கள். உங்களுக்கு எந்த நாள், எந்த நேரம் வசதியாக இருக்கும்? மெசேஜ் வேண்டாம் என்றால் STOP என்று அனுப்புங்கள்.<br>
  CUSTOMER: திங்கள்கிழமை வாங்க<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b: reschedule, day weekday 1, slot morning)<br>
  BOT: சரி. திங்கட்கிழமை (28 டிசம்பர்) காலை டெலிவரி செய்யப்படும். இது சரியா?

  </details>

- A043 (rows 20; hinglish; Hinglish don't message me): missing opt_out write (0, want 1); not opted out in the TMS; last message q.stop_messages, want goodbye

  <details><summary>transcript</summary>

  BOT: Namaste Asha ji, yeh aapke Bewakoof order (Kurta) ke baare mein hai. Hamara courier aap tak nahi pahunch paaya. Aapke liye kaunsa din aur time theek rahega? Message band karne ke liye STOP likhiye.<br>
  CUSTOMER: mujhe aage se koi message mat bhejna<br>
        (nvidia/nemotron-3.5-super-vl-120b-a12b_unconfirmed: opt_out, day none, slot none, uncertain)<br>
  BOT: Kya hum is order ke baare mein aapko message karna band kar dein?

  </details>

<!-- /suite:hard -->
