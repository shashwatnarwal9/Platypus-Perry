-- A silent customer who came back and booked used to stay in "Needs a person": clear the ones already booked or returned.
UPDATE "conversations" SET "needs_human" = false, "needs_human_reason" = NULL
WHERE "phase" = 'resolved' AND "needs_human_reason" IN ('no_reply', 'call_no_answer', 'call_busy', 'call_hung_up', 'call_failed', 'call_no_key');
