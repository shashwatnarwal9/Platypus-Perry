# Progress

Updated 22 December 2026, during Phase 0.

## Gates

| Gate | Status |
|---|---|
| 0 Ground truth | In progress. Blocked on Fly (flyctl, account, card) and the NVIDIA key |
| 1 Mock, client, ledger, feed | Not started |
| 2 Agent and hooks, deployed | Not started |
| 3 Hard set | Not started |
| 4 Feed, outreach, reminder, web chat | Not started |
| 5 Console | Not started |
| 6 Brand config, docs, demo | Not started |
| 7 Freeze | Not started |

## Phase 0

- [x] Pack read: README, brief and transcript in full. The JSONL statistics match §5 exactly.
- [x] Discovery draft: `docs/discovery.md`, under 900 words (a unit test checks it).
- [x] TMS probe: `docs/tms-contract.md`. 106 calls, 0 failed checks, 3 small differences from §4.
- [x] NVIDIA `GET /v1/models`: 33 models, including all six named in §9.2.
- [x] Scaffold: Hono server with `/healthz`, a hello page that runs one database query, temporary `/slow`; release command; Dockerfile; `fly.toml` from §6.
- [ ] User: install flyctl, `fly auth login`, card on the account; install gh, `gh auth login`.
- [ ] Create the Fly app and Postgres (`dellivery-ndr-rescue`, `dellivery-ndr-rescue-db`, region `sin`), attach.
- [ ] First deploy, after the user's yes. The hello page reaches Postgres.
- [ ] User: NVIDIA key in `.env` as `LLM_API_KEY`; then `node --env-file=.env scripts/llm-ping.mjs`.
- [ ] `fly status` shows exactly one Machine, still running 10 minutes after the last request.
- [ ] Measure a 55 s silent request through Fly's proxy, with and without keep-alive; write it down; remove `/slow`.
- [ ] Reviewer at the gate.

## Open questions for the user

1. The GitHub repo is `shashwatnarwal9/Platypus-Perry`; the spec says `platypus-perry`. Rename, or keep?
2. Is that repo public yet?
3. §9.3 gives every `preferred_language: hi` customer a Devanagari opener, including Delhi, Mumbai and Jaipur. Fatima says half the north replies in Hinglish. Keep §9.3 (replies switch to the customer's script anyway)?
4. Desk contact text. Until then: "reply HELP and our team will talk to you here".
5. Later: native Hindi and Tamil readers for `docs/templates-review.md`.

Questions for Ritu are in `docs/discovery.md`.

## Re-probe

Thursday 24 December IST: the re-attempt window then includes a Sunday, so the Sunday error code can be recorded.

## Next step

Once Fly is ready: create the app and database, deploy the hello page (ask first), run the Gate 0 checks. Per §18, Phase 1 (mock TMS, client, ledger, feed reader) waits for Gate 0 unless the user allows an early start; none of it needs Fly.
