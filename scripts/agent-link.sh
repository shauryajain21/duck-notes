#!/bin/zsh
# Copies an agent's own connector link to your clipboard (never printed, so the secret stays private).
# The link always identifies that agent, so its tasks, updates and dashboard are its own.
#
#   zsh scripts/agent-link.sh grok         # also: instinct, quack, claude, chatgpt, gemini
# Uses the existing secret (run scripts/setup-mcp.sh first if you have none). Works on Railway;
# elsewhere set NOTES_URL and MCP_TOKEN in your shell.
AGENT="${1:l}"
case "$AGENT" in claude|quack|instinct|grok|chatgpt|gemini) ;; *) echo "Usage: zsh scripts/agent-link.sh grok|instinct|quack|claude|chatgpt|gemini"; exit 1 ;; esac
cd "${0:a:h}/.." || exit 1
VARS=$(railway variables --service notes-app --kv 2>/dev/null)
TOKEN="${MCP_TOKEN:-$(print -r -- "$VARS" | sed -n 's/^MCP_TOKEN=//p')}"
APP_URL="${NOTES_URL:-}"
[[ -z "$APP_URL" ]] && DOMAIN=$(print -r -- "$VARS" | sed -n 's/^RAILWAY_PUBLIC_DOMAIN=//p') && [[ -n "$DOMAIN" ]] && APP_URL="https://$DOMAIN"
unset VARS
if [[ -z "$TOKEN" || -z "$APP_URL" ]]; then
  echo "Couldn't find your connector secret or server address. Run scripts/setup-mcp.sh first, or set NOTES_URL and MCP_TOKEN."
  exit 1
fi
printf %s "${APP_URL%/}/mcp/$TOKEN/$AGENT" | pbcopy
unset TOKEN
echo "Copied ${(C)AGENT}'s connector link to your clipboard (not shown here, so it stays private)."
echo "Paste it into ${(C)AGENT}'s MCP / connector settings. It works until you run scripts/setup-mcp.sh again."
