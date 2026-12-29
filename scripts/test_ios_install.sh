#!/usr/bin/env bash
set -euo pipefail

# Shell-level regression tests for ios/install.sh (item 10) using a fake xtool
# and fake ideviceinstaller. Never touches a real phone or installs anything.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gainpath-ios-install-test.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

# Extract the helper functions from ios/install.sh so we test the real logic directly.
INSTALL_SH="$REPO_ROOT/ios/install.sh"

# Check static invariants first:
# 1. Must never contain an uninstall command.
if grep -qE 'xtool\s+uninstall|ideviceinstaller\s+.*-U|devicectl\s+device\s+uninstall' "$INSTALL_SH"; then
  echo "FAIL: ios/install.sh must never uninstall anything" >&2
  exit 1
fi
# 2. Must pass --udid to xtool install.
if ! grep -qF 'xtool install --udid "$DEVICE_ID" "$APP_PATH"' "$INSTALL_SH"; then
  echo "FAIL: ios/install.sh must pass --udid to xtool install" >&2
  exit 1
fi
# 3. Must not use substring grep -qF "$ACTUAL_BUNDLE_ID" on installed apps.
if grep -qF 'grep -qF "$ACTUAL_BUNDLE_ID"' "$INSTALL_SH"; then
  echo "FAIL: ios/install.sh must not match bundle IDs as a substring" >&2
  exit 1
fi
echo "PASS: static invariants (no uninstall, --udid passed, no substring match)"

FAKE_BIN="$TMP_DIR/bin"
mkdir -p "$FAKE_BIN"
APP_PATH="$TMP_DIR/GainPath.app"
mkdir -p "$APP_PATH"
RECORD_FILE="$TMP_DIR/.gainpath-install-record"
EXPECTED_BUNDLE_ID="io.github.shihatsu1.gainpath"

# Load helper functions from ios/install.sh (lines defining is_gainpath_bundle_id .. read_known_signing_bundle_id)
HELPER_FILE="$TMP_DIR/helpers.sh"
awk '/^is_gainpath_bundle_id\(\)/{flag=1} /^if \[ "\$MODE" = "install" \]; then/{flag=0} flag' "$INSTALL_SH" > "$HELPER_FILE"

export PATH="$FAKE_BIN:$PATH"

run_case() {
  local name="$1"
  shift
  if ! (
    set -euo pipefail
    source "$HELPER_FILE"
    "$@"
  ); then
    echo "FAIL: $name" >&2
    exit 1
  fi
  echo "PASS: $name"
}

# Case 1: Exact bundle ID matching (rejects substring lookalikes)
case_exact_match() {
  RECORDED_BUNDLE_ID=""
  is_gainpath_bundle_id "io.github.shihatsu1.gainpath"
  is_gainpath_bundle_id "TEAM12345.io.github.shihatsu1.gainpath"
  if is_gainpath_bundle_id "io.github.shihatsu1.gainpath.extra"; then
    echo "matched suffix lookalike" >&2; return 1
  fi
  if is_gainpath_bundle_id "com.other.io.github.shihatsu1.gainpath-copy"; then
    echo "matched substring lookalike" >&2; return 1
  fi
}
run_case "exact bundle ID matching rejects lookalikes" case_exact_match

# Case 2: Multiple devices -> pick_single_device stops
case_multi_device() {
  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = "devices" ] && [ "$2" = "--no-wait" ]; then
  echo "iPhone A 00008110-001A2B3C4D5E001E"
  echo "iPhone B 00008110-001A2B3C4D5E002F"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xtool"
  if pick_single_device >/dev/null 2>&1; then
    echo "expected failure with 2 devices" >&2; return 1
  fi
}
run_case "pick_single_device refuses multiple devices" case_multi_device

# Case 3: Single device -> returns exact UDID
case_single_device() {
  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = "devices" ] && [ "$2" = "--no-wait" ]; then
  echo "My iPhone (00008110-001A2B3C4D5E001E)"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xtool"
  local got
  got="$(pick_single_device)"
  [ "$got" = "00008110-001A2B3C4D5E001E" ]
}
run_case "pick_single_device selects single UDID" case_single_device

# Case 4: Failed app list -> list_gainpath_apps returns non-zero (never empty success)
case_list_fail() {
  cat > "$FAKE_BIN/ideviceinstaller" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
  chmod +x "$FAKE_BIN/ideviceinstaller"
  if list_gainpath_apps "00008110-001A2B3C4D5E001E" >/dev/null 2>&1; then
    echo "expected failure when ideviceinstaller fails" >&2; return 1
  fi
}
run_case "list_gainpath_apps fails when device app list cannot be read" case_list_fail

