# Customer work agent

A generic agent for a lane that has a customer and business hours: people write on Slack or in a ticket system, or send mail, and the agent finds the request, opens a card, tries safe fixes and proposes time. Not for personal or internal lanes.

## How a check works
1. **Hours.** Only inside the profile's hours (default Mon to Fri 07:00 to 18:00, `Europe/Zurich`, every 30 min, public holidays off). Desk starts the checks itself.
2. **Step 1, plain code.** Each source is a command that prints `{"items":[{"key","title","text","ref","link","person","fingerprint"}],"cursor":...}`. It receives `AGENT_CURSOR`. Items are claimed in a ledger (one file per item, created atomically), so the same item never gets two cards. No model is used.
3. **Cards.** A new item opens one card (`ref` = the source permalink or id, tag `found-by-agent`). A changed item adds a follow-up to the same card.
4. **Step 2, the model.** Only if something is new or changed, and below the daily cap, the profile's `dispatch` command runs once per item with the item as JSON on stdin.
5. **Heartbeat.** Every check sends the complete open list to desk.

## Safe by default
Reading, notes, drafts and desk updates run alone. Every outward text (chat, mail, ticket comment, merge, time booking) is a draft until the owner says Yes on the exact text. `tools/agent-hook.mjs` enforces the hard rules from the profile (`rules`): time goes only through the named script, no estimate wording in time text, no standing card, no outward send without approval.

## Profile
`<data>/agent-profiles/<name>.json`; the example is `config/agent-profiles/_example.json`. Secrets appear by name only. Files starting with `_` are not loaded.

## Status
The pill and panel use `GET /api/agent/status`; `POST /api/agent/<name>/pause|resume|run`.
