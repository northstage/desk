# Backends: where the lanes live

desk shows and steers *lanes*: AI assistant sessions or scripts that work for you. It does not run them. It reads them from a backend and acts only through the calls that backend already offers, so every action stays attributed.

Two backends are built in, and you can use either, both, or neither (lanes can also push items to `POST /api/intake`, see `LANE-INTAKE.md`).

## amux

[amux](https://github.com/mixpeek/amux) keeps a board, messages and the list of running sessions. desk reads them and sends answers with the same calls the lanes use.

| Setting | Meaning |
|---|---|
| `AMUX_URL` | address of the amux server (default `https://localhost:8824`) |
| `AMUX_TOKEN` | its token, if it needs one |
| `DESK_AMUX=off` | run without amux (the demo does) |

## herdr

Sessions that run in herdr on another machine are read and answered over SSH. desk opens one short SSH connection per poll or answer and speaks herdr's JSON-RPC on it, so a dropped link never leaves a stale client.

| Setting | Meaning |
|---|---|
| `DESK_HERDR_HOST` | the machine that runs herdr |
| `DESK_HERDR_KEY` | path of the private SSH key desk uses |
| `DESK_HERDR_USER` | SSH user (default `desk`) |
| `DESK_HERDR_PREFIX` | sessions are named `<prefix>-<project>-...` (default `hc`) |
| `DESK_HERDR_LANE` | the lane name those sessions show up under (default `acme`) |
| `DESK_HERDR_PROJECTS` | comma list of the projects desk may use, `<prefix>-<name>` |
| `DESK_HERDR_POLL_S` | poll interval in seconds (default 20) |

desk calls `terminal.list`, `terminal.read`, `terminal.send`, `terminal.keys` and `terminal.interrupt`. Restrict the key to exactly those, for example with a forced command on the herdr host that refuses everything else (no file access, no command execution).

Two optional calls, `desk.newSession` and `desk.removeLane`, start a session in a project folder and remove a lane. A stock herdr does not have them; they work only if your forced command implements them. Without them desk still lists, reads and answers sessions, and the buttons that start or remove a session are simply not available.

`node tools/hc-relay.mjs --host <ip> --key <key file> --once` prints what desk would see, without changing anything.

## Several at once

Lanes from every backend land in the same tabs and the same All view. Which tab a lane belongs to is set in `tabs.json` (see `config/tabs.example.json`).
