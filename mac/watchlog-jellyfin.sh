#!/bin/bash
# WatchLog ↔ Jellyfin sync. Runs on your Mac (the server is only reachable on your home Wi-Fi).
# Checks which titles on your To Watch list and Suggested picks are on the Jellyfin server, plus what was added
# to the server since the last sync, and uploads that to data/jellyfin.json in your repo.
# It never uploads the server's address or its full library.
#
# launchd starts it every evening; it only does the work once a week (or whenever you run it with --now).
#   Run by hand:  bash ~/Library/Application\ Support/WatchLog/watchlog-jellyfin.sh --now
set -u
DIR="$HOME/Library/Application Support/WatchLog"
CONF="$DIR/jellyfin.conf"; STATE="$DIR/last-success"; LOG="$DIR/jellyfin.log"; JS="$DIR/jellyfin-match.js"
WEEK=$((6 * 86400))   # "weekly", with a day of slack so it doesn't drift

log() { echo "$(date '+%Y-%m-%d %H:%M')  $*" >> "$LOG"; echo "$*"; }
jx()  { osascript -l JavaScript "$JS" "$@"; }

[ -f "$CONF" ] || { echo "Not set up yet. Run install.sh first."; exit 1; }
. "$CONF"   # JF_URL, JF_USER, REPO

now=$(date +%s)
if [ "${1:-}" != "--now" ] && [ -f "$STATE" ] && [ $((now - $(cat "$STATE"))) -lt $WEEK ]; then
  exit 0   # already synced this week
fi

JF_PW=$(security find-generic-password -s watchlog-jellyfin -a "$JF_USER" -w 2>/dev/null) \
  || { log "No Jellyfin password in your Keychain. Run install.sh again."; exit 1; }
GH_TOKEN=$(security find-generic-password -s watchlog-github -a "$REPO" -w 2>/dev/null) \
  || { log "No GitHub token in your Keychain. Run install.sh again."; exit 1; }

umask 077
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
AUTH='MediaBrowser Client="WatchLog", Device="Mac", DeviceId="watchlog-sync", Version="1.0"'

# 1. Log in to Jellyfin (headers go through files so the token never shows in the process list).
export JF_USER JF_PW
jx authbody > "$TMP/login-body.json"
printf 'Content-Type: application/json\nAuthorization: %s\n' "$AUTH" > "$TMP/h-login"
code=$(curl -sS -m 20 -o "$TMP/login.json" -w '%{http_code}' -X POST -H @"$TMP/h-login" \
        --data @"$TMP/login-body.json" "$JF_URL/Users/AuthenticateByName" 2>"$TMP/err") || code=000
unset JF_PW
if [ "$code" = 000 ]; then
  log "Couldn't reach Jellyfin ($(head -c 200 "$TMP/err")). Probably not on your home Wi-Fi; will try again tomorrow."
  exit 0
fi
[ "$code" = 200 ] || { log "Jellyfin login failed (HTTP $code). Check your username/password, then run install.sh again."; exit 1; }
TOKEN=$(jx get "$TMP/login.json" AccessToken); JF_UID=$(jx get "$TMP/login.json" User.Id)
[ -n "$TOKEN" ] && [ -n "$JF_UID" ] || { log "Jellyfin login didn't return a token."; exit 1; }
printf 'Authorization: %s, Token="%s"\n' "$AUTH" "$TOKEN" > "$TMP/h-jf"

# 2. Read the library (movies and shows only, just the fields needed to match).
Q="Recursive=true&IncludeItemTypes=Movie,Series&Fields=ProviderIds,ProductionYear,DateCreated&EnableImages=false&EnableUserData=false"
code=$(curl -sS -m 180 -o "$TMP/items.json" -w '%{http_code}' -H @"$TMP/h-jf" "$JF_URL/Items?userId=$JF_UID&$Q") || code=000
if [ "$code" != 200 ]; then   # older servers
  code=$(curl -sS -m 180 -o "$TMP/items.json" -w '%{http_code}' -H @"$TMP/h-jf" "$JF_URL/Users/$JF_UID/Items?$Q") || code=000
fi
curl -sS -m 10 -o /dev/null -X POST -H @"$TMP/h-jf" "$JF_URL/Sessions/Logout" 2>/dev/null || true
[ "$code" = 200 ] || { log "Couldn't read the Jellyfin library (HTTP $code)."; exit 1; }

# 3. Your lists, straight from the repo.
RAW="${WATCHLOG_RAW:-https://raw.githubusercontent.com}/$REPO/main/data"
curl -sSf -m 30 -o "$TMP/towatch.csv" "$RAW/towatch.csv" || { log "Couldn't download your To Watch list."; exit 1; }
curl -sSf -m 30 -o "$TMP/suggestions.csv" "$RAW/suggestions.csv" || : > "$TMP/suggestions.csv"

# 4. Match your titles, and list what was added to the server in the last 7 days
#    (or since the last sync, if that was longer ago because the Mac missed a week).
since_epoch=$((now - 7 * 86400))
if [ -f "$STATE" ] && [ "$(cat "$STATE")" -lt "$since_epoch" ]; then since_epoch=$(cat "$STATE"); fi
since=$(date -u -r "$since_epoch" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d "@$since_epoch" +%Y-%m-%dT%H:%M:%SZ)
summary=$(jx match "$TMP/items.json" "$TMP/towatch.csv" "$TMP/suggestions.csv" "$TMP/jellyfin.json" "$(date +%F)" "$since") \
  || { log "Matching failed."; exit 1; }

# 5. Upload data/jellyfin.json.
API="${WATCHLOG_API:-https://api.github.com}/repos/$REPO/contents/data/jellyfin.json"
printf 'Authorization: Bearer %s\nAccept: application/vnd.github+json\nX-GitHub-Api-Version: 2022-11-28\n' "$GH_TOKEN" > "$TMP/h-gh"
curl -sS -m 30 -o "$TMP/current.json" -H @"$TMP/h-gh" "$API" 2>/dev/null || true
sha=$(jx get "$TMP/current.json" sha)
base64 -i "$TMP/jellyfin.json" -o "$TMP/b64"
jx putbody "$TMP/b64" "Jellyfin: $summary" "$sha" > "$TMP/put.json"
code=$(curl -sS -m 60 -o "$TMP/put-result.json" -w '%{http_code}' -X PUT -H @"$TMP/h-gh" --data @"$TMP/put.json" "$API") || code=000
case "$code" in
  200|201) echo "$now" > "$STATE"; log "Synced: $summary." ;;
  401|403|404) log "GitHub refused the upload (HTTP $code). The token may have expired or lack 'Contents: Read and write'. Run install.sh again."; exit 1 ;;
  *) log "Upload to GitHub failed (HTTP $code). Will try again tomorrow."; exit 1 ;;
esac