# Case 5: App list filters exact GainPath IDs only (ignores substring lookalikes)
case_list_exact() {
  cat > "$FAKE_BIN/ideviceinstaller" <<'EOF'
#!/usr/bin/env bash
echo "CFBundleIdentifier, CFBundleVersion, CFBundleDisplayName"
echo "com.example.other, \"1.0\", \"Other\""
echo "io.github.shihatsu1.gainpath.clone, \"1.0\", \"Clone\""
echo "XTL-12345.io.github.shihatsu1.gainpath, \"2.16.0\", \"GainPath\""
EOF
  chmod +x "$FAKE_BIN/ideviceinstaller"
  local out
  out="$(list_gainpath_apps "00008110-001A2B3C4D5E001E")"
  [ "$out" = "XTL-12345.io.github.shihatsu1.gainpath" ]
}
run_case "list_gainpath_apps returns only exact GainPath bundle ID" case_list_exact

# Case 5b: this Mac has no ideviceinstaller; devicectl lists the app NAME first
case_list_devicectl() {
  rm -f "$FAKE_BIN/ideviceinstaller"
  cat > "$FAKE_BIN/xcrun" <<'EOF'
#!/usr/bin/env bash
[ "$2" = "--help" ] && exit 0
echo "Apps installed:"
echo "Name           Bundle Identifier                           Version   Bundle Version"
echo "------------   -----------------------------------------   -------   --------------"
echo "Gain Path      XTL-12345.io.github.shihatsu1.gainpath      2.16.0    251"
echo "GainPath Two   io.github.shihatsu1.gainpath.clone          1.0       1"
EOF
  chmod +x "$FAKE_BIN/xcrun"
  local out
  out="$(PATH="$FAKE_BIN:/usr/bin:/bin" list_gainpath_apps "00008110-001A2B3C4D5E001E")"
  [ "$out" = "XTL-12345.io.github.shihatsu1.gainpath" ]
}
run_case "list_gainpath_apps finds the ID in devicectl output" case_list_devicectl

# Case 6: write_install_record & read_install_record round trip (including AUTH_SHA256)
case_record() {
  write_install_record "00008110-001A2B3C4D5E001E" "XTL-12345.io.github.shihatsu1.gainpath" "abc123def456"
  read_install_record
  [ "$RECORDED_DEVICE_ID" = "00008110-001A2B3C4D5E001E" ]
  [ "$RECORDED_BUNDLE_ID" = "XTL-12345.io.github.shihatsu1.gainpath" ]
  [ "$RECORDED_AUTH_SHA256" = "abc123def456" ]
}
run_case "install record round trip" case_record

# Case 7: xtool auth status hash never prints plain text, rejects logged out / empty / error
case_auth_hash() {
  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  printf 'Logged in.\n- Apple ID: %s\n- Team ID: %s\n- Token expiry: %s\n' "secret-user@example.com" "ABCDE12345" "${FAKE_EXPIRY:-2027/12/28, 22:13}"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xtool"
  local h
  h="$(read_xtool_auth_hash)"
  [[ "$h" =~ ^[0-9a-f]{64}$ ]]
  # A new sign-in changes only the token expiry; the account is still the same.
  [ "$(FAKE_EXPIRY="2028/01/05, 09:00" read_xtool_auth_hash)" = "$h" ]
  if printf '%s' "$h" | grep -qi "secret-user"; then
    echo "plain text leaked into hash" >&2; return 1
  fi

  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
echo "Not logged in"
exit 0
EOF
  chmod +x "$FAKE_BIN/xtool"
  if read_xtool_auth_hash >/dev/null 2>&1; then
    echo "expected failure when logged out" >&2; return 1
  fi

  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
  chmod +x "$FAKE_BIN/xtool"
  if read_xtool_auth_hash >/dev/null 2>&1; then
    echo "expected failure when xtool auth status exits non-zero" >&2; return 1
  fi
}
run_case "read_xtool_auth_hash hashes account and rejects logged out/error" case_auth_hash

