#!/bin/sh
# Make desk follow the Omarchy desktop theme. Run on the Omarchy machine.
#   DESK_URL=https://desk.example.org tools/omarchy/install.sh
# Writes ~/.config/omarchy/hooks/theme-set.d/desk, which Omarchy runs after every theme change. It posts the active
# colors.toml to desk. The token is read at run time from ~/.config/desk/theme-token (mode 600); it is never written into the hook.
# When desk runs on the same machine it needs none of this: it watches the file by itself.
set -eu
: "${DESK_URL:?set DESK_URL to the address of your desk}"
HOOK_DIR="${HOME}/.config/omarchy/hooks/theme-set.d"
mkdir -p "$HOOK_DIR"
cat > "$HOOK_DIR/desk" <<HOOK
#!/bin/sh
# installed by desk tools/omarchy/install.sh
FILE="\${HOME}/.local/state/omarchy/current/theme/colors.toml"
NAME="\$(cat "\${HOME}/.local/state/omarchy/current/theme.name" 2>/dev/null || true)"
TOKEN="\$(cat "\${HOME}/.config/desk/theme-token" 2>/dev/null || true)"
[ -f "\$FILE" ] && [ -n "\$TOKEN" ] || exit 0
curl -fsS -m 5 -X POST "${DESK_URL%/}/api/theme/omarchy?name=\$(printf %s "\$NAME" | od -An -tx1 | tr -d ' \\n' | sed 's/../%&/g')" \\
  -H "Authorization: Bearer \$TOKEN" --data-binary @"\$FILE" >/dev/null || true
HOOK
chmod 755 "$HOOK_DIR/desk"
echo "installed $HOOK_DIR/desk"
echo "put the desk token in ~/.config/desk/theme-token (chmod 600), then run: omarchy-hook theme-set"
