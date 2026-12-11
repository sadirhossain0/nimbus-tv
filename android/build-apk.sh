#!/usr/bin/env bash
# Builds android/nimbus-tv.apk: Nimbus TV for Android phones, tablets and Android TV.
#
# The native shell (WebView, Downloads, Share, fingerprint, updates) comes from Nimbus
# (nimbus/android/src, the git submodule); this app adds its own manifest, icons/TV banner and the
# native video player (src/, Media3 ExoPlayer with libVLC as the fallback engine, libraries pinned in libs.txt).
#
# Needs: Node 18+, a JDK (17 or newer), and the Android SDK with
#   platforms;android-34 and build-tools;35.0.0   (sdkmanager can install both)
# NIMBUS_DEBUGGABLE=1 makes a test build CI can inspect in an emulator (never for releases).
# Signing: the same key as Nimbus (nimbus-release.jks + keystore.properties here, or the
# ANDROID_KEYSTORE_BASE64 / ANDROID_KEYSTORE_PASSWORD secrets on GitHub).
set -euo pipefail
cd "$(dirname "$0")"

# Version comes from package.json: 1.2.3 -> versionCode 10203 (must grow with every update).
VERSION_NAME="$(node -p "require('../package.json').version")"
VERSION_CODE="$(node -p "const [a,b,c]=require('../package.json').version.split('.').map(Number); a*10000+b*100+c")"

for d in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" /opt/android-sdk "$HOME/Android/Sdk"; do
  if [ -n "$d" ] && [ -d "$d/build-tools/35.0.0" ]; then SDK="$d"; break; fi
done
: "${SDK:?Android SDK not found. Set ANDROID_HOME.}"
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-34/android.jar"
SHELL_SRC=../nimbus/android/src
[ -d "$SHELL_SRC" ] || { echo "nimbus/ submodule missing: run  git submodule update --init" >&2; exit 1; }
B=build

echo "1/6 Building the web app"
(cd .. && npm run build)

echo "2/6 Packaging resources, libraries and the app files"
./fetch-libs.sh
rm -rf "$B"
mkdir -p "$B/classes" "$B/dex" "$B/assets" "$B/gen" "$B/libs"
cp -r ../dist "$B/assets/www"
cat > "$B/assets/ENGINE-NOTICE.txt" <<'NOTICE'
Nimbus TV's video engine on Android is libVLC 3.7.8 by VideoLAN (https://www.videolan.org/vlc/libvlc.html),
used unmodified as a shared library. libVLC is licensed under the GNU LGPL 2.1 or later; some of its
modules are under the GNU GPL 2 or later. Source: https://code.videolan.org/videolan/vlc-android
The sound decoder for AC-3/DTS/TrueHD is FFmpeg (LGPL/GPL) via Jellyfin's media3-ffmpeg-decoder:
https://github.com/jellyfin/jellyfin-androidx-media
NOTICE
"$BT/aapt2" compile --dir res -o "$B/res.zip"
LIB_RES=()
EXTRA_PKGS=""
LIB_JARS=()
for f in libs/*; do
  name="$(basename "$f")"; name="${name%.*}"
  case "$f" in
    *.jar) LIB_JARS+=("$f") ;;
    *.aar)
      d="$B/libs/$name"; mkdir -p "$d"; unzip -q -o "$f" -d "$d"
      [ -f "$d/classes.jar" ] && LIB_JARS+=("$d/classes.jar")
      # Native code (the FFmpeg sound decoder): into the APK's lib/<abi>/, for every kind of device.
      if [ -d "$d/jni" ]; then mkdir -p "$B/native/lib" && cp -r "$d/jni/." "$B/native/lib/"; fi
      if [ -d "$d/res" ] && [ -n "$(ls -A "$d/res")" ]; then
        "$BT/aapt2" compile --dir "$d/res" -o "$B/libs/$name-res.zip"
        LIB_RES+=("$B/libs/$name-res.zip")
        pkg="$(sed -n 's/.*package="\([^"]*\)".*/\1/p' "$d/AndroidManifest.xml" | head -1)"
        EXTRA_PKGS="${EXTRA_PKGS:+$EXTRA_PKGS:}$pkg"
      fi ;;
  esac
done
"$BT/aapt2" link -o "$B/unsigned.apk" -I "$JAR" --manifest AndroidManifest.xml -A "$B/assets" "$B/res.zip" "${LIB_RES[@]}" \
  --auto-add-overlay --extra-packages "$EXTRA_PKGS" --java "$B/gen" ${NIMBUS_DEBUGGABLE:+--debug-mode} \
  --min-sdk-version 24 --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME"

echo "3/6 Compiling Java"
CP="$BT/core-lambda-stubs.jar"
for j in "${LIB_JARS[@]}"; do CP="$CP:$j"; done
javac -nowarn -Xlint:none -source 8 -target 8 -bootclasspath "$JAR" -classpath "$CP" \
  -d "$B/classes" $(find "$SHELL_SRC" src "$B/gen" -name '*.java')

echo "4/6 Converting to Android bytecode"
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$B/dex" $(find "$B/classes" -name '*.class') "${LIB_JARS[@]}"
(cd "$B/dex" && zip -q ../unsigned.apk classes*.dex)
# Compressed: the manifest lets Android unpack them at install, and the video engine (libVLC) would
# make the APK about twice as big stored as it is.
if [ -d "$B/native/lib" ]; then (cd "$B/native" && zip -q -9 -r ../unsigned.apk lib); fi

echo "5/6 Aligning"
"$BT/zipalign" -p -f 4 "$B/unsigned.apk" "$B/aligned.apk"

echo "6/6 Signing"
if [ -n "${ANDROID_KEYSTORE_BASE64:-}" ]; then
  echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > nimbus-release.jks
  printf 'storePassword=%s\nkeyAlias=nimbus\n' "$ANDROID_KEYSTORE_PASSWORD" > keystore.properties
fi
if [ ! -f nimbus-release.jks ]; then
  echo "No signing key. Copy nimbus-release.jks and keystore.properties from Nimbus's android/ folder" >&2
  echo "(the same key lets both apps update; never commit them)." >&2
  exit 1
fi
PASS="$(sed -n 's/^storePassword=//p' keystore.properties)"
"$BT/apksigner" sign --ks nimbus-release.jks --ks-key-alias nimbus --ks-pass "pass:$PASS" --key-pass "pass:$PASS" \
  --out nimbus-tv.apk "$B/aligned.apk"
"$BT/apksigner" verify nimbus-tv.apk
echo "Done: android/nimbus-tv.apk v$VERSION_NAME (code $VERSION_CODE, $(du -h nimbus-tv.apk | cut -f1))"
