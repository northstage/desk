# Changelog

All notable changes to desk are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/). The single source of truth is the `VERSION` file; releases are tagged `vMAJOR.MINOR.PATCH`.

## [Unreleased]

## [0.27.0] - 2026-12-25

### Added
- The AI step of a work agent (for a customer, project or team), stage A: one fresh read-only Claude session per new or changed item, on the customer's own account and in the customer's own working directory, started by `tools/agent-dispatch.mjs`. It sees only its own card, writes notes and an optional draft to the card (the draft waits for approval, nothing is sent), and can only run the shell commands on a per-profile read-only whitelist (`ai.bashAllow`, regexes, no chaining or pipes), enforced by the PreToolUse hook. Limited to the sources a profile names, a few per check, and the daily cap; a missing customer account stops the run and never falls back to another account.
- Issue correlation: a card that is probably a duplicate of an older one shows "Possible duplicate of X" with Merge and Not the same (same ticket id, same link or the same Slack message, or very similar wording close in time from the same person or channel), plus a "Related" line for cards that only share a host name. Local word matching only, nothing leaves the box, nothing merges without a tap; Merge moves the notes and the draft and closes the duplicate. `server/correlate.mjs`, `POST /api/dup/merge` and `/api/dup/notsame`.
- Safety nets against a conversation split into many cards: a burst of more than five new items from one source in one check is held behind one summary card and not analysed, and a person gets at most one AI run per check.
- A draft that a lane replaces with new text shows "updated HH:MM" in its header, so you can tell the new text from the old one.
- The agent pill turns to Problem and names the reason when the AI step or the card creation fails.

### Changed
- The sources and replies block takes one line instead of a screenful: stale sources no longer open the list by themselves, the summary says "9 sources" instead of naming each, and the list is small wrapping chips.
- The agent panel is redrawn only when its content changed and keeps its scroll position.

### Fixed
- "Open first" in the red customer bar always answers: it says when the item is already open, retries with all items when the item is not in the open list, and reports a load error instead of doing nothing; on a phone it always shows the card.
- An item whose card could not be created is retried on the next check instead of being forgotten; the check reaches desk on its own host address; the AI step finds its launcher outside a login shell; failed AI runs no longer use up the daily cap.
- A card the agent found keeps its whole thread when notes, follow-ups or a merge are pushed later; before, a later push replaced it.

## [0.26.0] - 2026-12-24
- Customer work agent: a generic, reusable agent for lanes with a customer and business hours. Every 30 minutes, Monday to Friday 07:00 to 18:00 (per profile, with public holidays), plain code asks the sources what changed since a cursor and compares it with a ledger of seen items, so a quiet check costs no model call. A new request gets its own card (`found-by-agent`), a change goes to the same card as a follow-up, never a duplicate. A model agent starts only for new or changed items, below a daily cap, through the profile's dispatch command. Everything outward stays a draft until the owner says Yes.
- A profile per customer (`<data>/agent-profiles/<name>.json`, example in `config/agent-profiles/_example.json`): sources as commands that print `{items:[...]}`, hours, cap, rules, secret names only. Desk starts the checks itself, no cron needed; `tools/agent-run.mjs <profile> [--now]` runs one check.
- The agent pill in the toolbar of the customer's tab (working, idle with next check, off hours, paused, problem) and a panel with today's checks, budget, source health and an activity log, with Pause, Resume and Run now.
- Rules as code (`tools/agent-hook.mjs`, a PreToolUse hook): no direct time push, no estimate wording in time text, no standing card for a Slack question, no outward send without a Yes on the exact text. Each decision goes to an audit log.
- New `test/agent.test.mjs`: unit tests plus integration tests that run the real check script against a real desk, the status API and the hook script.
- The first look at a source only learns what is already there (state `baseline`, no cards), so switching a customer on does not flood the list with old items; a profile can set `firstRun: "cards"`.
- The agent pill also shows on the tab of a lane whose tab does not list its lanes to the browser (a profile can name its tab with `tab`).
- Every card now stores its `ref`, so a copy of a card pushed by a lane no longer creates a duplicate.

## [0.25.0] - 2026-12-23
- Collapsed text (recommendation, card text) is cut after whole lines with an ellipsis instead of in the middle of a line.
- Pictures in the thread are sharp: the PNG copy is as wide as the picture is drawn times the screen pixel ratio (900 to 1600 px) instead of a fixed 900 px that was scaled up.
### Fixed


### Added


- Standalone mode: `DESK_AMUX=off` runs desk without amux (no board polling, no amux error); `tools/demo.mjs` starts a throw-away desk with made-up sample data; `docs/BACKENDS.md` describes the amux and herdr backends and the HTTP intake.
- New logo, a stack of cards with the needs-you badge, as SVG favicon and app icons.
- Card action row: the low-priority buttons hide earlier so the row never overlaps.
- Open source: Apache-2.0 licence and a public repository. Runs on Linux and macOS and works on phones.

## [0.24.1] - 2026-12-22
First public release. desk is a keyboard-first, phone-friendly inbox for assistants and scripts:
- Tabs per customer or project, an All tab, Focus view, statuses, live updates, installable page with notifications.
- Lanes push items over `POST /api/intake`: drafts, proposals, questions, wrap-up checklists, time tracking. See `docs/LANE-INTAKE.md`.
- Walls: lanes listed in `walls.json` never show in All, counts or search.
- Themes (Catppuccin, Tokyo Night, Gruvbox, Nord, Rosé Pine, Everforest, each light and dark) and an Omarchy theme that follows the desktop.
- The state file survives a crash: fsync, hourly backups, recovery steps in `docs/RECOVERY.md`.
- Phone layout with new thread and settings reachable from the card view.
- Settings per installation: `DESK_OWNER`, `DESK_CONFIG_DIR`, example files in `config/`.
