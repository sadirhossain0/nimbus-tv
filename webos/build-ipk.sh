#!/usr/bin/env bash
# Package Nimbus TV for LG webOS TVs → webos/out/Nimbus-TV-<version>.ipk
# The whole app is inside: the built app (dist/, from `npm run build`) goes into a small service that
# serves it on http://127.0.0.1:47917 (see service/), and app/index.html starts that service and opens it.
# Packed with LG's own tool (ares-package), so the layout is the one LG's TVs and store expect;
# --no-minify keeps the built app byte for byte (it is minified already).
set -euo pipefail
cd "$(dirname "$0")"
ID="io.github.sadirhossain0.nimbustv"
SVC="$ID.server"
VERSION="$(node -p "require('../package.json').version")"
[ -f ../dist/index.html ] || { echo "Build the app first: npm run build" >&2; exit 1; }
WORK="$(mktemp -d)"
trap 'rm -r "$WORK"' EXIT
mkdir -p "$WORK/app" "$WORK/service" out

cp -r app/. "$WORK/app/"
cat > "$WORK/app/appinfo.json" <<JSON
{
  "id": "$ID",
  "version": "$VERSION",
  "vendor": "Nimbus",
  "type": "web",
  "main": "index.html",
  "title": "Nimbus TV",
  "icon": "icon.png",
  "largeIcon": "largeIcon.png",
  "splashBackground": "splash.png",
  "bgColor": "#0b0a10",
  "resolution": "1920x1080",
  "disableBackHistoryAPI": true,
  "requiredPermissions": []
}
JSON

cp service/package.json service/services.json service/service.js service/server.js "$WORK/service/"
cp -r ../dist "$WORK/service/www"
# Source maps only make the package bigger.
find "$WORK/service/www" -name '*.map' -delete

npx --yes -p @webos-tools/cli@3.2.6 ares-package --no-minify "$WORK/app" "$WORK/service" -o "$WORK/out" >/dev/null
OUT="out/Nimbus-TV-$VERSION.ipk"
rm -f "$OUT"
mv "$WORK/out/${ID}_${VERSION}_all.ipk" "$OUT"
echo "Done: webos/$OUT ($(du -h "$OUT" | cut -f1))"
