#!/bin/zsh
# Sets (or replaces) the Anthropic API key the notes app uses for "Fix writing".
# The key is typed hidden and goes straight to Railway; it is never written to disk.
cd "${0:a:h}/.." || exit 1
printf 'Paste your Anthropic API key, then press Enter: '
read -rs KEY
echo
if [[ -z "$KEY" ]]; then
  echo "Nothing pasted, so nothing was changed."
  exit 1
fi
if railway variables --service notes-app --set "ANTHROPIC_API_KEY=$KEY" >/dev/null; then
  echo "Key set. Railway is restarting the app, which takes about a minute."
else
  echo "Railway didn't accept that. Check you're logged in with: railway whoami"
fi
unset KEY
