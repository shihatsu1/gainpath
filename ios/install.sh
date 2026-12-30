#!/usr/bin/env bash
set -euo pipefail

# GainPath iOS shell build & install helper (xtool 1.27.0).
# Modes:
#   build        (default) — stage, build release .app, run verification checks (no phone required)
#   install                — build, check installed GainPath apps, then run `xtool install <app>`
#   store-check            — build without GPPersonalBuild and print App Store preflight PASS/FAIL list
#   watch-build            — stage, build iPhone + Watch with xcodebuild (unsigned), verify both bundles
#   watch-install          — preflight, signed xcodebuild, verify signatures, install over existing app
#   watch-store-check      — unsigned watch-build without GPPersonalBuild + watch preflight checks
#
# This script NEVER uninstalls GainPath. Uninstalling deletes user data stored
# inside the app container (localStorage, IndexedDB, progress photos, and
# Documents/Automatic Backups). Always install over the existing app.

MODE="${1:-build}"
case "$MODE" in
  build|install|store-check|watch-build|watch-install|watch-store-check) ;;
  *)
    echo "Usage: $0 [build|install|store-check|watch-build|watch-install|watch-store-check]" >&2
    exit 1
    ;;
esac

IS_WATCH_MODE=0
case "$MODE" in
  watch-build|watch-install|watch-store-check) IS_WATCH_MODE=1 ;;
esac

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
# Keep xtool builds isolated from Xcode/Watch folders.
RSYNC_EXCLUDES=(
  --exclude='._*'
  --exclude='.DS_Store'
  --exclude='.build'
  --exclude='xtool'
  --exclude='www'
  --exclude='DerivedData'
  --exclude='xcodebuild.log'
)
if [ "$IS_WATCH_MODE" -eq 0 ]; then
  RSYNC_EXCLUDES+=(
    --exclude='GainPath.xcodeproj'
    --exclude='WatchConfig'
    --exclude='Assets.xcassets'
    --exclude='Shared'
    --exclude='Watch'
  )
fi
COPYFILE_DISABLE=1 rsync -a "${RSYNC_EXCLUDES[@]}" "$SCRIPT_DIR/" "$STAGE_DIR/"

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

# Stamp CFBundleShortVersionString (from ios/VERSION) and CFBundleVersion (git commit count).
# The iPhone app has its own number: 0.x until its first public release, which is 1.0.0. The web app keeps APP_VERSION.
APP_VERSION="$(tr -d '[:space:]' < "$SCRIPT_DIR/VERSION")"
if ! printf '%s' "$APP_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "Error: ios/VERSION must look like 0.17.0" >&2
  exit 1
fi
printf "\nwindow.GP_APP_VERSION='%s';\n" "$APP_VERSION" >> "$STAGE_DIR/www/bridge-start.js"
BUILD_NUMBER="$(git -C "$REPO_ROOT" rev-list --count HEAD)"

/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$STAGE_DIR/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string $APP_VERSION" "$STAGE_DIR/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$STAGE_DIR/Info.plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string $BUILD_NUMBER" "$STAGE_DIR/Info.plist"

if [ "$MODE" = "store-check" ] || [ "$MODE" = "watch-store-check" ]; then
  /usr/libexec/PlistBuddy -c "Delete :GPPersonalBuild" "$STAGE_DIR/Info.plist" 2>/dev/null || true
else
  /usr/libexec/PlistBuddy -c "Set :GPPersonalBuild true" "$STAGE_DIR/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :GPPersonalBuild bool true" "$STAGE_DIR/Info.plist"
fi

# Entitlements must include HealthKit, switched on. xtool signs again when it installs, so this
# proves what the build asks for; the phone's own permission prompt proves the signed copy.
has_healthkit() {
  local target="${1:-$APP_PATH}"
  [ "$(codesign -d --entitlements - --xml "$target" 2>/dev/null | plutil -extract 'com\.apple\.developer\.healthkit' raw -o - - 2>/dev/null)" = "true" ]
}

