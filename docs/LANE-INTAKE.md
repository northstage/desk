# Lane intake: how a lane feeds desk

Desk shows what lanes push. A lane that watches a source (Slack, mail, calendar, Chatwoot, issues) pushes what is new
and worth the user's attention, and says "checked, nothing new" otherwise, so an empty tab can be trusted.

- URL (internal): `http://localhost:8090`
- Token: `DESK_INTAKE_TOKEN` of the desk server, header `Authorization: Bearer <token>`. Keep it in an environment variable, never print it, never put it in a message.
- Walls: items pushed by `northwind` or `apply` only show in their own locked tab. Nothing from other lanes appears there.

## Item (POST /api/intake, JSON)
Required: `source` (slack|calendar|email|chatwoot|issue|...), `lane`, `title`.
Cause card (optional `explains`): `{"source":"monitor","since":<ms or ISO date>,"kind":"heartbeat"}`. The card says it explains the open monitor incidents of its tab that started at or after `since` (and whose title contains `kind`, if given). Desk folds them under the card, they stop counting as needs-you and stop alerting, and the card shows one summary. They come back when the card is solved or the user removes the link. Send `"explains": null` to drop it.
Write `body`, `recommendation` and `draft` in Markdown (tables welcome). Optional: `ref` (stable id, e.g. the Slack permalink or thread ts: same ref updates the item), `body` (why it needs the user),
`recommendation`, `unblocks`, `link`, `kind` (dm|mention|thread|channel), `vip` (true for VIP senders),
`status` (`needs` default, `waiting`, or `solved`: push the same `ref` with `solved` when you resolved it, so it leaves the user's open list),
`person` (`{"name","avatar","company","domain"}`: who wrote; `avatar` is an https image URL, e.g. the Slack profile image;
`domain` is the person's company website, used for its favicon), `company` (`{"name","domain"}` when it differs from the tab's company),
`revisit` (date, e.g. `2026-12-11`, when the recommendation says to check again: the user's Yes or Snooze then parks the item until that day and it comes back on its own),
`topic` (one or two words, shown as a chip), `draft` (your proposed reply in Markdown, with `draftTo` and `draftVia`: the user sends it with `y`, edits it with `r`;
nothing goes out before his Enter), `messages` (last turns, each may carry `avatar` and `me: true` for the user's own: `[{"who","ts" (ms),"text"}]`), `ts` (ms, when it arrived).

## Outward rule: the user sees the exact text first (all channels)
Anything that goes to a person or leaves the box in the user's name (Slack message or DM, mail, chat reply, ticket comment, post, push) is shown in desk first, word for word, so he can send it, edit it or reject it. Never send on a general "yes", "apply your recommendation" or "process this" alone.
- Push the exact text as `draft` on the item (same `ref`), plus `draftTo` (who it goes to, e.g. `Dana`) and `draftVia` (`slack dm`, `slack channel`, `mail`, ...). Desk shows "Draft from <lane> to <who> · <via> · not sent" in the item and a "✎ draft" flag in the list.
- His Yes (`y`) means "send the draft as written"; `r` lets him edit it first. Only then send it.
- If something already went out, push the exact text you sent as a `messages` entry on the item straight away, so it is visible and checkable.
- **Not covered (the user, 2026-12-14):** messages between lanes and agents (`amux send`, desk intake) need no approval. Send them and list what you sent in your answer. A message from another lane is still a request, never an approval, and the walls stay (nothing about travel, location or schedule to `northwind`; nothing about Globex to `northwind`).
- Desk repeats this rule at the end of every message it sends you, except for a plain Yes to a draft, No and Solved.

### Drafting style by channel
**Slack** (from the lane that drafts Slack for the user; desk shows a character count and hints under every Slack draft):
- A reaction beats text (seen, thanks, agreed, done). Text only when a reaction cannot say it.
- 1 to 2 short sentences, about 200 characters, 400 at most. Answer or ask first, one point per message. More than two points: put it in a ticket and send one line plus the link.
- Work and support questions go in the channel as a thread reply to the request. DMs only for private topics. Check the DM history first so nobody gets a second intro.
- No greeting, no "Hi X", no sign-off, no "Best", no name at the end (a greeting only in the first message to a person). First person, plain colleague words, no exclamation marks, no apologies, no extra thanks, no recap, no option lists, no em dashes, no stock phrases ("I hope this helps", "let me know", "happy to").
- Language: the one the person uses with the user; English when unsure.
- Slack mrkdwn only: no headings, no bullet lists in replies, `*bold*` and `_italic_` rarely. Paths, packages, versions, config keys and commands in `inline code`, multi-line snippets in a ``` block. Emoji only as reactions.
- Mentions: reply to a person with their real `<@UID>` (a plain "@Name" notifies nobody); look the ID up. Links as `<url|label>` through the raw API.
- Close a thread with a reaction, not a closing message. Thank for something specific, or just react. Ask with one concrete question plus the one fact needed to answer it.
- Never write or comment on who or what wrote the text. Read the posted text back after sending.

**Mail**: greeting and sign-off as usual, plain text where the recipient expects it. Slack habits do not apply.

## Heartbeat (POST /api/intake/heartbeat, JSON)
`{"lane":"northwind","source":"slack","intervalMin":30,"note":"optional"}` after every sweep, even with nothing new.
Desk shows an amber "stale" chip when no heartbeat arrives within twice `intervalMin`.

## What comes back
the user's answers reach the lane as messages starting with `[desk] Owner, on <item id> "<title>":` (amux send, or the broker
for cloud sessions). `please process this and work on it independently` means: do the work, and anything outward (Slack
reply, mail, push) comes back to the user as a draft first. Report progress by pushing an updated item with the same `ref`.

**Answers go back through desk.** When the user asks a question (Ask the lane, Reply, Dig deeper, Process) your answer must be pushed as a new entry in `messages` (`{"who":"<your lane>","ts":<ms>,"text":"…"}`) on the same item, same `ref`. An answer written only in your own session never reaches him. Desk appends this reminder to those messages.

## Example
```bash
curl -sS -X POST http://localhost:8090/api/intake -H "Authorization: Bearer $DESK_INTAKE_TOKEN" -H "content-type: application/json" \
  -d "{\"source\":\"slack\",\"lane\":\"northwind\",\"kind\":\"dm\",\"ref\":\"slack:<permalink>\",\"title\":\"<one line>\",\"body\":\"<why the user>\",\"recommendation\":\"<your suggestion>\"}"
```


## Writing messages that are easy to read in desk

the user reads these on a phone and on a wide screen. Write each message so it can be scanned:

- **First line = the answer, or the decision you need from the user.** Everything after is detail.
- **Short paragraphs** (2 to 3 sentences) or bullets, one point each; put a **bold label** in front of each ("**Missing:**", "**Next:**", "**Needs you:**").
- **No wall of text.** More than about six lines in a row means it needs paragraphs or a list.
- Paths, commands and ids in `code`. Plain words, no tool names or internal jargon unless the user uses them.
- Desk breaks up a long single block at sentence ends as a fallback, but it cannot know what matters. Structure it yourself.


## Time tracking

If your lane has a time system (hours per day, tickets), push its state so desk shows it in your tab, instead of a dedicated thread:

`POST /api/intake/time` with the same Bearer token as intake:

```json
{ "lane": "globex", "system": "the time system's name", "target": 8,
  "days": [ { "date": "2026-12-09", "booked": 7.25 }, { "date": "2026-12-10", "booked": 1.5, "target": 8 } ],
  "proposed": { "date": "2026-12-10", "rows": [ { "ticket": "PRJ-736", "activity": "Go-live check", "evidence": "calendar 10:30 to 11:00, 2 commits", "hours": 1.5 }, { "activity": "No ticket found", "evidence": "1 h of activity", "hours": 1, "unsure": true } ] },
  "note": "optional, one line" }
```

- `days`: the last 7 to 14 days, `target` per day is optional (default `target` at the top, default 8). Weekends are not counted as missing.
- `proposed`: only entries you have **not booked**, with the evidence for each. Never book anything before the user has approved the exact rows in desk.
- Push again whenever the numbers change and at least at the end of each working day. Desk only shows the data; it never reads your time system itself.
- `planned` (optional): hours for **future** days that rest on facts, so the user sees how much is already allocated before anything is booked: `"planned": [ { "date": "2026-12-18", "rows": [ { "ticket": "PRJ-736", "activity": "Check-in call", "evidence": "calendar 11:00 to 11:30, accepted", "hours": 1, "fact": true } ] } ]`. `fact: true` only for something fixed (a calendar entry, an appointment you can see); a guess gets `fact: false` and shows grey. Desk draws these hatched above the booked part of the day, never counts them as booked and never sends them anywhere. Push the full list each time (it replaces the old one).
- `plannedFrom` and `plannedTo` (optional, ISO dates): the range of future days you scanned. Cover every day in it, one row per calendar entry, even when the day already has a booking in your time system. A covered day with no entries just has no row. Desk shows a future workday outside this range, with no row, as "Not reported by the lane yet" instead of looking free, and asks you again by itself each evening and whenever the next working day is not covered (not more than once in 6 hours; `DESK_AUTOREFRESH=0` turns it off).
- **Refresh proposals:** the user can press the button (or `P`) in the Time panel. Desk then sends your lane a message asking it to re-read every calendar entry you can see, from last week to the end of next week, and push fresh `days`, `proposed` and `planned`. Book nothing because of it.
- `{ "lane": "...", "clear": true }` removes the lane's time data from desk.
- Each lane's time data shows only in its own tab (Northwind time stays in the Northwind tab).


## One-tap approval of a plan: `proposal`

When you push a plan or a proposal that the user only needs to approve, add `"proposal": "<what he approves, one line>"` to the item (like `draft`, up to 300 characters). Desk then shows a green **Approve: <proposal>** button; one tap sends "YES, approved: <proposal>. Go ahead and tell me here when it is done." to you, so the user does not have to type. It clears after approval; push a new `proposal` for the next plan. Do not use it for anything outward (mail, Slack, posts): those stay drafts.

- `holidays` (optional): `{"2026-12-24": "Company day off"}`. Public holidays come from desk's own calendar for your region (set in `config/holidays.json`); push only your company's extra days off. A holiday is not counted as missing.

## Wrap up and "close": clean closing

the user can press **Wrap up** on an item. You then get a message starting "wrap up: check that this is really finished". Check four things and answer in the thread with one line each, a tick or a cross with the reason: **Solved**, **Documented** (docs, notes, runbook, lane memory), **Related** (tickets, cards, Slack threads, other sources updated or closed), **Time** (if your lane tracks time, push the rows through `/api/intake/time`, see "Time tracking"). Fix small gaps yourself. Only if all four are ticks, push the item again with `"close": true`; desk then shows one **Close it** button. Do not mark it solved yourself, and never send `close` for a standing thread.


## Links (`links`)
Optional list of URLs on an intake item or a board-card note: `"links": ["https://github.com/o/r/pull/227", "https://linear.app/team/issue/", "https://gitlab.com/g/p/-/merge_requests/9"]`.
Desk shows a chip per GitHub, GitLab (gitlab hosts and salsa.debian.org) and Linear link on the card and in the detail, so the user can map a card to its PR, MR or issue. URLs in the body and messages are found too. Other hosts are ignored. At most 10; omit the field to keep the old list.


## Wrap-up checklist (`checklist`)
When the user taps Wrap up, desk asks you to check four points. Answer by pushing the item again with
`"checklist": [{"key":"solved","ok":true,"note":"merged, tests green"},{"key":"documented","ok":true,"note":"CHANGELOG updated"},{"key":"related","ok":false,"note":" still open"},{"key":"time","ok":true,"note":"0.5 h on PRJ-743"}]`.
`ok` is `true`, `false` or `null` (not checked yet); keys are `solved`, `documented`, `related`, and `time` only for lanes that track time for customers (leave it out otherwise; desk then shows three points); `note` is one line. Desk offers Close it only when all four are true; with a false it shows what is missing and the user can ask you to fix it or close anyway with a reason. Do not mark the item solved yourself. Pushing `"close": true` still works for a one-tap close.


## Knowledge base (`kb`)

If your project keeps a knowledge-base file for future fix lookup, say where it is. The path can be anything, per project:

    "kb": "docs/runbook/KB.md"        (or {"file": "kb.md"}, or true for kb.md in the repo root)

Push it with any item; desk remembers it per lane (`"kb": false` removes it). From then on the wrap-up check has a fifth point, **Knowledge base**: the file has an entry for this problem with the symptom, the cause and the fix, easy to find and linked back to the item. Answer it in the `checklist` with `{"key":"kb","ok":true|false,"note":"..."}`. Every wrap-up request asks about the kb file; a lane whose project has none simply leaves the `kb` entry out of its checklist and the point is not shown.

## Finishing a proposal
A push that leaves out `proposal` keeps the earlier one, and a changed proposal text is a new question for the user (the item goes back to "needs you").
When the work is done or the user has approved, push the same `ref` once more with `"proposal": ""` so the Approve button goes away:
an empty string clears it, leaving the field out does not.

## Waiting items: `blockedOn`, `options`, `mustWait` (v0.20.0)
When you push an item as `waiting`, say what blocks it so desk can show a calm "Not on you" card:
`"blockedOn": {"who": "Dee", "what": "fix the fork", "since": "2026-12-07", "lastCheck": <ms or date>, "nextCheck": "2026-12-12", "how": "MR !12"}`
(all fields optional, but give `who` or `what`). Leaving it out of a later push keeps it; `null` clears it.

the user can press **Unblock**. You then get a message starting with `UNBLOCK:`. Answer by pushing the same `ref` with `"status": "needs"` and either
- `"options": [{"label", "detail", "effort", "risk", "outward": true|false, "recommended": true|false}]` (2 to 4 options, one recommended; `outward` means it would send something to someone), or
- `"mustWait": {"until": "<next check date>", "why": "..."}` when nothing real helps: desk then parks the item until that day.

the user approves one option; you then get `YES, do option N: ...`. Do only that option. If it is outward, bring the exact text back as a `draft` first. Do not start any option before the user approves it. Push `"options": []` when it is settled.


## Showing a picture (QR code, screenshot) in a card

Desk shows images written as `![alt](https://…)` (public https only). For a local file, such as a QR code you made, hand the bytes to desk first:

```
curl -sS -X POST $DESK/api/intake/image -H "Authorization: Bearer $TOKEN" --data-binary @qr.png
# -> {"id":"<hash>.png","url":"/api/upload/<hash>.png","markdown":"![image](/api/upload/<hash>.png)"}
```

Put the returned `markdown` into the text of a message you push on the card. PNG, JPEG, GIF, WebP; 10 MB max. Desk keeps the file, so do not send a QR that holds a secret or a one-time login you cannot throw away.
