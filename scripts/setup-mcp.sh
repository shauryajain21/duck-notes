#!/bin/zsh
# Creates (or replaces) the secret that lets Claude reach your notes over MCP.
# The connector URL is never printed: it goes to your clipboard, and with --claude-code
# it is also added to Claude Code. Running this again cuts off the old URL.
#
#   zsh scripts/setup-mcp.sh                # new URL, copied to the clipboard
#   zsh scripts/setup-mcp.sh --claude-code  # same, and add it to Claude Code as "notes"
cd "${0:a:h}/.." || exit 1
# Your server's address: NOTES_URL if set, else the public domain Railway gave the notes-app service.
APP_URL="${NOTES_URL:-}"
if [[ -z "$APP_URL" ]]; then
  DOMAIN=$(railway variables --service notes-app --kv 2>/dev/null | sed -n 's/^RAILWAY_PUBLIC_DOMAIN=//p')
  [[ -n "$DOMAIN" ]] && APP_URL="https://$DOMAIN"
fi
if [[ -z "$APP_URL" ]]; then
  echo "Couldn't find your server's address. Run it as:  NOTES_URL=https://your-notes.up.railway.app zsh scripts/setup-mcp.sh"
  exit 1
fi
APP_URL="${APP_URL%/}"
TOKEN=$(openssl rand -hex 24)
if ! railway variables --service notes-app --set "MCP_TOKEN=$TOKEN" >/dev/null; then
  echo "Railway didn't accept that. Check you're logged in with: railway whoami"
  exit 1
fi
URL="$APP_URL/mcp/$TOKEN"
printf %s "$URL" | pbcopy
echo "New connector URL created and copied to your clipboard (not shown here, so it stays private)."
echo "Any older URL has stopped working. Railway is restarting the app, which takes about a minute."

if [[ "$1" == "--claude-code" ]]; then
  if ! command -v claude >/dev/null; then
    echo "Claude Code's 'claude' command isn't installed in this shell, so it wasn't added there."
  else
    claude mcp remove notes --scope user >/dev/null 2>&1
    if claude mcp add --transport http --scope user notes "$URL" >/dev/null 2>&1; then
      echo "Added to Claude Code as \"notes\". Start a new Claude Code session to use it."
    else
      echo "Couldn't add it to Claude Code automatically."
    fi
  fi
else
  echo
  echo "Next: paste it in Claude under Settings > Connectors > Add custom connector (name it Notes),"
  echo "or run:  zsh scripts/setup-mcp.sh --claude-code   to add it to Claude Code instead."
fi
unset TOKEN URL
