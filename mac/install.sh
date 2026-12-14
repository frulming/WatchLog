#!/bin/bash
# Sets up the WatchLog ↔ Jellyfin sync on this Mac (nightly: what you watched; weekly: your lists vs. the library). Safe to run again (to change the password, token, etc.).
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
DIR="$HOME/Library/Application Support/WatchLog"
PLIST="$HOME/Library/LaunchAgents/com.watchlog.jellyfin.plist"
LABEL="com.watchlog.jellyfin"

echo
echo "WatchLog ↔ Jellyfin setup"
echo "-------------------------"
echo "Your Jellyfin password and GitHub token are stored in your Mac's Keychain, never in GitHub."
echo

mkdir -p "$DIR" "$HOME/Library/LaunchAgents"; chmod 700 "$DIR"
cp "$SRC/watchlog-jellyfin.sh" "$SRC/jellyfin-match.js" "$DIR/"
xattr -c "$DIR/watchlog-jellyfin.sh" "$DIR/jellyfin-match.js" 2>/dev/null || true
chmod 700 "$DIR/watchlog-jellyfin.sh"

old_url=""; old_user=""; old_repo=""
[ -f "$DIR/jellyfin.conf" ] && . "$DIR/jellyfin.conf" && old_url="$JF_URL" && old_user="$JF_USER" && old_repo="$REPO"

read -r -p "Jellyfin address, as you type it in your browser${old_url:+ [$old_url]}: " url
url="${url:-$old_url}"; url="${url%/}"; url="${url%/web*}"
case "$url" in http://*|https://*) ;; "") echo "An address is needed."; exit 1 ;; *) url="https://$url" ;; esac
read -r -p "Jellyfin username${old_user:+ [$old_user]}: " user; user="${user:-$old_user}"
[ -n "$user" ] || { echo "A username is needed."; exit 1; }
read -r -p "Your WatchLog repo on GitHub, as owner/name (e.g. yourname/WatchLog)${old_repo:+ [$old_repo]}: " repo; repo="${repo:-$old_repo}"
[ -n "$repo" ] || { echo "The repo is needed."; exit 1; }

printf 'JF_URL=%q\nJF_USER=%q\nREPO=%q\n' "$url" "$user" "$repo" > "$DIR/jellyfin.conf"
chmod 600 "$DIR/jellyfin.conf"

ask_secret() {   # service account label prompt
  if security find-generic-password -s "$1" -a "$2" >/dev/null 2>&1; then
    read -r -p "$4 is already saved. Replace it? [y/N] " yn
    case "$yn" in [yY]*) ;; *) return 0 ;; esac
  fi
  echo "$4 (typing is hidden; you'll be asked twice):"
  security add-generic-password -U -s "$1" -a "$2" -l "$3" -w
}
echo
ask_secret watchlog-jellyfin "$user" "WatchLog - Jellyfin" "Your Jellyfin password"
echo
echo "Next, the GitHub token for uploading: a fine-grained token for $repo only, with Contents: Read and write."
ask_secret watchlog-github "$repo" "WatchLog - GitHub upload token" "Your GitHub upload token"

cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/watchlog-jellyfin.sh</string></array>
  <!-- Tries every evening at 7:30; the script only syncs once a week. If the Mac is asleep, it runs when it wakes. -->
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>$DIR/launchd.log</string>
  <key>StandardErrorPath</key><string>$DIR/launchd.log</string>
</dict>
</plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo
echo "Running the first sync now (you need to be on your home Wi-Fi)..."
if bash "$DIR/watchlog-jellyfin.sh" --now; then
  echo
  echo "All set. Every evening it sends what you finished watching on Jellyfin (for 'Watched on Jellyfin'),"
  echo "and once a week it matches your lists against the library. To sync right away any time, run:"
  echo "  bash ~/Library/Application\\ Support/WatchLog/watchlog-jellyfin.sh --now"
else
  echo
  echo "Setup is saved, but the first sync didn't finish (see the message above)."
  echo "Fix that and run the command above, or just run install.sh again."
fi
