#!/usr/bin/env bash
# Downloads the libraries listed in libs.txt into libs/ and checks every SHA-256.
# Used by build-apk.sh for Nimbus TV (native player). Nothing is downloaded twice.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p libs
grep -v '^#' libs.txt | while read -r sum url; do
  [ -z "$sum" ] && continue
  f="libs/$(basename "$url")"
  if [ ! -f "$f" ] || [ "$(sha256sum "$f" | cut -d' ' -f1)" != "$sum" ]; then
    curl -fsSL --retry 3 -o "$f.part" "$url"
    mv "$f.part" "$f"
  fi
  if [ "$(sha256sum "$f" | cut -d' ' -f1)" != "$sum" ]; then
    echo "Checksum mismatch for $f" >&2
    rm -f "$f"
    exit 1
  fi
done
# Anything no longer listed (an older version) goes, so two versions never end up in the app.
for f in libs/*; do
  grep -q "/$(basename "$f")\$" libs.txt || { echo "Removing $f (not in libs.txt)"; rm -f "$f"; }
done
echo "Libraries ready ($(ls libs | wc -l) files)"