# Case 8: check_signing_account blocks missing hash, mismatched hash, and logged-out state on existing install
case_signing_account_guard() {
  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  printf 'Logged in.\n- Apple ID: %s\n- Team ID: %s\n- Token expiry: %s\n' "account-a@example.com" "TEAMA00000" "${FAKE_EXPIRY:-2027/12/28, 22:13}"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xtool"
  local expected_hash out
  expected_hash="$(read_xtool_auth_hash)"

  # First install (installed_count=0): allowed when logged in, records CURRENT_AUTH_SHA256
  RECORDED_AUTH_SHA256=""
  CURRENT_AUTH_SHA256=""
  check_signing_account 0
  [ "$CURRENT_AUTH_SHA256" = "$expected_hash" ]

  # Existing install with missing AUTH_SHA256 -> STOP
  RECORDED_AUTH_SHA256=""
  if out="$(check_signing_account 1 2>&1)"; then
    echo "expected failure when AUTH_SHA256 is missing" >&2; return 1
  fi
  if printf '%s' "$out" | grep -qi "account-a"; then
    echo "plain text leaked in error output" >&2; return 1
  fi

  # Existing install with mismatched AUTH_SHA256 -> STOP
  RECORDED_AUTH_SHA256="0000000000000000000000000000000000000000000000000000000000000000"
  if out="$(check_signing_account 1 2>&1)"; then
    echo "expected failure when AUTH_SHA256 differs" >&2; return 1
  fi
  if printf '%s' "$out" | grep -qi "account-a"; then
    echo "plain text leaked in mismatch error" >&2; return 1
  fi

  # Existing install with matching AUTH_SHA256 -> PASS
  RECORDED_AUTH_SHA256="$expected_hash"
  check_signing_account 1

  # Existing install when xtool is logged out -> STOP
  cat > "$FAKE_BIN/xtool" <<'EOF'
#!/usr/bin/env bash
echo "Not logged in"
exit 0
EOF
  chmod +x "$FAKE_BIN/xtool"
  if check_signing_account 1 >/dev/null 2>&1; then
    echo "expected failure when logged out on existing install" >&2; return 1
  fi
}
run_case "check_signing_account guards missing, mismatched, and logged-out states" case_signing_account_guard

# --- Watch build & watch-install tests (fake xcodebuild/codesign/devicectl) ---

# Case 9: extract_team_from_bundle_id
case_extract_team() {
  local team
  team="$(extract_team_from_bundle_id "XTL-VQ6DNFCKAT.io.github.shihatsu1.gainpath")"
  [ "$team" = "VQ6DNFCKAT" ]
  if extract_team_from_bundle_id "io.github.shihatsu1.gainpath" >/dev/null 2>&1; then
    echo "should fail without XTL-<TEAM> prefix" >&2; return 1
  fi
  if extract_team_from_bundle_id "XTL-VQ6DNFCKAT.io.github.shihatsu1.gainpath.clone" >/dev/null 2>&1; then
    echo "should fail on suffix lookalike" >&2; return 1
  fi
}
run_case "extract_team_from_bundle_id parses exact XTL-<TEAM> prefix" case_extract_team

# Case 10: resolve_watch_install_preflight STOP cases
setup_fake_devicectl_watch() {
  rm -f "$FAKE_BIN/ideviceinstaller"
  cat > "$FAKE_BIN/xcrun" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = "devicectl" ] && [ "${2:-}" = "--help" ]; then
  exit 0
fi
if [ "${1:-}" = "devicectl" ] && [ "${2:-}" = "list" ] && [ "${3:-}" = "devices" ]; then
  printf '%s\n' "${FAKE_DEVICES:-}"
  exit 0
fi
if [ "${1:-}" = "devicectl" ] && [ "${2:-}" = "device" ] && [ "${3:-}" = "info" ] && [ "${4:-}" = "apps" ]; then
  printf '%s\n' "${FAKE_APPS:-}"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xcrun"
}

