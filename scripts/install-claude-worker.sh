#!/bin/zsh
# Installs the Duck Notes → Claude Code helper as a login item (launchd), so tasks you assign to Claude
# in the app start a Claude Code run within seconds. Uses your Claude plan via the `claude` CLI.
#   zsh scripts/install-claude-worker.sh             install or update, and start it
#   zsh scripts/install-claude-worker.sh --uninstall stop it and remove it
# Needs: Node, Claude Code (`claude`, signed in), and the notes connector added to Claude Code
# (`claude mcp get notes` shows it). The connector link is read from Claude Code's config at run time.
set -euo pipefail
LABEL=app.duck-notes.claude-worker
PLIST=~/Library/LaunchAgents/$LABEL.plist
LOG=~/Library/Logs/duck-notes-claude-worker.log
SCRIPT="${0:A:h}/claude-worker.js"

launchctl bootout gui/$UID/$LABEL 2>/dev/null || true
if [[ "${1:-}" == --uninstall ]]; then
  rm -f $PLIST
  echo "Removed the Duck Notes Claude helper."
  exit 0
fi

NODE=$(command -v node || true)
CLAUDE=$(command -v claude || true)
[[ -n $NODE ]] || { echo "Node isn't on your PATH." >&2; exit 1; }
[[ -n $CLAUDE ]] || { echo "Claude Code (claude) isn't on your PATH." >&2; exit 1; }
claude mcp get notes >/dev/null 2>&1 || { echo "Add the notes connector to Claude Code first (claude mcp add)." >&2; exit 1; }

mkdir -p ~/Library/LaunchAgents ~/Library/Logs
cat > $PLIST <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$SCRIPT</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${CLAUDE:h}:${NODE:h}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>CLAUDE_BIN</key><string>$CLAUDE</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
launchctl bootstrap gui/$UID $PLIST
echo "Duck Notes Claude helper is running. It starts at login. Log: $LOG"
