# GainPath iOS Shell

A thin native iOS 17+ wrapper built with `xtool 1.27.0` (SwiftPM, no Xcode project) that serves the bundled GainPath web app inside a `WKWebView` with native sharing, haptics, wake lock, rest notifications, and automatic local backups.

## Frozen Values

Do **not** change these — existing user data in the app container is bound to them:

- **Bundle ID:** `io.github.shihatsu1.gainpath`
- **Product:** `GainPath`
- **App URL:** `gainpath://app/index.html`
- **Web data store:** `WKWebsiteDataStore.default()`

## Build & Install

```bash
# Stage, build release .app, and verify bundle contents (no phone needed)
bash ios/install.sh build

# Build and install over the existing app on a connected iPhone
bash ios/install.sh install
```

By default, staging happens on the internal disk at `~/Projects/GainPath-ios-build` (override with `GP_IOS_BUILD`). The script refuses paths under `/Volumes` and refuses to clean any non-empty directory that lacks its sentinel file.

## iPhone + Watch Build

`ios/GainPath.xcodeproj` builds the iPhone app (`GainPath`, iOS 17.0) with the embedded Apple Watch app (`GainPathWatch`, watchOS 10.0) in one project. Bundle IDs come from `GP_BUNDLE_ID` in `ios/WatchConfig/GainPath.xcconfig` (default `io.github.shihatsu1.gainpath`; watch is `<GP_BUNDLE_ID>.watchkitapp`).

```bash
# Unsigned Release build of iPhone + Watch (checks both bundles)
bash ios/install.sh watch-build

# Signed build using the exact installed bundle ID and preflight checks (dry run)
bash ios/install.sh watch-install

# Same, after reviewing what will be installed
GP_CONFIRM_INSTALL=yes bash ios/install.sh watch-install

# Unsigned watch App Store preflight checks (no GPPersonalBuild)
bash ios/install.sh watch-store-check
```

`watch-install` reads the connected iPhone and installed GainPath app before building, verifies team ID, `application-identifier`, and `com.apple.developer.healthkit` in both signed apps before writing to any device, never uninstalls anything, and preserves `AUTH_SHA256` in `.gainpath-install-record`. If a paired Apple Watch is listed by `devicectl`, it also attempts to install `GainPathWatch.app` directly (a failure there is only a warning; iOS can deliver it later).

The watch app supports sets, timed holds (count-up timer persisted across restarts with best-time haptic), first-time weight prompts, machine empty weights, rests, ratings, and finishing while the iPhone is locked (protocol v2).

## Weekly Reinstall

With a free Apple personal signing profile, iOS stops opening the app after 7 days. GainPath refreshes a local reminder notification 24 hours before `ExpirationDate` in `embedded.mobileprovision` (when notification permission has already been granted, and immediately after permission is first granted).

To renew: connect the iPhone to your Mac and run `bash ios/install.sh install`.

## Never Delete the App

Always install **over** the existing app. Deleting/uninstalling GainPath removes all data inside the app container (`localStorage`, IndexedDB, progress photos, and automatic backups).

## Where Backups Are

Automatic backups are written by `BackupStore` to the app's `Documents/Automatic Backups/` folder (visible in the iPhone Files app because `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` are enabled). This folder is intentionally **included** in normal iPhone/iCloud device backups and uses `completeUntilFirstUserAuthentication` file protection.

Only regular, non-symlink files matching these exact patterns are managed:

- `gainpath-latest.json` — most recent valid backup
- `gainpath-YYYY-MM-DD.json` — one daily snapshot per day (newest 14 days kept)
- `gainpath-kept-<UTC timestamp>-<count>.json` — protected copies created before `latest` or today's file is overwritten with fewer workouts (newest 5 **plus** the one with the most workouts are kept)

A confirmed Reset inside the app advances the store generation, deletes these managed backups, clears the Apple Health queue, and cancels pending notifications only after the web app's own reset succeeds. If deletion fails, a marker file prevents older backups from being offered for recovery and deletion is retried on the next launch.

## Apple Health

Optional and off by default (`Settings → Apple Health`). When enabled and authorized, GainPath writes finished workouts to Apple Health as `traditionalStrengthTraining` (`.indoor`) with start and end times and sync metadata (`HKMetadataKeySyncIdentifier`, `HKMetadataKeySyncVersion`, `HKMetadataKeyWorkoutBrandName`). With your permission, GainPath reads `heartRate` and `activeEnergyBurned` samples recorded for that workout's `start..end` period to link them via `HKWorkoutBuilder.addSamples` (using the watch app's measured finish kcal only when Health has no energy sample for that period) and to show them live on the summary and session screens. These numbers stay on the iPhone and are never stored by GainPath. GainPath never writes estimates or distance samples.

Pending saves are queued atomically in `Application Support/GainPath/health-queue.json` with `completeUntilFirstUserAuthentication` file protection and flushed one at a time on enqueue, launch and app activation. The last 500 saved `cid` values are kept to prevent duplicate saves. Turning the switch off drops pending entries while leaving already saved workouts in Health. Reset clears the queue and saved `cid` list.
