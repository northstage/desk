# Work agent

A generic agent for a lane that serves a stream of requests with working hours (a customer, a project, an internal team, a service desk): people write on Slack or in a ticket system, or send mail, and the agent finds the request, opens a card, tries safe fixes and proposes time. Not for purely personal lanes. "Customer" in the profile and in this text stands for any such customer, project or team.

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


## The AI step (stage A)

With `dispatch` and `ai` in the profile, each new or changed item from a source listed in `dispatch.sources` (at most `dispatch.maxPerCheck` per check, and never beyond the daily `cap`) starts `tools/agent-dispatch.mjs`. It runs one fresh, headless `claude -p` session per card, in the customer's own working directory and on the customer's own Claude account (the launcher in `ai.cmd`, for example a per-lane wrapper that refuses with exit 78 instead of falling back to another account).

- The session is read-only: `ai.allowedTools` and `ai.disallowedTools`, permission mode `dontAsk`, and a PreToolUse hook (`tools/agent-hook.mjs`) that enforces the hard rules in code. For shell calls, `ai.bashAllow` is a list of anchored regexes; a command that matches none of them, or that chains, pipes, redirects or substitutes, is refused.
- The session sees only its own card (the card fence) plus the customer's rules text in `ai.prompt`.
- It answers with one JSON object: `notes` (facts for the owner) and an optional `draft` (`text`, `to`, `via`). The dispatch step writes both to the card; the draft waits for the owner's Yes. Nothing is ever sent by the session.
- Every run is in `audit.jsonl` (`action: ai`: duration, cost, turns, whether a draft came out, or the error), and the panel's activity log shows it.

## Guarding against split conversations

A source should give one item per request, not per message: consecutive messages of one conversation belong in one item (stable `key` = the first message, `fingerprint` = the newest activity), so a later message is a follow-up on the same card. Desk adds two safety nets that do not depend on the source:

- **Burst guard:** if one source reports more than `maxNewPerCheck` (default 5) new items in a single check, only the first few get cards. The rest are held in the ledger (state `held`, never analysed) behind one summary card that lists them, and the pill says "N new items held back".
- **One AI run per person per check:** several new items from the same person wait for the next check instead of starting several sessions.

## Issue correlation

`server/correlate.mjs` compares open cards inside one lane and wall. Exact keys (ticket ids, merge request or issue URLs, Slack message links) mark a duplicate; shared host names only mark a related card. Without a shared key, a tf-idf cosine over the words counts only when it is high, or moderate with the same person or channel within six hours. The newer card points at the older one. `POST /api/dup/merge {id, into}` and `POST /api/dup/notsame {id, other}` are the only ways a suggestion has an effect.