case_watch_preflight_stops() {
  setup_fake_devicectl_watch
  export FAKE_DEVICES="" FAKE_APPS="" # the fake xcrun is a child process
  local dev1="00008110-001A2B3C4D5E001E"
  local dev2="00008110-001A2B3C4D5E002F"
  local watch1="11112222-3333-4444-5555-666677778888"
  local id1="XTL-TEAM123456.io.github.shihatsu1.gainpath"

  # 0 iPhones -> STOP
  FAKE_DEVICES="Apple Watch ($watch1)"
  FAKE_APPS="$id1"
  write_install_record "$dev1" "$id1" "hash1"
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP with 0 iPhones" >&2; return 1
  fi

  # 2 iPhones -> STOP
  FAKE_DEVICES=$'My iPhone (00008110-001A2B3C4D5E001E)\nSecond iPhone (00008110-001A2B3C4D5E002F)'
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP with 2 iPhones" >&2; return 1
  fi

  # Device differs from record -> STOP
  FAKE_DEVICES="Other iPhone ($dev2)"
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP when device differs from record" >&2; return 1
  fi

  # 0 GainPath apps installed -> STOP
  FAKE_DEVICES="My iPhone ($dev1)"
  FAKE_APPS="com.apple.mobilesafari Safari"
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP with 0 GainPath apps" >&2; return 1
  fi

  # >1 GainPath apps installed -> STOP
  FAKE_APPS=$'GainPath XTL-TEAM123456.io.github.shihatsu1.gainpath\nGainPath io.github.shihatsu1.gainpath'
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP with 2 GainPath apps" >&2; return 1
  fi

  # Installed ID differs from record -> STOP
  FAKE_APPS="GainPath XTL-OTHERTEAM1.io.github.shihatsu1.gainpath"
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP when installed ID differs from record" >&2; return 1
  fi

  # Team cannot be determined -> STOP
  FAKE_APPS="GainPath io.github.shihatsu1.gainpath"
  write_install_record "$dev1" "io.github.shihatsu1.gainpath" "hash1"
  if resolve_watch_install_preflight >/dev/null 2>&1; then
    echo "expected STOP when team ID cannot be determined" >&2; return 1
  fi

  # Happy path (paired watch ignored when picking iPhone)
  FAKE_DEVICES=$'My iPhone (00008110-001A2B3C4D5E001E)\nApple Watch Ultra (11112222-3333-4444-5555-666677778888)'
  FAKE_APPS="GainPath $id1"
  write_install_record "$dev1" "$id1" "hash1"
  resolve_watch_install_preflight
  [ "$DEVICE_ID" = "$dev1" ]
  [ "$INSTALLED_BUNDLE_ID" = "$id1" ]
  [ "$TEAM_ID" = "TEAM123456" ]
  [ "$RECORDED_AUTH_SHA256" = "hash1" ]
}
run_case "resolve_watch_install_preflight enforces every pre-build STOP" case_watch_preflight_stops

# Case 11: verify_watch_signed_bundle STOP cases (fake codesign)
make_fake_codesign() {
  cat > "$FAKE_BIN/codesign" <<'EOF'
#!/usr/bin/env bash
target="${@: -1}"
is_watch=0
case "$target" in
  *GainPathWatch.app*) is_watch=1 ;;
esac
if [ "${1:-}" = "-dv" ]; then
  if [ "$is_watch" -eq 1 ]; then
    echo "TeamIdentifier=${FAKE_WATCH_TEAM:-TEAM123456}"
  else
    echo "TeamIdentifier=${FAKE_PHONE_TEAM:-TEAM123456}"
  fi
  exit 0
fi
if [ "${1:-}" = "-d" ] && [ "${2:-}" = "--entitlements" ]; then
  if [ "$is_watch" -eq 1 ]; then
    app_id="${FAKE_WATCH_APPID:-TEAM123456.XTL-TEAM123456.io.github.shihatsu1.gainpath.watchkitapp}"
    hk="${FAKE_WATCH_HK:-true}"
  else
    app_id="${FAKE_PHONE_APPID:-TEAM123456.XTL-TEAM123456.io.github.shihatsu1.gainpath}"
    hk="${FAKE_PHONE_HK:-true}"
  fi
  printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>'
  printf '<key>application-identifier</key><string>%s</string>' "$app_id"
  if [ "$hk" = "true" ]; then
    printf '<key>com.apple.developer.healthkit</key><true/>'
  fi
  printf '</dict></plist>\n'
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/codesign"
}

case_watch_signed_stops() {
  make_fake_codesign
  local phone_app="$TMP_DIR/SignedGainPath.app"
  local watch_app="$phone_app/Watch/GainPathWatch.app"
  mkdir -p "$watch_app"
  local id1="XTL-TEAM123456.io.github.shihatsu1.gainpath"

  # Phone team mismatch -> STOP
  if FAKE_PHONE_TEAM="WRONGTEAM1" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP on phone team mismatch" >&2; return 1
  fi
  # Watch team mismatch -> STOP
  if FAKE_WATCH_TEAM="WRONGTEAM1" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP on watch team mismatch" >&2; return 1
  fi
  # Phone application-identifier mismatch -> STOP
  if FAKE_PHONE_APPID="TEAM123456.io.github.shihatsu1.gainpath" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP on phone app-id mismatch" >&2; return 1
  fi
  # Watch application-identifier mismatch -> STOP
  if FAKE_WATCH_APPID="TEAM123456.XTL-TEAM123456.io.github.shihatsu1.gainpath.other" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP on watch app-id mismatch" >&2; return 1
  fi
  # Missing healthkit on phone -> STOP
  if FAKE_PHONE_HK="false" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP when phone healthkit missing" >&2; return 1
  fi
  # Missing healthkit on watch -> STOP
  if FAKE_WATCH_HK="false" verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1" >/dev/null 2>&1; then
    echo "expected STOP when watch healthkit missing" >&2; return 1
  fi
  # Valid signed pair -> PASS
  verify_watch_signed_bundle "$phone_app" "$watch_app" "TEAM123456" "$id1"
}
run_case "verify_watch_signed_bundle enforces team, app-id, and healthkit checks" case_watch_signed_stops

