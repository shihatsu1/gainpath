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

Optional and off by default (`Settings → Apple Health`). When enabled and authorized, GainPath writes finished workouts to Apple Health as `traditionalStrengthTraining` (`.indoor`) with only start and end times and sync metadata (`HKMetadataKeySyncIdentifier`, `HKMetadataKeySyncVersion`, `HKMetadataKeyWorkoutBrandName`). It never requests read access and never writes calories, distance or heart-rate samples.

Pending saves are queued atomically in `Application Support/GainPath/health-queue.json` with `completeUntilFirstUserAuthentication` file protection and flushed one at a time on enqueue, launch and app activation. The last 500 saved `cid` values are kept to prevent duplicate saves. Turning the switch off drops pending entries while leaving already saved workouts in Health. Reset clears the queue and saved `cid` list.
