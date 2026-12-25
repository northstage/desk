<p align="center"><img src="docs/brand/logo.svg" alt="desk logo" width="120"></p>

<h1 align="center">desk</h1>

One place to see and steer every lane (an AI assistant session or script that works for you): a standalone, responsive web app. One tab per
customer or project, an "All" tab with the newest on top, and a status on every item: **needs you**, **you replied**,
**dig deeper**, **waiting on others**, **solved**. Live over SSE. Keyboard-first and voice-first: every action has a key,
one command box takes dictation, and nothing is sent until you confirm with Enter.

**Runs on Linux and macOS, and works great on mobile phones** (same list, same actions, same voice box, installable to the home screen).

Zero dependencies: plain Node (22 or newer) on the server and plain ES modules in the browser. No build step.

![desk on a desktop, with sample data](docs/screenshots/demo-desktop.png)

## Try it with sample data
```
node tools/demo.mjs
```
Starts a throw-away desk on http://localhost:8099 with made-up cards. Nothing real is read and nothing is sent.

## Run it
```
DESK_DATA=./data PORT=8090 node server/main.mjs
```
Environment (names only, values never go into the repo): `DESK_OWNER` (your name, used in messages to lanes), `DESK_CONFIG_DIR` (your `tabs.json`, `walls.json`, `timetracking.json`, `holidays.json`; the `*.example.json` files in `config/` show the format), `AMUX_URL`, `AMUX_TOKEN`, `DESK_INTAKE_TOKEN`, `DESK_PASSWORD` and
`DESK_AUTH` (login), `DESK_DATA` (store, uploads, push keys), `DESK_DRY_RUN` (record actions, send nothing), `DESK_TABS`,
`DESK_BROKER_*`. Static files in `public/` are served live; changes under `server/` need a restart.

## Test it
Tests run in a container so they never touch your machine:
```
docker build --target test --progress=plain -t desk:test .
```
The tests (`node --test`, about 455) cover: API and store, wrap-up rules, push encryption (RFC 8291/8292), keyboard table, the customer agent (unit tests plus a real check against a running desk), issue correlation, UI guards
(palette, minimum font size, accessibility basics). Accessibility audit: `docs/A11Y.md`.

## How it fits together
- `server/app.mjs` the HTTP API, item model (board cards plus intake items), actions, wrap-up, SSE. `server/store.mjs` JSON store.
  `server/push.mjs` Web Push. JSON and static files are gzipped and ETagged.
- `public/` the whole client: `app.js` (render, keys, dictation), `keys.js` (one key per action, `canDecide`), `md.js`,
  `links.js`, `topics.js`, `sw.js` and `manifest.webmanifest` (installable, notifications).
- **Backends:** desk reads [amux](https://github.com/mixpeek/amux) (board, messages, sessions) and sessions that run in herdr over SSH, and acts only through the calls the lanes already use, so every action stays attributed. Anything else can push items to `POST /api/intake`. Setup and settings: `docs/BACKENDS.md`.
- **Walls**: lanes listed in `walls.json` never appear in the shared All view, counts or search; they are separate, locked tabs.
- Lanes push items to `POST /api/intake`: see `docs/LANE-INTAKE.md` (items, drafts, proposals, `checklist`, `kb`).
- After a crash or a lost state file: `docs/RECOVERY.md`.

## Work agents
For any stream of work with people asking and working hours (a customer, a project, an internal team, a service desk), desk can run a small **work agent** next to a lane (`docs/AGENT.md`). Every 30 minutes on working days, plain code asks each source (chat, tickets, merge requests, monitoring) what changed and compares it with a ledger of seen items, so a quiet check costs nothing. A new request becomes a card, a change becomes a follow-up on the same card. An optional AI step (one fresh, read-only session per card, on that stream's own account) writes notes and a draft into the card; **nothing is ever sent without your Yes**. The hard rules are code, not prompts (a PreToolUse hook and a shell whitelist). A pill in the tab of that customer or project shows whether the agent is working, idle, off hours, paused or has a problem, with a panel for today's checks, source health and an activity log.

Safety nets: a burst of new items is held behind one summary card, and a person gets at most one AI run per check.

## Issue correlation
A card that is probably a duplicate of an older one shows **Possible duplicate of X** with **Merge** and **Not the same**. Exact keys (ticket id, merge request or issue link, Slack message link) mark a duplicate, a shared host name only marks a related card, and otherwise similar wording counts only when it is high or the same person or channel is close in time. Matching is local (no model, no data leaves the box) and nothing merges without your tap.

## Wrap-up (closing an item properly)
Closing is a checklist the lane answers: **Fixed, Tested and verified, Requester or customer informed, Documented,
Related issues updated**, plus **Time booked** and **Knowledge base** where the lane has them. A point can be
`n/a` with a reason. "Close it" is offered only when every point is satisfied and the server refuses a plain close
otherwise; "Close anyway" needs a written reason. Every close leaves a permanent record in the thread.

## Keyboard
`j`/`k` move, `1-9` tabs, `y`/`n` answer (only when something waits for a decision), `r` reply, `a` ask the lane, `p` process,
`t` status, `d` dig deeper, `s` snooze, `e` solved, `c` wrap-up, `o` open, `m` modify draft, `x` apply recommendation,
`N` new thread, `/` command box, `?` shows all. Every button shows its key on desktop.

## Changelog
`CHANGELOG.md` (the version is in `VERSION` and shown in the page; open tabs update themselves).

## Themes
Theme and mode (auto, light, dark) are separate settings. Built-in themes: Catppuccin, Tokyo Night, Gruvbox, Nord, Rosé Pine, Everforest, each with a light and a dark side. An optional theme follows the [Omarchy](https://github.com/basecamp/omarchy) desktop theme (`tools/omarchy/install.sh`), and `tools/import-omarchy.mjs` turns any Omarchy `colors.toml` into a theme.

## Licence
Apache-2.0, see `LICENSE`. Contributions: `CONTRIBUTING.md`. Security reports: `SECURITY.md`.
