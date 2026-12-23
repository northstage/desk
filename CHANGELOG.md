# Changelog

All notable changes to desk are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/). The single source of truth is the `VERSION` file; releases are tagged `vMAJOR.MINOR.PATCH`.

## [Unreleased]

## [0.24.1] - 2026-12-22
First public release. desk is a keyboard-first, phone-friendly inbox for assistants and scripts:
- Tabs per customer or project, an All tab, Focus view, statuses, live updates, installable page with notifications.
- Lanes push items over `POST /api/intake`: drafts, proposals, questions, wrap-up checklists, time tracking. See `docs/LANE-INTAKE.md`.
- Walls: lanes listed in `walls.json` never show in All, counts or search.
- Themes (Catppuccin, Tokyo Night, Gruvbox, Nord, Rosé Pine, Everforest, each light and dark) and an Omarchy theme that follows the desktop.
- The state file survives a crash: fsync, hourly backups, recovery steps in `docs/RECOVERY.md`.
- Phone layout with new thread and settings reachable from the card view.
- Settings per installation: `DESK_OWNER`, `DESK_CONFIG_DIR`, example files in `config/`.
