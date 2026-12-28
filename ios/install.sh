#!/usr/bin/env bash
set -euo pipefail

# GainPath iOS shell build & install helper (xtool 1.27.0).
# Modes:
#   build        (default) — stage, build release .app, run verification checks (no phone required)
#   install                — build, check installed GainPath apps, then run `xtool install <app>`
#   store-check            — build without GPPersonalBuild and print App Store preflight PASS/FAIL list
#
# This script NEVER uninstalls GainPath. Uninstalling deletes user data stored
# inside the app container (localStorage, IndexedDB, progress photos, and
# Documents/Automatic Backups). Always install over the existing app.

MODE="${1:-build}"
if [ "$MODE" != "build" ] && [ "$MODE" != "install" ] && [ "$MODE" != "store-check" ]; then
  echo "Usage: $0 [build|install|store-check]" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
STAGE_DIR="${GP_IOS_BUILD:-$HOME/Projects/GainPath-ios-build}"
SENTINEL_NAME=".gainpath-ios-build-sentinel"

# Frozen identifiers — never change these (user data is tied to them).
EXPECTED_BUNDLE_ID="io.github.shihatsu1.gainpath"
EXPECTED_URL="gainpath://app/index.html"

# Safety checks on staging path:
# 1. Never stage on /Volumes (exFAT creates AppleDouble ._* files that break signing/builds).
case "$STAGE_DIR" in
  /Volumes/*|/Volumes)
    echo "Refusing to stage on /Volumes: $STAGE_DIR" >&2
    exit 1
    ;;
  "/"|"$HOME"|"$HOME/")
    echo "Refusing unsafe staging path: $STAGE_DIR" >&2
    exit 1
    ;;
esac

# 2. If STAGE_DIR already exists and is non-empty, require our sentinel file before cleaning.
RECORD_NAME=".gainpath-install-record"
RECORD_FILE="$STAGE_DIR/$RECORD_NAME"
SAVED_RECORD=""
if [ -d "$STAGE_DIR" ]; then
  if [ -n "$(ls -A "$STAGE_DIR")" ] && [ ! -f "$STAGE_DIR/$SENTINEL_NAME" ]; then
    echo "Refusing to clean existing directory without sentinel file ($SENTINEL_NAME): $STAGE_DIR" >&2
    exit 1
  fi
  if [ -f "$RECORD_FILE" ]; then
    SAVED_RECORD="$(cat "$RECORD_FILE")"
  fi
  rm -rf "$STAGE_DIR"
fi

mkdir -p "$STAGE_DIR/www"
touch "$STAGE_DIR/$SENTINEL_NAME"
if [ -n "$SAVED_RECORD" ]; then
  printf '%s\n' "$SAVED_RECORD" > "$RECORD_FILE"
fi

# Copy ios/ sources, config, and resources (excluding ._* and .DS_Store).
COPYFILE_DISABLE=1 rsync -a \
  --exclude='._*' \
  --exclude='.DS_Store' \
  --exclude='.build' \
  --exclude='xtool' \
  --exclude='www' \
  "$SCRIPT_DIR/" "$STAGE_DIR/"

# Read PUBLISHED list from scripts/publish_list.mjs, excluding sw.js, guides, sitemap.xml.
PUBLISHED_ITEMS="$(node --input-type=module -e "
  import { PUBLISHED } from '$REPO_ROOT/scripts/publish_list.mjs';
  const drop = new Set(['sw.js', 'guides', 'sitemap.xml']);
  for (const item of PUBLISHED) {
    if (!drop.has(item)) console.log(item);
  }
")"

while IFS= read -r item; do
  [ -z "$item" ] && continue
  src="$REPO_ROOT/$item"
  if [ -d "$src" ]; then
    mkdir -p "$STAGE_DIR/www/$item"
    if [ "$item" = "images" ]; then
      COPYFILE_DISABLE=1 rsync -a \
        --exclude='screenshots' \
        --exclude='screenshots/**' \
        --exclude='._*' \
        --exclude='.DS_Store' \
        "$src/" "$STAGE_DIR/www/$item/"
    else
      COPYFILE_DISABLE=1 rsync -a \
        --exclude='._*' \
        --exclude='.DS_Store' \
        "$src/" "$STAGE_DIR/www/$item/"
    fi
  elif [ -f "$src" ]; then
    COPYFILE_DISABLE=1 cp "$src" "$STAGE_DIR/www/$item"
  else
    echo "Warning: missing published item: $item" >&2
  fi
done <<< "$PUBLISHED_ITEMS"

# Copy bridge scripts into staged www/ so the bundle always contains them.
COPYFILE_DISABLE=1 cp "$SCRIPT_DIR/bridge-start.js" "$STAGE_DIR/www/bridge-start.js"
COPYFILE_DISABLE=1 cp "$SCRIPT_DIR/bridge-end.js" "$STAGE_DIR/www/bridge-end.js"

# Clean any stray AppleDouble or .DS_Store files anywhere in staging.
find "$STAGE_DIR" \( -name '._*' -o -name '.DS_Store' \) -delete

# Stamp CFBundleShortVersionString (from APP_VERSION) and CFBundleVersion (git commit count).
APP_VERSION="$(node -e "
  const fs = require('fs');
  const s = fs.readFileSync('$REPO_ROOT/js/boot.js', 'utf8');
  const m = /const APP_VERSION='([^']+)'/.exec(s);
  if (!m) process.exit(1);
  console.log(m[1]);
")"
BUILD_NUMBER="$(git -C "$REPO_ROOT" rev-list --count HEAD)"

/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$STAGE_DIR/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string $APP_VERSION" "$STAGE_DIR/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$STAGE_DIR/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string $BUILD_NUMBER" "$STAGE_DIR/Info.plist"

if [ "$MODE" = "store-check" ]; then
  /usr/libexec/PlistBuddy -c "Delete :GPPersonalBuild" "$STAGE_DIR/Info.plist" 2>/dev/null || true
else
  /usr/libexec/PlistBuddy -c "Set :GPPersonalBuild true" "$STAGE_DIR/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :GPPersonalBuild bool true" "$STAGE_DIR/Info.plist"
fi

# Exact xtool 1.27.0 output path; remove any stale bundle before building.
APP_PATH="$STAGE_DIR/xtool/GainPath.app"
rm -rf "$APP_PATH"

echo "Staged GainPath v$APP_VERSION ($BUILD_NUMBER) at $STAGE_DIR"
echo "Building release .app with xtool..."
(cd "$STAGE_DIR" && xtool dev build -c release)

if [ ! -d "$APP_PATH" ]; then
  echo "Error: expected built bundle not found at $APP_PATH" >&2
  exit 1
fi

# The code is compiled with the current SDK, but xtool's final link records the
# deployment target (17.0) as the SDK. Record the real one, before signing.
REAL_SDK="$(xcrun -sdk iphoneos --show-sdk-version)"
xcrun vtool -set-build-version ios 17.0 "$REAL_SDK" -replace -output "$APP_PATH/GainPath.stamped" "$APP_PATH/GainPath" 2>/dev/null
mv -f "$APP_PATH/GainPath.stamped" "$APP_PATH/GainPath"
chmod 755 "$APP_PATH/GainPath"

# Post-build checks.
echo "Verifying built app: $APP_PATH"

ACTUAL_BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP_PATH/Info.plist")"
if [ "$ACTUAL_BUNDLE_ID" != "$EXPECTED_BUNDLE_ID" ]; then
  echo "FAIL: bundle ID is '$ACTUAL_BUNDLE_ID', expected '$EXPECTED_BUNDLE_ID'" >&2
  exit 1
fi

ACTUAL_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP_PATH/Info.plist")"
if [ "$ACTUAL_VERSION" != "$APP_VERSION" ]; then
  echo "FAIL: CFBundleShortVersionString is '$ACTUAL_VERSION', expected '$APP_VERSION'" >&2
  exit 1
fi

ACTUAL_BUILD="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$APP_PATH/Info.plist")"
if [ "$ACTUAL_BUILD" != "$BUILD_NUMBER" ]; then
  echo "FAIL: CFBundleVersion is '$ACTUAL_BUILD', expected '$BUILD_NUMBER'" >&2
  exit 1
fi

if ! grep -q "$EXPECTED_URL" "$STAGE_DIR/Sources/GainPath/WebViewController.swift"; then
  echo "FAIL: expected URL '$EXPECTED_URL' not found in WebViewController.swift" >&2
  exit 1
fi

WWW_IN_APP="$(find "$APP_PATH" -maxdepth 3 -name 'www' -type d | head -n 1)"
if [ -z "$WWW_IN_APP" ] || [ ! -f "$WWW_IN_APP/index.html" ]; then
  echo "FAIL: www/index.html missing in $APP_PATH" >&2
  exit 1
fi

# Every <script src="..."> in index.html must exist inside the built app.
MISSING_SCRIPTS=0
while IFS= read -r src; do
  [ -z "$src" ] && continue
  clean_src="${src%%\?*}"
  if [ ! -f "$WWW_IN_APP/$clean_src" ]; then
    echo "FAIL: missing script in app: $clean_src" >&2
    MISSING_SCRIPTS=1
  fi
done < <(node -e "
  const fs = require('fs');
  const html = fs.readFileSync('$WWW_IN_APP/index.html', 'utf8');
  for (const m of html.matchAll(/<script[^>]+src=[\"']([^\"']+)[\"']/gi)) {
    console.log(m[1]);
  }
")
if [ "$MISSING_SCRIPTS" -ne 0 ]; then
  exit 1
fi

# Image count in app must equal staged source image count.
SRC_IMG_COUNT="$(find "$STAGE_DIR/www/images" -type f | wc -l | tr -d ' ')"
APP_IMG_COUNT="$(find "$WWW_IN_APP/images" -type f | wc -l | tr -d ' ')"
if [ "$SRC_IMG_COUNT" != "$APP_IMG_COUNT" ]; then
  echo "FAIL: image count mismatch (source=$SRC_IMG_COUNT, app=$APP_IMG_COUNT)" >&2
  exit 1
fi

# No AppleDouble files inside the app bundle.
APPLE_DOUBLE_COUNT="$(find "$APP_PATH" -name '._*' | wc -l | tr -d ' ')"
if [ "$APPLE_DOUBLE_COUNT" -ne 0 ]; then
  echo "FAIL: found $APPLE_DOUBLE_COUNT AppleDouble (._*) files in $APP_PATH" >&2
  exit 1
fi

# Entitlements must include HealthKit, switched on. xtool signs again when it installs, so this
# proves what the build asks for; the phone's own permission prompt proves the signed copy.
has_healthkit() {
  [ "$(codesign -d --entitlements - --xml "$APP_PATH" 2>/dev/null | plutil -extract 'com\.apple\.developer\.healthkit' raw -o - - 2>/dev/null)" = "true" ]
}
if ! has_healthkit; then
  echo "FAIL: com.apple.developer.healthkit entitlement missing on $APP_PATH" >&2
  exit 1
fi

APP_SIZE="$(du -sh "$APP_PATH" | cut -f1)"
echo "Checks passed: bundleID=$ACTUAL_BUNDLE_ID, version=$ACTUAL_VERSION ($ACTUAL_BUILD), images=$APP_IMG_COUNT, size=$APP_SIZE"

is_gainpath_bundle_id() {
  local id="$1"
  local expected_lower id_lower
  id_lower="$(printf '%s' "$id" | tr '[:upper:]' '[:lower:]')"
  expected_lower="$(printf '%s' "$EXPECTED_BUNDLE_ID" | tr '[:upper:]' '[:lower:]')"
  if [ "$id_lower" = "$expected_lower" ]; then
    return 0
  fi
  if [ -n "${RECORDED_BUNDLE_ID:-}" ] && [ "$id" = "$RECORDED_BUNDLE_ID" ]; then
    return 0
  fi
  case "$id_lower" in
    *."$expected_lower")
      return 0
      ;;
  esac
  return 1
}

sha256_stdin() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  else
    return 1
  fi
}

read_xtool_auth_hash() {
  local raw trimmed hash
  if ! raw="$(xtool auth status 2>&1)"; then
    return 1
  fi
  trimmed="$(printf '%s' "$raw" | tr -d '[:space:]')"
  if [ -z "$trimmed" ]; then
    return 1
  fi
  if printf '%s\n' "$raw" | grep -qiE 'not logged in|logged out|not signed in|signed out|not authenticated|unauthenticated|no account'; then
    return 1
  fi
  # Only the account and team identify the signer; the token expiry changes at every sign-in.
  trimmed="$(printf '%s\n' "$raw" | grep -E '^- (Apple ID|Team ID): .' || true)"
  if ! printf '%s\n' "$trimmed" | grep -q '^- Team ID: '; then
    return 1
  fi
  if ! hash="$(printf '%s' "$trimmed" | sha256_stdin)" || [ -z "$hash" ]; then
    return 1
  fi
  printf '%s' "$hash"
}

check_signing_account() {
  local installed_count="$1"
  local current_hash=""
  if ! current_hash="$(read_xtool_auth_hash)"; then
    echo "STOP: Could not confirm xtool signing account (xtool is logged out or 'xtool auth status' failed)." >&2
    return 1
  fi
  if [ "$installed_count" -eq 1 ]; then
    if [ -z "${RECORDED_AUTH_SHA256:-}" ]; then
      echo "STOP: Install record is missing AUTH_SHA256; cannot confirm the signing account matches the installed app." >&2
      echo "Refusing to install over an existing app without a recorded signing account hash." >&2
      return 1
    fi
    if [ "$current_hash" != "$RECORDED_AUTH_SHA256" ]; then
      echo "STOP: Current xtool signing account hash differs from the recorded signing account hash." >&2
      echo "Refusing to install because a different Apple account would create a second app without your data." >&2
      return 1
    fi
  elif [ -n "${RECORDED_AUTH_SHA256:-}" ] && [ "$current_hash" != "$RECORDED_AUTH_SHA256" ]; then
    echo "STOP: Current xtool signing account hash differs from the recorded signing account hash." >&2
    return 1
  fi
  CURRENT_AUTH_SHA256="$current_hash"
  return 0
}

read_install_record() {
  RECORDED_DEVICE_ID=""
  RECORDED_BUNDLE_ID=""
  RECORDED_AUTH_SHA256=""
  if [ -f "$RECORD_FILE" ]; then
    RECORDED_DEVICE_ID="$(awk -F= '$1=="DEVICE_ID"{sub(/^[^=]*=/,""); print; exit}' "$RECORD_FILE")"
    RECORDED_BUNDLE_ID="$(awk -F= '$1=="BUNDLE_ID"{sub(/^[^=]*=/,""); print; exit}' "$RECORD_FILE")"
    RECORDED_AUTH_SHA256="$(awk -F= '$1=="AUTH_SHA256"{sub(/^[^=]*=/,""); print; exit}' "$RECORD_FILE")"
  fi
}

write_install_record() {
  local dev_id="$1"
  local bundle_id="$2"
  local auth_hash="${3:-}"
  printf 'DEVICE_ID=%s\nBUNDLE_ID=%s\nAUTH_SHA256=%s\n' "$dev_id" "$bundle_id" "$auth_hash" > "$RECORD_FILE"
}

pick_single_device() {
  local out ids count
  if ! out="$(xtool devices --no-wait 2>/dev/null)"; then
    echo "STOP: Failed to list devices with 'xtool devices --no-wait'." >&2
    return 1
  fi
  ids="$(printf '%s\n' "$out" | grep -oE '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40}' | awk '!seen[$0]++' || true)"
  if [ -z "$ids" ]; then
    echo "STOP: No connected iPhone found by 'xtool devices --no-wait'." >&2
    return 1
  fi
  count="$(printf '%s\n' "$ids" | wc -l | tr -d ' ')"
  if [ "$count" -ne 1 ]; then
    echo "STOP: Expected exactly 1 connected device, found $count:" >&2
    printf '%s\n' "$ids" >&2
    return 1
  fi
  printf '%s' "$ids"
}

list_gainpath_apps() {
  local dev_id="$1"
  local raw=""
  if command -v ideviceinstaller >/dev/null 2>&1; then
    if ! raw="$(ideviceinstaller -u "$dev_id" -l 2>/dev/null)"; then
      return 1
    fi
  elif command -v xcrun >/dev/null 2>&1 && xcrun devicectl --help >/dev/null 2>&1; then
    if ! raw="$(xcrun devicectl device info apps --device "$dev_id" 2>/dev/null)"; then
      return 1
    fi
  else
    return 1
  fi
  printf '%s\n' "$raw" | while IFS= read -r line; do
    [ -z "$line" ] && continue
    # ideviceinstaller prints the ID first, devicectl prints the app name first,
    # so look at every word on the line.
    local cand
    for cand in $(printf '%s\n' "$line" | tr -d '",*?[]'); do
      if is_gainpath_bundle_id "$cand"; then printf '%s\n' "$cand"; fi
    done
  done | awk '!seen[$0]++'
}

read_known_signing_bundle_id() {
  if [ -n "${GP_SIGNED_BUNDLE_ID:-}" ]; then
    printf '%s' "$GP_SIGNED_BUNDLE_ID"
    return 0
  fi
  # If a provisioning profile is already embedded in the .app, inspect its exact application-identifier.
  if [ -f "$APP_PATH/embedded.mobileprovision" ] && command -v security >/dev/null 2>&1; then
    local plist app_id
    if plist="$(security cms -D -i "$APP_PATH/embedded.mobileprovision" 2>/dev/null)"; then
      app_id="$(printf '%s\n' "$plist" | /usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' /dev/stdin 2>/dev/null || true)"
      if [ -n "$app_id" ] && [ "${app_id%\*}" = "$app_id" ]; then
        printf '%s' "$app_id"
        return 0
      fi
    fi
  fi
  return 0
}

if [ "$MODE" = "install" ]; then
  read_install_record
  echo "Selecting connected iPhone (read-only)..."
  if ! DEVICE_ID="$(pick_single_device)"; then
    exit 1
  fi
  echo "Selected device: $DEVICE_ID"

  if [ -n "$RECORDED_DEVICE_ID" ] && [ "$DEVICE_ID" != "$RECORDED_DEVICE_ID" ]; then
    echo "STOP: Connected device '$DEVICE_ID' differs from recorded device '$RECORDED_DEVICE_ID'." >&2
    echo "Refusing to install to avoid creating a second app container." >&2
    exit 1
  fi

  echo "Checking installed GainPath apps on device $DEVICE_ID (read-only)..."
  if ! INSTALLED_BEFORE="$(list_gainpath_apps "$DEVICE_ID")"; then
    echo "STOP: Cannot list installed apps on device $DEVICE_ID (need ideviceinstaller or xcrun devicectl)." >&2
    echo "Refusing to install without confirming whether GainPath is already installed." >&2
    exit 1
  fi

  INSTALLED_COUNT=0
  INSTALLED_BUNDLE_ID=""
  if [ -n "$INSTALLED_BEFORE" ]; then
    echo "Found existing GainPath installation(s):"
    printf '%s\n' "$INSTALLED_BEFORE"
    INSTALLED_COUNT="$(printf '%s\n' "$INSTALLED_BEFORE" | wc -l | tr -d ' ')"
    if [ "$INSTALLED_COUNT" -gt 1 ]; then
      echo "STOP: Multiple GainPath apps detected on the phone. Resolve manually before installing." >&2
      exit 1
    fi
    INSTALLED_BUNDLE_ID="$INSTALLED_BEFORE"
  else
    echo "No existing GainPath app found on device $DEVICE_ID."
  fi

  KNOWN_SIGNING_ID="$(read_known_signing_bundle_id)"
  if [ "$INSTALLED_COUNT" -eq 1 ]; then
    if [ -z "$KNOWN_SIGNING_ID" ]; then
      echo "STOP: Cannot know the full signed bundle ID before xtool signs the app, and GainPath is already installed as '$INSTALLED_BUNDLE_ID'." >&2
      echo "Installing with a different signed bundle ID would create a second app without your data." >&2
      echo "Set GP_SIGNED_BUNDLE_ID=<full-signed-bundle-id> once verified, or embed a provisioning profile." >&2
      exit 1
    fi
    if [ "$KNOWN_SIGNING_ID" != "$INSTALLED_BUNDLE_ID" ]; then
      echo "STOP: Signed bundle ID '$KNOWN_SIGNING_ID' does not exactly match installed bundle ID '$INSTALLED_BUNDLE_ID'." >&2
      echo "Refusing to install because it would create a second app without your data." >&2
      exit 1
    fi
    if [ -n "$RECORDED_BUNDLE_ID" ] && [ "$KNOWN_SIGNING_ID" != "$RECORDED_BUNDLE_ID" ]; then
      echo "STOP: Signed bundle ID '$KNOWN_SIGNING_ID' does not exactly match recorded bundle ID '$RECORDED_BUNDLE_ID'." >&2
      echo "Refusing to install because it would create a second app without your data." >&2
      exit 1
    fi
  elif [ -n "$RECORDED_BUNDLE_ID" ] && [ -n "$KNOWN_SIGNING_ID" ] && [ "$KNOWN_SIGNING_ID" != "$RECORDED_BUNDLE_ID" ]; then
    echo "STOP: Signed bundle ID '$KNOWN_SIGNING_ID' does not exactly match recorded bundle ID '$RECORDED_BUNDLE_ID'." >&2
    exit 1
  fi

  CURRENT_AUTH_SHA256=""
  if ! check_signing_account "$INSTALLED_COUNT"; then
    exit 1
  fi

  echo "Installing over existing GainPath app on device $DEVICE_ID (never uninstall)..."
  xtool install --udid "$DEVICE_ID" "$APP_PATH"

  echo "Verifying installed GainPath app count..."
  if INSTALLED_AFTER="$(list_gainpath_apps "$DEVICE_ID")"; then
    AFTER_COUNT="$(printf '%s\n' "$INSTALLED_AFTER" | sed '/^$/d' | wc -l | tr -d ' ')"
    if [ "$AFTER_COUNT" -ne 1 ]; then
      echo "STOP: Expected exactly 1 GainPath app after install, found $AFTER_COUNT:" >&2
      printf '%s\n' "$INSTALLED_AFTER" >&2
      exit 1
    fi
    AFTER_BUNDLE_ID="$INSTALLED_AFTER"
    write_install_record "$DEVICE_ID" "$AFTER_BUNDLE_ID" "$CURRENT_AUTH_SHA256"
    echo "Verified: exactly 1 GainPath app is installed ($AFTER_BUNDLE_ID) on $DEVICE_ID."
    echo "Recorded install state in $RECORD_FILE."
  else
    echo "STOP: Could not re-list apps after install; open GainPath and confirm only one icon exists." >&2
    exit 1
  fi
  echo "Done. Open GainPath on your iPhone to confirm your data is intact."
elif [ "$MODE" = "store-check" ]; then
  echo ""
  echo "=== App Store preflight checks ==="
  SC_FAIL=0
  sc_pass() { echo "PASS: $1"; }
  sc_fail() { echo "FAIL: $1"; SC_FAIL=1; }

  # 1. PrivacyInfo.xcprivacy present at bundle root and valid plist
  if [ -f "$APP_PATH/PrivacyInfo.xcprivacy" ] && plutil -lint "$APP_PATH/PrivacyInfo.xcprivacy" >/dev/null 2>&1; then
    sc_pass "PrivacyInfo.xcprivacy present at bundle root and valid"
  else
    sc_fail "PrivacyInfo.xcprivacy missing or invalid at $APP_PATH/PrivacyInfo.xcprivacy"
  fi

  # 2. Usage strings
  for key in NSCameraUsageDescription NSHealthUpdateUsageDescription NSPhotoLibraryAddUsageDescription; do
    val="$(/usr/libexec/PlistBuddy -c "Print :$key" "$APP_PATH/Info.plist" 2>/dev/null || true)"
    if [ -n "$val" ]; then sc_pass "$key present"; else sc_fail "$key missing"; fi
  done
  if /usr/libexec/PlistBuddy -c "Print :NSPhotoLibraryUsageDescription" "$APP_PATH/Info.plist" >/dev/null 2>&1; then
    sc_fail "NSPhotoLibraryUsageDescription should be removed"
  else
    sc_pass "NSPhotoLibraryUsageDescription absent"
  fi
  if has_healthkit; then
    sc_pass "com.apple.developer.healthkit entitlement present"
  else
    sc_fail "com.apple.developer.healthkit entitlement missing"
  fi

  # 3. Icon 1024x1024 without alpha
  if [ -f "$STAGE_DIR/Resources/AppIcon.png" ]; then
    ICON_INFO="$(sips -g pixelWidth -g pixelHeight -g hasAlpha "$STAGE_DIR/Resources/AppIcon.png" 2>/dev/null || true)"
    if printf '%s\n' "$ICON_INFO" | grep -q 'pixelWidth: 1024' \
      && printf '%s\n' "$ICON_INFO" | grep -q 'pixelHeight: 1024' \
      && printf '%s\n' "$ICON_INFO" | grep -q 'hasAlpha: no'; then
      sc_pass "AppIcon.png is 1024x1024 without alpha"
    else
      sc_fail "AppIcon.png check failed: $(echo "$ICON_INFO" | tr '\n' ' ')"
    fi
  else
    sc_fail "Resources/AppIcon.png missing"
  fi

  # 4. SDK version
  SDK_VER="$(/usr/libexec/PlistBuddy -c "Print :DTSDKName" "$APP_PATH/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Print :DTPlatformVersion" "$APP_PATH/Info.plist" 2>/dev/null || true)"
  # xtool does not write DTSDKName; the linker records the SDK in the binary.
  [ -n "$SDK_VER" ] || SDK_VER="$(xcrun vtool -show-build "$APP_PATH/GainPath" 2>/dev/null | awk '$1=="sdk"{print $2; exit}')"
  SDK_MAJOR="$(printf '%s' "$SDK_VER" | tr -dc '0-9.' | cut -d. -f1)"
  if [ "${SDK_MAJOR:-0}" -ge 26 ]; then sc_pass "SDK version: $SDK_VER"; else sc_fail "SDK version is '${SDK_VER:-missing}'; Apple requires 26 or later"; fi

  # 5. No Android or Tetris in bundled js/html reachable in native
  BAD_STR="$(node -e "
    const fs = require('fs');
    const path = require('path');
    const www = '$WWW_IN_APP';
    const hits = [];
    for (const f of ['index.html', 'privacy.html']) {
      const p = path.join(www, f);
      if (!fs.existsSync(p)) continue;
      let txt = fs.readFileSync(p, 'utf8');
      txt = txt.replace(/<div id=\"s-setnotify\"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g, '');
      txt = txt.replace(/<button[^>]*id=\"set-menu-notify\"[\s\S]*?<\/button>/g, '');
      txt = txt.replace(/<script type=\"application\/ld\+json\">[\s\S]*?<\/script>/g, '');
      if (/\bAndroid\b/i.test(txt)) hits.push(f + ': Android');
      if (/\bTetris\b/i.test(txt)) hits.push(f + ': Tetris');
    }
    const i18n = path.join(www, 'js', 'i18n.js');
    if (fs.existsSync(i18n)) {
      const txt = fs.readFileSync(i18n, 'utf8');
      for (const line of txt.split('\n')) {
        if (/\"(menu_notify|notify_hint|notify_done_sub)/.test(line)) continue;
        if (/\bAndroid\b/i.test(line)) hits.push('js/i18n.js: ' + line.trim().slice(0, 60));
        if (/\bTetris\b/i.test(line)) hits.push('js/i18n.js: ' + line.trim().slice(0, 60));
      }
    }
    const jsDir = path.join(www, 'js');
    if (fs.existsSync(jsDir)) {
      for (const f of fs.readdirSync(jsDir)) {
        if (!f.endsWith('.js') || f === 'i18n.js' || f.startsWith('exercise-text-')) continue;
        const txt = fs.readFileSync(path.join(jsDir, f), 'utf8');
        const noComments = txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
        if (/\bTetris\b/i.test(noComments)) hits.push('js/' + f + ': Tetris');
      }
    }
    console.log(hits.join('\n'));
  ")"
  if [ -z "$BAD_STR" ]; then
    sc_pass "No 'Android' or 'Tetris' in native-reachable js/html strings"
  else
    sc_fail "Forbidden native strings found: $BAD_STR"
  fi

  # 5b. shortcuts:// must be guarded by isNative() in js/state.js
  if grep -q "if(isNative()||!CFG.healthSync)return;" "$WWW_IN_APP/js/state.js"; then
    sc_pass "shortcuts:// guarded behind isNative() in js/state.js"
  else
    sc_fail "shortcuts:// not guarded behind isNative() in js/state.js"
  fi

  # 6. Not inspectable
  PERSONAL_VAL="$(/usr/libexec/PlistBuddy -c "Print :GPPersonalBuild" "$APP_PATH/Info.plist" 2>/dev/null || echo "false")"
  if [ "$PERSONAL_VAL" = "true" ]; then
    sc_fail "GPPersonalBuild is true (web inspector enabled)"
  else
    sc_pass "GPPersonalBuild not true (web inspector disabled)"
  fi

  # 7. Bundle ID
  if [ "$ACTUAL_BUNDLE_ID" = "$EXPECTED_BUNDLE_ID" ]; then
    sc_pass "Bundle ID: $ACTUAL_BUNDLE_ID"
  else
    sc_fail "Bundle ID mismatch: $ACTUAL_BUNDLE_ID"
  fi

  if [ "$SC_FAIL" -ne 0 ]; then
    exit 1
  fi
  echo "All store-check checks passed."
else
  echo "Next step: connect your iPhone and run: ios/install.sh install"
fi