# Case 12: watch-install without GP_CONFIRM_INSTALL=yes stops with "ready, not installed"
case_watch_ready_not_installed() {
  local stage="$TMP_DIR/watch-stage"
  local install_calls="$TMP_DIR/devicectl-install.log"
  local dev1="00008110-001A2B3C4D5E001E"
  local id1="XTL-TEAM123456.io.github.shihatsu1.gainpath"
  mkdir -p "$stage"
  touch "$stage/.gainpath-ios-build-sentinel"
  printf 'DEVICE_ID=%s\nBUNDLE_ID=%s\nAUTH_SHA256=keepme123\n' "$dev1" "$id1" > "$stage/.gainpath-install-record"

  make_fake_codesign
  cat > "$FAKE_BIN/xcrun" <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = "devicectl" ] && [ "\${2:-}" = "--help" ]; then exit 0; fi
if [ "\${1:-}" = "devicectl" ] && [ "\${2:-}" = "list" ] && [ "\${3:-}" = "devices" ]; then
  echo "My iPhone ($dev1)"
  exit 0
fi
if [ "\${1:-}" = "devicectl" ] && [ "\${2:-}" = "device" ] && [ "\${3:-}" = "info" ] && [ "\${4:-}" = "apps" ]; then
  echo "GainPath $id1"
  exit 0
fi
if [ "\${1:-}" = "devicectl" ] && [ "\${2:-}" = "device" ] && [ "\${3:-}" = "install" ]; then
  echo "\$*" >> "$install_calls"
  exit 0
fi
exit 1
EOF
  chmod +x "$FAKE_BIN/xcrun"

  cat > "$FAKE_BIN/xcodebuild" <<'EOF'
#!/usr/bin/env bash
dd="" mv="" bv="" bid=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -derivedDataPath) dd="$2"; shift 2 ;;
    MARKETING_VERSION=*) mv="${1#*=}"; shift ;;
    CURRENT_PROJECT_VERSION=*) bv="${1#*=}"; shift ;;
    GP_BUNDLE_ID=*) bid="${1#*=}"; shift ;;
    *) shift ;;
  esac
done
stage_dir="$(dirname "$dd")"
app="$dd/Build/Products/Release-iphoneos/GainPath.app"
wapp="$app/Watch/GainPathWatch.app"
mkdir -p "$wapp"
cp -R "$stage_dir/www" "$app/www"
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$bid</string>
  <key>CFBundleShortVersionString</key><string>$mv</string>
  <key>CFBundleVersion</key><string>$bv</string>
</dict></plist>
PLIST
cat > "$wapp/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${bid}.watchkitapp</string>
  <key>WKCompanionAppBundleIdentifier</key><string>$bid</string>
  <key>CFBundleShortVersionString</key><string>$mv</string>
  <key>CFBundleVersion</key><string>$bv</string>
  <key>WKBackgroundModes</key><array><string>workout-processing</string></array>
  <key>NSHealthShareUsageDescription</key><string>Share</string>
  <key>NSHealthUpdateUsageDescription</key><string>Update</string>
</dict></plist>
PLIST
exit 0
EOF
  chmod +x "$FAKE_BIN/xcodebuild"

  local out
  out="$(GP_IOS_BUILD="$stage" GP_CONFIRM_INSTALL="" bash "$INSTALL_SH" watch-install)"
  printf '%s\n' "$out" | grep -q "ready, not installed"
  if [ -f "$install_calls" ]; then
    echo "devicectl device install was called without GP_CONFIRM_INSTALL=yes" >&2
    return 1
  fi
}
run_case "watch-install stops with 'ready, not installed' without GP_CONFIRM_INSTALL=yes" case_watch_ready_not_installed

echo "ALL INSTALL SCRIPT CHECKS PASSED"