verify_common_app_bundle() {
  local app_path="$1"
  local expected_id="$2"
  local expected_ver="$3"
  local expected_build="$4"

  local actual_id actual_ver actual_build
  actual_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app_path/Info.plist")"
  if [ "$actual_id" != "$expected_id" ]; then
    echo "FAIL: bundle ID is '$actual_id', expected '$expected_id'" >&2
    return 1
  fi

  actual_ver="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app_path/Info.plist")"
  if [ "$actual_ver" != "$expected_ver" ]; then
    echo "FAIL: CFBundleShortVersionString is '$actual_ver', expected '$expected_ver'" >&2
    return 1
  fi

  actual_build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app_path/Info.plist")"
  if [ "$actual_build" != "$expected_build" ]; then
    echo "FAIL: CFBundleVersion is '$actual_build', expected '$expected_build'" >&2
    return 1
  fi

  if ! grep -q "$EXPECTED_URL" "$STAGE_DIR/Sources/GainPath/WebViewController.swift"; then
    echo "FAIL: expected URL '$EXPECTED_URL' not found in WebViewController.swift" >&2
    return 1
  fi

  WWW_IN_APP="$(find "$app_path" -maxdepth 3 -name 'www' -type d | head -n 1)"
  if [ -z "$WWW_IN_APP" ] || [ ! -f "$WWW_IN_APP/index.html" ]; then
    echo "FAIL: www/index.html missing in $app_path" >&2
    return 1
  fi

  # Every <script src="..."> in index.html must exist inside the built app.
  local missing_scripts=0
  while IFS= read -r src; do
    [ -z "$src" ] && continue
    local clean_src="${src%%\?*}"
    if [ ! -f "$WWW_IN_APP/$clean_src" ]; then
      echo "FAIL: missing script in app: $clean_src" >&2
      missing_scripts=1
    fi
  done < <(node -e "
    const fs = require('fs');
    const html = fs.readFileSync('$WWW_IN_APP/index.html', 'utf8');
    for (const m of html.matchAll(/<script[^>]+src=[\"']([^\"']+)[\"']/gi)) {
      console.log(m[1]);
    }
  ")
  if [ "$missing_scripts" -ne 0 ]; then
    return 1
  fi

  # Image count in app must equal staged source image count.
  SRC_IMG_COUNT="$(find "$STAGE_DIR/www/images" -type f | wc -l | tr -d ' ')"
  APP_IMG_COUNT="$(find "$WWW_IN_APP/images" -type f | wc -l | tr -d ' ')"
  if [ "$SRC_IMG_COUNT" != "$APP_IMG_COUNT" ]; then
    echo "FAIL: image count mismatch (source=$SRC_IMG_COUNT, app=$APP_IMG_COUNT)" >&2
    return 1
  fi

  # No AppleDouble files inside the app bundle.
  local apple_double_count
  apple_double_count="$(find "$app_path" -name '._*' | wc -l | tr -d ' ')"
  if [ "$apple_double_count" -ne 0 ]; then
    echo "FAIL: found $apple_double_count AppleDouble (._*) files in $app_path" >&2
    return 1
  fi

  ACTUAL_BUNDLE_ID="$actual_id"
  ACTUAL_VERSION="$actual_ver"
  ACTUAL_BUILD="$actual_build"
  return 0
}

if [ "$IS_WATCH_MODE" -eq 0 ]; then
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
  if ! verify_common_app_bundle "$APP_PATH" "$EXPECTED_BUNDLE_ID" "$APP_VERSION" "$BUILD_NUMBER"; then
    exit 1
  fi

  if ! has_healthkit "$APP_PATH"; then
    echo "FAIL: com.apple.developer.healthkit entitlement missing on $APP_PATH" >&2
    exit 1
  fi

  APP_SIZE="$(du -sh "$APP_PATH" | cut -f1)"
  echo "Checks passed: bundleID=$ACTUAL_BUNDLE_ID, version=$ACTUAL_VERSION ($ACTUAL_BUILD), images=$APP_IMG_COUNT, size=$APP_SIZE"
fi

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

extract_team_from_bundle_id() {
  local id="$1"
  local suffix_lower
  suffix_lower="$(printf '%s' "$EXPECTED_BUNDLE_ID" | tr '[:upper:]' '[:lower:]')"
  case "$id" in
    XTL-*.*)
      local after_xtl="${id#XTL-}"
      local team="${after_xtl%%.*}"
      local rest="${after_xtl#*.}"
      local rest_lower
      rest_lower="$(printf '%s' "$rest" | tr '[:upper:]' '[:lower:]')"
      if [ -n "$team" ] && [ "$rest_lower" = "$suffix_lower" ]; then
        printf '%s' "$team"
        return 0
      fi
      ;;
  esac
  return 1
}

pick_single_iphone_devicectl() {
  local out ids count
  if ! out="$(xcrun devicectl list devices 2>/dev/null)"; then
    echo "STOP: Failed to list devices with 'xcrun devicectl list devices'." >&2
    return 1
  fi
  ids="$(printf '%s\n' "$out" | grep -i 'iPhone' | grep -oE '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40}' | awk '!seen[$0]++' || true)"
  if [ -z "$ids" ]; then
    echo "STOP: No iPhone found by 'xcrun devicectl list devices'." >&2
    return 1
  fi
  count="$(printf '%s\n' "$ids" | wc -l | tr -d ' ')"
  if [ "$count" -ne 1 ]; then
    echo "STOP: Expected exactly 1 iPhone from 'xcrun devicectl list devices', found $count:" >&2
    printf '%s\n' "$ids" >&2
    return 1
  fi
  printf '%s' "$ids"
}

find_paired_watch_devicectl() {
  local out
  if ! out="$(xcrun devicectl list devices 2>/dev/null)"; then
    return 0
  fi
  printf '%s\n' "$out" | grep -iE 'Apple Watch|Watch' | grep -viE 'simulated' | grep -oE '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40}' | head -n 1 || true
}

codesign_team_id() {
  local app="$1"
  codesign -dv --verbose=4 "$app" 2>&1 | awk -F= '$1=="TeamIdentifier"{print $2; exit}'
}

codesign_entitlement_val() {
  local app="$1"
  local key="$2"
  codesign -d --entitlements - --xml "$app" 2>/dev/null | plutil -extract "$key" raw -o - - 2>/dev/null || true
}

verify_watch_signed_bundle() {
  local phone_app="$1"
  local watch_app="$2"
  local team_id="$3"
  local phone_id="$4"
  local watch_id="${phone_id}.watchkitapp"

  local phone_team watch_team phone_app_id watch_app_id phone_hk watch_hk
  phone_team="$(codesign_team_id "$phone_app")"
  if [ "$phone_team" != "$team_id" ]; then
    echo "STOP: Signed phone app TeamIdentifier is '${phone_team:-missing}', expected '$team_id'." >&2
    return 1
  fi
  watch_team="$(codesign_team_id "$watch_app")"
  if [ "$watch_team" != "$team_id" ]; then
    echo "STOP: Signed watch app TeamIdentifier is '${watch_team:-missing}', expected '$team_id'." >&2
    return 1
  fi

  phone_app_id="$(codesign_entitlement_val "$phone_app" "application-identifier")"
  if [ "$phone_app_id" != "${team_id}.${phone_id}" ]; then
    echo "STOP: Signed phone application-identifier is '${phone_app_id:-missing}', expected '${team_id}.${phone_id}'." >&2
    return 1
  fi
  watch_app_id="$(codesign_entitlement_val "$watch_app" "application-identifier")"
  if [ "$watch_app_id" != "${team_id}.${watch_id}" ]; then
    echo "STOP: Signed watch application-identifier is '${watch_app_id:-missing}', expected '${team_id}.${watch_id}'." >&2
    return 1
  fi

  phone_hk="$(codesign_entitlement_val "$phone_app" 'com\.apple\.developer\.healthkit')"
  if [ "$phone_hk" != "true" ]; then
    echo "STOP: com.apple.developer.healthkit missing in signed phone app entitlements." >&2
    return 1
  fi
  watch_hk="$(codesign_entitlement_val "$watch_app" 'com\.apple\.developer\.healthkit')"
  if [ "$watch_hk" != "true" ]; then
    echo "STOP: com.apple.developer.healthkit missing in signed watch app entitlements." >&2
    return 1
  fi
  return 0
}

verify_watch_bundle_contents() {
  local phone_app="$1"
  local expected_phone_id="$2"
  local expected_ver="$3"
  local expected_build="$4"
  local watch_app="$phone_app/Watch/GainPathWatch.app"
  local expected_watch_id="${expected_phone_id}.watchkitapp"

  if [ ! -d "$watch_app" ]; then
    echo "FAIL: Watch/GainPathWatch.app missing inside $phone_app" >&2
    return 1
  fi

  local watch_id companion_id watch_ver watch_build bg_modes hk_share hk_update
  watch_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ "$watch_id" != "$expected_watch_id" ]; then
    echo "FAIL: watch bundle ID is '${watch_id:-missing}', expected '$expected_watch_id'" >&2
    return 1
  fi

  companion_id="$(/usr/libexec/PlistBuddy -c 'Print :WKCompanionAppBundleIdentifier' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ "$companion_id" != "$expected_phone_id" ]; then
    echo "FAIL: WKCompanionAppBundleIdentifier is '${companion_id:-missing}', expected '$expected_phone_id'" >&2
    return 1
  fi

  watch_ver="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ "$watch_ver" != "$expected_ver" ]; then
    echo "FAIL: watch CFBundleShortVersionString is '${watch_ver:-missing}', expected '$expected_ver'" >&2
    return 1
  fi

  watch_build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ "$watch_build" != "$expected_build" ]; then
    echo "FAIL: watch CFBundleVersion is '${watch_build:-missing}', expected '$expected_build'" >&2
    return 1
  fi

  bg_modes="$(/usr/libexec/PlistBuddy -c 'Print :WKBackgroundModes' "$watch_app/Info.plist" 2>/dev/null || true)"
  if ! printf '%s\n' "$bg_modes" | grep -q 'workout-processing'; then
    echo "FAIL: WKBackgroundModes missing 'workout-processing' in watch Info.plist" >&2
    return 1
  fi

  hk_share="$(/usr/libexec/PlistBuddy -c 'Print :NSHealthShareUsageDescription' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ -z "$hk_share" ]; then
    echo "FAIL: NSHealthShareUsageDescription missing in watch Info.plist" >&2
    return 1
  fi

  hk_update="$(/usr/libexec/PlistBuddy -c 'Print :NSHealthUpdateUsageDescription' "$watch_app/Info.plist" 2>/dev/null || true)"
  if [ -z "$hk_update" ]; then
    echo "FAIL: NSHealthUpdateUsageDescription missing in watch Info.plist" >&2
    return 1
  fi

  WATCH_APP_PATH="$watch_app"
  ACTUAL_WATCH_BUNDLE_ID="$watch_id"
  return 0
}

