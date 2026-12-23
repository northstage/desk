# desk

A keyboard-first, phone-friendly inbox for the assistants and scripts that work for you. Tabs per customer or project, an All tab with the newest first,
a status on every item (needs you, you replied, dig deeper, waiting on others, solved), live over SSE. Nothing goes out before the person confirms.

Read `README.md`, `docs/LANE-INTAKE.md` and `CONTRIBUTING.md` first.

## Rules
- No dependencies, no build step: plain Node 22+ on the server, plain ES modules in the browser.
- No personal data, secrets, real names, hosts or IP addresses in the repository. Use made-up names (Acme, Globex). `node tools/public-scan.mjs` checks this and a test enforces it.
- Settings that differ per installation are configuration (`DESK_OWNER`, `DESK_CONFIG_DIR`, `config/*.example.json`), never code.
- Colours live in the three palette lines at the top of `public/style.css`; themes are generated (`node tools/gen-themes.mjs`) and a test checks they are current.
- Run the tests in a container (`docker build --target test .`), not on your machine.
- Every behaviour change gets a test and a line in `CHANGELOG.md` under Unreleased.
- Outward actions (sending, posting, closing) happen only after an explicit confirmation by the person.
