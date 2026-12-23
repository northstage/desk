# Contributing to desk

Thanks for helping. desk is a keyboard-first, phone-friendly inbox for the assistants and scripts that work for you: they push cards,
you answer with one key, and nothing goes out before you confirm. Read `README.md` and `docs/LANE-INTAKE.md` first.

## Rules that do not change

- **Nothing goes out without a confirmation.** Sending, posting and closing happen only after the person presses Yes or Enter.
- **No personal data in the repository:** no real names, companies, mail addresses, hostnames or IP addresses, no tokens, no screenshots of
  real cards. Use made-up names (Acme, Example Corp). `test/public-repo.test.mjs` checks part of this.
- **No secrets in code, logs or issues.** Configuration comes from environment variables and files outside the repository.

## Working with an AI coding assistant

`CLAUDE.md` is written for assistants such as Claude Code: setup, tests, conventions and the rules above. Point your assistant at it. You
stay responsible for what you submit: read the diff, run the tests, and do not paste real card content or keys into a prompt. A maintainer
may keep private notes in `CLAUDE.internal.md`; it is git-ignored and never part of the repository, so do not reference it.

## Setup and tests

Node 22 or newer, no build step. `node server/main.mjs` starts desk (see `README.md` for the environment). Tests: `node --test "test/*.test.mjs"`.
Themes are generated: after changing a palette run `node tools/gen-themes.mjs`.

## Pull requests

1. Branch from `main`; one change per pull request, with a test where behaviour changes.
2. Describe what changed and why; add a line to `CHANGELOG.md` under Unreleased.
3. Keep screenshots to demo data only.
