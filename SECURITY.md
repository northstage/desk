# Security

desk is a web app you run yourself. It reads cards that your own scripts or assistants push to it, shows them in a browser and,
when you confirm, sends a message back through the channel you configured. It does not send anything on its own.

## Reporting a vulnerability

Use the private reporting form of this repository (Security tab, "Report a vulnerability"). Please do not open a public issue
for a security problem. You will get an answer within a few days.

## What is in scope

- Anything that lets a person without the login read cards, upload files or send messages.
- Anything that leaks the intake token, the login, a stored secret or the contents of the state file.
- Cross-site scripting through card text, titles, links or images.

## What desk assumes

- It runs on a trusted network or behind your own reverse proxy with TLS. Set a login password (`DESK_PASSWORD`) and an intake token
  before you expose it.
- Secrets live in environment variables or a file outside the repository, never in a card.