resolve_watch_install_preflight() {
  read_install_record

  if ! DEVICE_ID="$(pick_single_iphone_devicectl)"; then
    return 1
  fi

  if [ -n "$RECORDED_DEVICE_ID" ] && [ "$DEVICE_ID" != "$RECORDED_DEVICE_ID" ]; then
    echo "STOP: Connected iPhone '$DEVICE_ID' differs from recorded device '$RECORDED_DEVICE_ID'." >&2
    echo "Refusing to install to avoid creating a second app container." >&2
    return 1
  fi

  if ! INSTALLED_BEFORE="$(list_gainpath_apps "$DEVICE_ID")"; then
    echo "STOP: Cannot list installed apps on device $DEVICE_ID." >&2
    return 1
  fi

  local count
  count="$(printf '%s\n' "$INSTALLED_BEFORE" | sed '/^$/d' | wc -l | tr -d ' ')"
  if [ "$count" -ne 1 ]; then
    echo "STOP: Expected exactly 1 installed GainPath app on $DEVICE_ID, found $count." >&2
    [ "$count" -gt 1 ] && printf '%s\n' "$INSTALLED_BEFORE" >&2
    return 1
  fi

  INSTALLED_BUNDLE_ID="$INSTALLED_BEFORE"
  if [ -n "$RECORDED_BUNDLE_ID" ] && [ "$INSTALLED_BUNDLE_ID" != "$RECORDED_BUNDLE_ID" ]; then
    echo "STOP: Installed bundle ID '$INSTALLED_BUNDLE_ID' differs from recorded bundle ID '$RECORDED_BUNDLE_ID'." >&2
    return 1
  fi

  if ! TEAM_ID="$(extract_team_from_bundle_id "$INSTALLED_BUNDLE_ID")"; then
    if [ -n "$RECORDED_BUNDLE_ID" ] && TEAM_ID="$(extract_team_from_bundle_id "$RECORDED_BUNDLE_ID")"; then
      :
    else
      echo "STOP: Could not determine DEVELOPMENT_TEAM from installed ID '$INSTALLED_BUNDLE_ID' or install record '$RECORDED_BUNDLE_ID'." >&2
      return 1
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
elif [ "$IS_WATCH_MODE" -eq 1 ]; then
  # Copy AppIcon.png into both staged asset catalogs (not committed inside Assets.xcassets).
  if [ -f "$STAGE_DIR/Resources/AppIcon.png" ]; then
    COPYFILE_DISABLE=1 cp "$STAGE_DIR/Resources/AppIcon.png" "$STAGE_DIR/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
    COPYFILE_DISABLE=1 cp "$STAGE_DIR/Resources/AppIcon.png" "$STAGE_DIR/WatchConfig/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
  else
    echo "FAIL: Resources/AppIcon.png missing" >&2
    exit 1
  fi

  WATCH_BUILD_BUNDLE_ID="$EXPECTED_BUNDLE_ID"
  XCODE_SIGN_ARGS=("CODE_SIGNING_ALLOWED=NO")
  if [ "$MODE" = "watch-install" ]; then
    echo "Running preflight checks before building..."
    if ! resolve_watch_install_preflight; then
      exit 1
    fi
    WATCH_BUILD_BUNDLE_ID="$INSTALLED_BUNDLE_ID"
    XCODE_SIGN_ARGS=("-allowProvisioningUpdates" "DEVELOPMENT_TEAM=$TEAM_ID")
  fi

  BUILD_LOG="$STAGE_DIR/xcodebuild.log"
  DERIVED_DATA="$STAGE_DIR/DerivedData"
  APP_PATH="$DERIVED_DATA/Build/Products/Release-iphoneos/GainPath.app"
  WATCH_APP_PATH="$APP_PATH/Watch/GainPathWatch.app"

  echo "Staged GainPath v$APP_VERSION ($BUILD_NUMBER) at $STAGE_DIR"
  echo "Building iPhone + watch app with xcodebuild (GP_BUNDLE_ID=$WATCH_BUILD_BUNDLE_ID)..."
  if ! xcodebuild \
    -project "$STAGE_DIR/GainPath.xcodeproj" \
    -scheme GainPath \
    -configuration Release \
    -destination "generic/platform=iOS" \
    -derivedDataPath "$DERIVED_DATA" \
    MARKETING_VERSION="$APP_VERSION" \
    CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
    GP_BUNDLE_ID="$WATCH_BUILD_BUNDLE_ID" \
    "${XCODE_SIGN_ARGS[@]}" \
    build > "$BUILD_LOG" 2>&1; then
    echo "FAIL: xcodebuild failed (last 40 lines of $BUILD_LOG):" >&2
    tail -n 40 "$BUILD_LOG" >&2
    exit 1
  fi

  if [ ! -d "$APP_PATH" ]; then
    echo "FAIL: expected built bundle not found at $APP_PATH" >&2
    exit 1
  fi

  echo "Verifying built iPhone + watch bundles..."
  if ! verify_common_app_bundle "$APP_PATH" "$WATCH_BUILD_BUNDLE_ID" "$APP_VERSION" "$BUILD_NUMBER"; then
    exit 1
  fi
  if ! verify_watch_bundle_contents "$APP_PATH" "$WATCH_BUILD_BUNDLE_ID" "$APP_VERSION" "$BUILD_NUMBER"; then
    exit 1
  fi

  if [ "$MODE" = "watch-build" ]; then
    APP_SIZE="$(du -sh "$APP_PATH" | cut -f1)"
    echo "Checks passed: phone=$ACTUAL_BUNDLE_ID, watch=$ACTUAL_WATCH_BUNDLE_ID, version=$ACTUAL_VERSION ($ACTUAL_BUILD), images=$APP_IMG_COUNT, size=$APP_SIZE"
    echo "Full build log: $BUILD_LOG"
  elif [ "$MODE" = "watch-install" ]; then
    echo "Verifying signatures and entitlements before any device write..."
    if ! verify_watch_signed_bundle "$APP_PATH" "$WATCH_APP_PATH" "$TEAM_ID" "$INSTALLED_BUNDLE_ID"; then
      exit 1
    fi

    echo "About to install:"
    echo "  Device:  $DEVICE_ID"
    echo "  Phone:   $INSTALLED_BUNDLE_ID ($APP_PATH)"
    echo "  Watch:   $ACTUAL_WATCH_BUNDLE_ID ($WATCH_APP_PATH)"
    echo "  Version: $APP_VERSION ($BUILD_NUMBER)"
    echo "  Team:    $TEAM_ID"
    if [ "${GP_CONFIRM_INSTALL:-}" != "yes" ]; then
      echo "ready, not installed"
      echo "Re-run with GP_CONFIRM_INSTALL=yes to install over the existing app."
      exit 0
    fi

    echo "Installing over existing GainPath app on device $DEVICE_ID (never uninstall)..."
    xcrun devicectl device install app --device "$DEVICE_ID" "$APP_PATH"

    echo "Verifying installed GainPath app count..."
    if ! INSTALLED_AFTER="$(list_gainpath_apps "$DEVICE_ID")"; then
      echo "STOP: Could not re-list apps after install; open GainPath and confirm only one icon exists." >&2
      exit 1
    fi
    AFTER_COUNT="$(printf '%s\n' "$INSTALLED_AFTER" | sed '/^$/d' | wc -l | tr -d ' ')"
    if [ "$AFTER_COUNT" -ne 1 ]; then
      echo "STOP: Expected exactly 1 GainPath app after install, found $AFTER_COUNT:" >&2
      printf '%s\n' "$INSTALLED_AFTER" >&2
      exit 1
    fi
    if [ "$INSTALLED_AFTER" != "$INSTALLED_BUNDLE_ID" ]; then
      echo "STOP: Installed bundle ID after install ('$INSTALLED_AFTER') differs from expected '$INSTALLED_BUNDLE_ID'." >&2
      exit 1
    fi
    write_install_record "$DEVICE_ID" "$INSTALLED_AFTER" "$RECORDED_AUTH_SHA256"
    echo "Verified: exactly 1 GainPath app is installed ($INSTALLED_AFTER) on $DEVICE_ID."
    echo "Recorded install state in $RECORD_FILE (AUTH_SHA256 preserved)."

    WATCH_DEVICE_ID="$(find_paired_watch_devicectl)"
    if [ -n "$WATCH_DEVICE_ID" ]; then
      echo "Attempting to install Watch app to paired watch $WATCH_DEVICE_ID..."
      if ! xcrun devicectl device install app --device "$WATCH_DEVICE_ID" "$WATCH_APP_PATH"; then
        echo "Warning: failed to install GainPathWatch.app directly to $WATCH_DEVICE_ID; iOS can deliver it later." >&2
      fi
    fi
    echo "Done. Open GainPath on your iPhone to confirm your data is intact."
  elif [ "$MODE" = "watch-store-check" ]; then
    echo ""
    echo "=== Watch App Store preflight checks ==="
    WSC_FAIL=0
    wsc_pass() { echo "PASS: $1"; }
    wsc_fail() { echo "FAIL: $1"; WSC_FAIL=1; }

    if [ "$ACTUAL_BUNDLE_ID" = "$EXPECTED_BUNDLE_ID" ] && [ "$ACTUAL_WATCH_BUNDLE_ID" = "${EXPECTED_BUNDLE_ID}.watchkitapp" ]; then
      wsc_pass "Bundle IDs: $ACTUAL_BUNDLE_ID / $ACTUAL_WATCH_BUNDLE_ID"
    else
      wsc_fail "Bundle ID mismatch: $ACTUAL_BUNDLE_ID / $ACTUAL_WATCH_BUNDLE_ID"
    fi

    for icon_path in \
      "$STAGE_DIR/Assets.xcassets/AppIcon.appiconset/AppIcon.png" \
      "$STAGE_DIR/WatchConfig/Assets.xcassets/AppIcon.appiconset/AppIcon.png"; do
      ICON_INFO="$(sips -g pixelWidth -g pixelHeight -g hasAlpha "$icon_path" 2>/dev/null || true)"
      if printf '%s\n' "$ICON_INFO" | grep -q 'pixelWidth: 1024' \
        && printf '%s\n' "$ICON_INFO" | grep -q 'pixelHeight: 1024' \
        && printf '%s\n' "$ICON_INFO" | grep -q 'hasAlpha: no'; then
        wsc_pass "Icon 1024x1024 no alpha: $(basename "$(dirname "$(dirname "$icon_path")")")/AppIcon.png"
      else
        wsc_fail "Icon check failed for $icon_path: $(echo "$ICON_INFO" | tr '\n' ' ')"
      fi
    done

    for key in NSHealthShareUsageDescription NSHealthUpdateUsageDescription; do
      val="$(/usr/libexec/PlistBuddy -c "Print :$key" "$WATCH_APP_PATH/Info.plist" 2>/dev/null || true)"
      if [ -n "$val" ]; then wsc_pass "Watch $key present"; else wsc_fail "Watch $key missing"; fi
    done

    WATCH_VER_SC="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$WATCH_APP_PATH/Info.plist" 2>/dev/null || true)"
    WATCH_BLD_SC="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$WATCH_APP_PATH/Info.plist" 2>/dev/null || true)"
    if [ "$WATCH_VER_SC" = "$ACTUAL_VERSION" ] && [ "$WATCH_BLD_SC" = "$ACTUAL_BUILD" ]; then
      wsc_pass "Versions match: $WATCH_VER_SC ($WATCH_BLD_SC)"
    else
      wsc_fail "Version mismatch: phone=$ACTUAL_VERSION ($ACTUAL_BUILD), watch=$WATCH_VER_SC ($WATCH_BLD_SC)"
    fi

    PERSONAL_VAL="$(/usr/libexec/PlistBuddy -c "Print :GPPersonalBuild" "$APP_PATH/Info.plist" 2>/dev/null || echo "false")"
    if [ "$PERSONAL_VAL" = "true" ]; then
      wsc_fail "GPPersonalBuild is true (web inspector enabled)"
    else
      wsc_pass "GPPersonalBuild not true"
    fi

    for bin_label_path in "iPhone:$APP_PATH/GainPath" "Watch:$WATCH_APP_PATH/GainPathWatch"; do
      bin_label="${bin_label_path%%:*}"
      bin_path="${bin_label_path#*:}"
      SDK_VER="$(xcrun vtool -show-build "$bin_path" 2>/dev/null | awk '$1=="sdk"{print $2; exit}')"
      SDK_MAJOR="$(printf '%s' "$SDK_VER" | tr -dc '0-9.' | cut -d. -f1)"
      if [ "${SDK_MAJOR:-0}" -ge 26 ]; then
        wsc_pass "$bin_label SDK version: $SDK_VER"
      else
        wsc_fail "$bin_label SDK version is '${SDK_VER:-missing}'; Apple requires 26 or later"
      fi
    done

    if [ "$WSC_FAIL" -ne 0 ]; then
      exit 1
    fi
    echo "All watch-store-check checks passed."
  fi
else
  echo "Next step: connect your iPhone and run: ios/install.sh install"
fi
