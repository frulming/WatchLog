#!/bin/bash
# Removes the WatchLog ↔ Jellyfin sync from this Mac (leaves your repo and dashboard alone).
LABEL="com.watchlog.jellyfin"; DIR="$HOME/Library/Application Support/WatchLog"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
if [ -f "$DIR/jellyfin.conf" ]; then . "$DIR/jellyfin.conf"
  security delete-generic-password -s watchlog-jellyfin -a "$JF_USER" >/dev/null 2>&1
  security delete-generic-password -s watchlog-github -a "$REPO" >/dev/null 2>&1
fi
rm -rf "$DIR"
echo "Removed. (Delete data/jellyfin.json from the repo too if you want the Jellyfin badges gone.)"
