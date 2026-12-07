#!/bin/zsh
# Sets (or replaces) an AI key the notes app uses:
#   zsh scripts/set-ai-key.sh          Anthropic key, for "Fix writing" and AI-picked icons
#   zsh scripts/set-ai-key.sh openai   OpenAI key, for AI-drawn page icons
# The key is typed hidden and goes straight to Railway; it is never written to disk.
cd "${0:a:h}/.." || exit 1
if [[ "${1:-}" == openai ]]; then VAR=OPENAI_API_KEY; WHO=OpenAI; else VAR=ANTHROPIC_API_KEY; WHO=Anthropic; fi
printf "Paste your $WHO API key, then press Enter: "
read -rs KEY
echo
if [[ -z "$KEY" ]]; then
  echo "Nothing pasted, so nothing was changed."
  exit 1
fi
if railway variables --service notes-app --set "$VAR=$KEY" >/dev/null; then
  echo "Key set. Railway is restarting the app, which takes about a minute."
else
  echo "Railway didn't accept that. Check you're logged in with: railway whoami"
fi
unset KEY
