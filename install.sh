#!/bin/zsh
# Registers the native messaging host with Chromium-based browsers (Edge, Chrome, Vivaldi) and Firefox (macOS, per-user).
set -e
DIR="${0:A:h}"
HOST_NAME="dk.cklit.zeroconf"
EXT_ID="nkneakelhbclnhofolmpciandgmadeki"   # fixed by the "key" in extension/manifest.json
FIREFOX_ID="zeroconf@cklit.dk"              # gecko.id set by firefox/build.sh
HOST_PATH="$DIR/host/zeroconf_host.py"
chmod +x "$HOST_PATH"

# write_manifest <app support folder> <name> <"allowed_..." JSON line>
write_manifest() {
  local BASE="$HOME/Library/Application Support/$1"
  [[ -d "$BASE" ]] || return 0
  mkdir -p "$BASE/NativeMessagingHosts"
  cat > "$BASE/NativeMessagingHosts/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Be0conf helper",
  "path": "$HOST_PATH",
  "type": "stdio",
  $3
}
EOF
  echo "Installed for $2"
}

write_manifest "Microsoft Edge" "Edge"    "\"allowed_origins\": [\"chrome-extension://$EXT_ID/\"]"
write_manifest "Vivaldi"        "Vivaldi" "\"allowed_origins\": [\"chrome-extension://$EXT_ID/\"]"
write_manifest "Google/Chrome"  "Chrome"  "\"allowed_origins\": [\"chrome-extension://$EXT_ID/\"]"
write_manifest "Mozilla"        "Firefox" "\"allowed_extensions\": [\"$FIREFOX_ID\"]"
