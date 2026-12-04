#!/bin/zsh
# Registers the native messaging host with Vivaldi and Chrome (macOS, per-user).
set -e
DIR="${0:A:h}"
HOST_NAME="dk.cklit.zeroconf"
EXT_ID="nkneakelhbclnhofolmpciandgmadeki"   # fixed by the "key" in extension/manifest.json
HOST_PATH="$DIR/host/zeroconf_host.py"
chmod +x "$HOST_PATH"

for APP in "Vivaldi" "Google/Chrome"; do
  BASE="$HOME/Library/Application Support/$APP"
  [[ -d "$BASE" ]] || continue
  mkdir -p "$BASE/NativeMessagingHosts"
  cat > "$BASE/NativeMessagingHosts/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Zero-conf _http._tcp browser",
  "path": "$HOST_PATH",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF
  echo "Installed for $APP"
done
