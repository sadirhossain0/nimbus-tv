#!/usr/bin/env bash
# Package Nimbus TV for LG webOS TVs → webos/out/Nimbus-TV-<version>.ipk
# The package only opens the Nimbus TV website (see app/index.html), so updates need no new package.
# An .ipk is an opkg archive (debian-binary, control.tar.gz, data.tar.gz), made here with ar and tar.
set -euo pipefail
cd "$(dirname "$0")"
ID="io.github.sadirhossain0.nimbustv"
VERSION="$(node -p "require('../package.json').version")"
WORK="$(mktemp -d)"
trap 'rm -r "$WORK"' EXIT
APPDIR="$WORK/data/usr/palm/applications/$ID"
mkdir -p "$APPDIR" "$WORK/data/usr/palm/packages/$ID" "$WORK/control" out
cp app/* "$APPDIR/"
cat > "$APPDIR/appinfo.json" <<EOF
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
EOF
cat > "$WORK/data/usr/palm/packages/$ID/packageinfo.json" <<EOF
{ "app": "$ID", "id": "$ID", "loc_name": "Nimbus TV", "package_format_version": 2, "vendor": "Nimbus", "version": "$VERSION" }
EOF
SIZE_KB=$(du -sk "$WORK/data" | cut -f1)
cat > "$WORK/control/control" <<EOF
Package: $ID
Version: $VERSION
Section: misc
Priority: optional
Architecture: all
Installed-Size: $SIZE_KB
Maintainer: Nimbus
Description: Nimbus TV - movies and shows from your own Telegram.
webOS-Package-Format-Version: 2
webOS-Packager-Version: 3.0.0
EOF
printf '2.0\n' > "$WORK/debian-binary"
(cd "$WORK/control" && tar --owner=0 --group=0 -czf ../control.tar.gz ./control)
(cd "$WORK/data" && tar --owner=0 --group=0 -czf ../data.tar.gz ./usr)
OUT="out/Nimbus-TV-$VERSION.ipk"
rm -f "$OUT"
(cd "$WORK" && ar rc pkg.ipk debian-binary control.tar.gz data.tar.gz)
mv "$WORK/pkg.ipk" "$OUT"
echo "Done: webos/$OUT"
