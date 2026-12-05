#!/bin/zsh
# Builds the Firefox version of the extension from extension/ (no Node needed).
#
#   ./firefox/build.sh
#
# Output:
#   dist/firefox/                     unpacked, for about:debugging -> Load Temporary Add-on
#   dist/zeroconf-firefox-<ver>.zip   upload to addons.mozilla.org to get it signed
#
# Firefox differences, applied to a copy of manifest.json:
#   - no "key" (Chrome-only; Firefox identifies the add-on by gecko.id instead)
#   - background "service_worker" becomes "scripts" (Firefox has no MV3
#     service workers; it runs the same file as an event page)
#   - browser_specific_settings.gecko: the fixed add-on ID the native host
#     manifest allows (see install.sh / install.ps1), plus the data-collection
#     declaration addons.mozilla.org requires.
set -e
ROOT="${0:A:h:h}"
OUT="$ROOT/dist/firefox"

rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$ROOT/extension/" "$OUT/"
find "$OUT" -name .DS_Store -delete

VERSION=$(python3 - "$OUT/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]
m = json.load(open(p))
m.pop("key", None)
bg = m.get("background", {})
if "service_worker" in bg:
    m["background"] = {"scripts": [bg["service_worker"]]}
m["browser_specific_settings"] = {
    "gecko": {
        "id": "zeroconf@cklit.dk",
        "strict_min_version": "140.0",
        "data_collection_permissions": {"required": ["none"]},
    }
}
json.dump(m, open(p, "w"), indent=2, ensure_ascii=False)
open(p, "a").write("\n")
print(m["version"])
PY
)

ZIP="$ROOT/dist/zeroconf-firefox-$VERSION.zip"
rm -f "$ZIP"
(cd "$OUT" && zip -qr -X "$ZIP" .)
echo "Built $OUT"
echo "      $ZIP"
