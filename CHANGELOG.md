# Changelog

All notable changes to desk are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/). The single source of truth is the `VERSION` file; releases are tagged `vMAJOR.MINOR.PATCH`.

## [Unreleased]

## [0.25.0] - 2026-12-23
- Collapsed text (recommendation, card text) is cut after whole lines with an ellipsis instead of in the middle of a line.
- Pictures in the thread are sharp: the PNG copy is as wide as the picture is drawn times the screen pixel ratio (900 to 1600 px) instead of a fixed 900 px that was scaled up.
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
