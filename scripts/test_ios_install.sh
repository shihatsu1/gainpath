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

echo "ALL INSTALL SCRIPT CHECKS PASSED"
