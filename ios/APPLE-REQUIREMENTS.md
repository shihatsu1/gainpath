# Apple requirements for the GainPath iPhone app

Checked against Apple's App Review Guidelines (last updated October 16, 2026), Human Interface Guidelines and "Upcoming
requirements" page on 2026-12-28; guidelines date and upcoming requirements re-checked 2026-12-29 (unchanged). Re-read all three before any submission. Meeting this list does not guarantee approval: App Review decides.
Status is one of: todo, done (with the test or file that proves it), store only.

## Applies now
| Rule | What the app must do | Status |
|---|---|---|
| 2.1 completeness | no crash, placeholder, dead link or dead button; tested on a real iPhone | check on phone |
| 2.3.10 other platforms | no Android, web-install, "Add to Home Screen" or "native app is coming" text in the iPhone app | done (`isNative()` in `js/boot.js`, `js/i18n.js`, `js/data-safety.js`, `js/settings.js`, `ios/install.sh store-check`, `scripts/test_ios_bridge.mjs`) |
| 2.5.1 public APIs | only public, current APIs; no deprecated calls | done (Swift audit clean; `registerForTraitChanges` iOS 17+; type-checked with `-swift-version 6`) |
| 2.5.1 HealthKit purpose | HealthKit is used only to save finished workouts the user opted to record | check on phone (`HealthStore.swift`, `ios/App.entitlements`, `NSHealthUpdateUsageDescription`) |
| 2.5.2 self-contained | all code is in the bundle; nothing executable is downloaded | done (`SchemeHandler.swift`, `vendor/`, `fonts/`, `ios/install.sh`) |
| 2.5.4 background | background work only to finish a save, plus local notifications | done (`BackupStore.swift`, `NotificationManager.swift`) |
| 2.5.9 system behaviour | the silent switch and volume work normally; links are not blocked | check on phone |
| 2.5.14 camera | iOS shows its own camera screen; nothing is recorded otherwise | check on phone |
| 2.5.15 files | restore opens the Files picker, including iCloud Drive | check on phone |
| 2.5.19 hidden features | none; web inspection only in the personal build | done (`GPPersonalBuild` check in `WebViewController.swift`, `ios/install.sh store-check`) |
| 4.1, 5.2 originality | own name, icon, pictures and game; no other brand in app text; licences of fonts, icons and libraries shown | done (`#s-setlicences` holds the original licence texts); a review of Plate Stack, pictures and names for originality is store only |
| 4.2 more than a website | works offline, local notifications, haptics, share sheet, Files, automatic backup | check on phone |
| 4.5.4 notifications | optional, asked in context, no promotion, no personal data on the lock screen | done (in-page pre-prompt in `ios/bridge-end.js`, `NotificationManager.swift` does not auto-prompt, generic rest copy only; verify lock screen on phone) |
| 5.1.1(i) privacy policy | easy to reach inside the app, true for the iPhone app, says what is kept, sent and how to delete it | todo (owner must confirm retention) |
| 5.1.1(ii), 5.1.2(i) consent | nothing is sent without a clear action; analytics off; each form says what it sends and to whom | done (`analyticsOn()` false in native, `fb_privacy_note` above Send button in `index.html`, `js/i18n.js`) |
| 5.1.1(iii) minimum access | out-of-process photo picker; add-only Photos access; feedback sends only what the user typed | done (`NSPhotoLibraryUsageDescription` removed from `ios/Info.plist`, feedback payload trimmed in `js/data-safety.js`) |
| 5.1.1(iv) refusal | everything else works if camera, Photos or notifications are refused | check on phone |
| 5.1.1(v) personal details | the name is optional; sex and body weight are asked because the calculations use them, and the app says so | done (`js/onboarding.js`, `js/history.js`, `js/climb.js`, `index.html`, `js/i18n.js`) |
| 5.1.3 health data | workout data is never used for ads or marketing, never written to iCloud by GainPath, and no false/estimated health data is written (measured heart rate and active energy are read live and never stored by GainPath; existing Health samples are linked when authorized, and watch finish kcal is written only when Health has no energy sample for that period) | check on phone (`HealthStore.swift`, `ios/App.entitlements`, `privacy.html` §5; iPhone device backup disclosure remains store decision) |
| 1.4.1, 1.4.5 safety | no medical claims; a plain safety note and "check with a doctor" | done (`safety_title`/`safety_body` in `#s-setprivacy` and `safety_ob_line` in onboarding step 3) |
| 1.5 contact | a way to reach the developer in the app | done (Settings → Send feedback) |
| HIG buttons | 44x44 pt touch areas | done (`npm run test:a11y`: 44pt crawl, Chromium + WebKit) |
| HIG text and contrast | text can be enlarged, ideally to 200 percent; 4.5:1 for normal text; VoiceOver names; Reduce Motion | check on phone (200 percent text and contrast pass `npm run test:a11y` in Chromium + WebKit; VoiceOver is left) |
| HIG layout | safe areas, home indicator, keyboard, launch screen, no sideways scroll | check on phone (safe areas and no sideways scroll pass `npm run test:a11y`; keyboard and launch screen are left) |
| Privacy manifest | `PrivacyInfo.xcprivacy` at the bundle root, no tracking, only APIs really used, with approved reasons | done (`ios/PrivacyInfo.xcprivacy`, `ios/xtool.yml`, verified in `ios/install.sh store-check`) |
| Build | current SDK (Xcode 26 or later is required; we use 27), 1024 px icon with no transparency, version and build number | done (`ios/install.sh store-check`: SDK 27.3, icon, version; needs rerunning on a store build) |

## Checked with five outside tools (2026-12-29, version 2.17.0)
| Tool | Result |
|---|---|
| Apple Design skill | findings fixed in commit 4ed1689; the app's own look (dark, lime, capital titles) kept on purpose |
| SwiftUI Pro 2.0.0 | findings fixed in commit a71d694; advice that needs newer than iOS 17 or watchOS 10 skipped |
| Greenlight 0.2.0 (offline) | no critical or high finding; the app size (over 200 MB) is real, its launch screen and tracking notes are false alarms |
| Mobile Build | clean simulator build; one full iPhone workout on iOS 27.3: setup, Health permission, sets, ratings, 3D view, hold, forced restart, finish, exactly one workout in Health |
| App Store Screenshots | English draft in Apple's sizes, outside the repo; waiting for the owner's opinion |

Not proven on a simulator: the iPhone and watch talking to each other (Apple's connection service crashed there twice). It needs the real devices.

## Store only (needs the paid Apple Developer Program, not done)
Developer account and agreements; final signing (xtool adds a prefix to the bundle ID, so the store build is a separate app and
data moves by backup file); App Store icons in an asset catalog; privacy "nutrition label"; age rating; support and privacy URLs; screenshots
and review notes; export compliance; EU trader status; a review of Plate Stack and the exercise names and pictures for
originality; whether the store build should also support iPad (guideline 2.4.1 asks for it when possible).
