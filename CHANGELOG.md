# Changelog

All notable changes to GainPath will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [2.17.2] - 2026-12-30

### Fixed
- PRs > Badges fits one screen at 375x667 (iPhone SE size) even when a badge name wraps to three lines: on screens up to 700 px high, badge pictures are 56 px wide instead of 64. On GitHub's Linux machine "Five Thousand Sets" wrapped to three lines and the page was 12 px too tall. `test:a11y` now repeats the badge screens with wider text.

### Tooling
- GitHub's precheck runs every suite after a failure (`npm run precheck -- --keep-going`), still ends red, and may take 60 minutes. The local precheck still stops at the first failure.
- `test:data` waits for the one-time upgrade before it compares storage (it failed on GitHub's slower machine; a test race, not an app fault).
- `ios/install.sh watch-install` no longer picks a simulated Apple Watch.

## [2.17.1] - 2026-12-30

In short: a timed hold logs itself at zero and goes to rest; stopping early pauses it, with Continue, Log (press for 3 seconds) and Reset; Pause now also freezes a running hold and the rest. The other entries are about the iPhone and Apple Watch app, which is not public yet.

- Apple Watch: a paused hold shows Log and Reset above Continue. watchOS takes a long press at the bottom edge for its own gesture, so the 3-second press failed there.

- iPhone and Watch app: own version number, now 0.17.0 (`ios/VERSION`); its first public release will be 1.0.0. The web app keeps its number.

### Fixed
- **T13 review fixes (holds, replay, restore, finish, watch polling):**
  - `js/watch.js` `holdStart` no longer completes immediately against `Date.now()` during batch replay; the full batch replays at tap times first (each command only completes a running hold if its own `at` is past the deadline via `watchAdvanceHold()`), then `watchDrain()` checks any surviving running hold against `Date.now()`. `restoreInProgress()` defers expired-hold completion while `watchOn() && !WATCH_READY` so queued watch commands run first.
  - Added `holdId` attempt identity across `js/state.js`/`js/storage.js`/`js/workout.js`/`js/watch.js` (with `ST.endedHoldIds`, last 20 ids saved in `gp_wip`) and `ios/Shared/WatchModel.swift`/`WatchFlow.swift`/`WatchStore.swift` (`WatchHoldTimer`, `WatchState`, `WatchCommand`). Mismatched `holdId` on hold controls or hold-logs is ignored (confirmed, no effect); late commands cannot revive an ended/reset attempt; manual logs and older commands without `holdId` keep existing behaviour.
  - `ios/Watch/WatchStore.swift` and `ContentView.swift` now overlay the predicted `viewState` (`WatchFlow.effectiveHold()`) onto the local hold timer for display, countdown scheduling, and deadline re-check right before `autoStopHold()` enqueues the log, so unconfirmed workout pause/resume shifts apply everywhere.
  - `js/storage.js` `restoreInProgress()` keeps the screen produced when a hold completes during restore instead of overwriting it with the saved `woScreen` (open editors still restore).
  - `js/ui-core.js` `applyWoResume()` accepts `{deferRest:true}` so `add` (+15 s), `skip`, and `log` on a paused workout resume at tap time without calling `endRest()` against `Date.now()` before applying the command.
  - `WatchFlow.screen()` shows the active `holdSet` item and set before `nextUndoneSet`.
  - `ios/Watch/WatchOutbox.swift` adds `updateHoldAndEnqueueCommand()` so hold timer updates and their commands save in ONE atomic file write; on failure, the old timer and controls stay intact and `"Not saved. Try again."` is shown.
  - `js/workout.js` `finishWoCore()` clears `ST.restEnd`, `ST.restInfo`, `ST.restExpired` (and any hold) so native rest notifications cancel when finishing during a rest.
  - `WatchStartMachine` now tracks `inFlightStart` instead of blocking automatic `days` polling whenever `phase` is `.starting`, so lost workout states after `.started` recover via automatic polling (at most every 2 s) while sending nothing while the start request itself is in flight.
  - Updated failing tests: `scripts/test_units.mjs` now loads `holdTotalHeldMs` alongside `holdRemainingSecs` with held/paused cases; `scripts/test_watch.mjs` uses real screen id `'home'` instead of `'cal'` plus T13 regression tests; `scripts/test_ios_watch.sh` updates the hold-reconcile test to the T12 rule (with pending overlay vs confirmed nil) plus T13 Swift tests.

### Changed
- **Paused hold `Log {time}` requires a 3-second press (web, iPhone, Apple Watch) and watch hold controls unlock 0.35 s after a phase change.** Pressing and holding fills the button left to right in lime (45% opacity, readable text); releasing early or sliding off (>24 px) cancels without logging and shows `Hold 3 s` (`3秒長押し` / `3초 누르기`) for 1.5 s without shifting width. Completing the press vibrates/haptics once, logs the held seconds once (only if the same `HOLD_ID` is still paused), and blocks any trailing click from hitting the rest screen. Keyboard Enter/Space and VoiceOver `.accessibilityAction` log immediately; `aria_hold_log` now announces the 3-second press. `armWoDefer` keeps the button alive during a press; leaving the screen, Continue, Reset, or a watch hold change cancels it. On Apple Watch, `PressToLogButton` uses `.onLongPressGesture(minimumDuration: 3.0, maximumDistance: 24)` guarded by `DragOwner`/`SwipeGuard`, and `HoldEntryView` unlocks `actionLocked` 0.35 s after `holdPhase` changes (2 s fallback when nothing changes, 0.7 s on first appear).
- **Stopping a timed hold early pauses it with three choices (web, iPhone, Apple Watch).** The button on a running hold is now labeled Pause (en/ja/ko) and freezes only the countdown while the workout clock keeps running, replacing the running controls in place with Continue (primary), Log {time} (hidden at 0 s held), and Reset (back to full target, nothing logged). Paused holds store `holdItemU`/`holdSetU`/`holdTarget`/`holdHeldMs`/`holdPaused` in `gp_wip` (old saves still load) and sync via `holdPaused`/`holdHeldMs` state fields and `holdPause`/`holdResume`/`holdReset` commands (applied once with tap time, out-of-date commands ignored, offline taps in order; native hold-end and predicted rest-end notifications cancel on pause/reset and reschedule on continue). Workout Pause/Resume freezes and continues a running hold but leaves a self-paused hold paused. Leaving an exercise with a paused hold still fills in real held seconds without logging; finish/cancel clears it.
- **T11 review fixes:** `WatchFlow.reconcileHold()` keeps a running or paused local hold against a state with no `holdSet` only while its `holdStart`/`holdResume`/`holdPause` command is still in `overlay` (otherwise iPhone state wins; idle target choices stay). `holdStart`/`holdResume` on iPhone while on `rest`, `exfeel`, or `fsw` now switches to `#s-wo` (never over Days/Settings/editors). Extracted `nextAfterSet()` in `js/workout.js` so `supersetAdvance()` and `completeRunningHold()` share one superset rule. Watch shows the "not saved" error when saving `holdPause`/`holdResume`/`holdReset`/`holdStop` fails. Fixed `scripts/test_ios_watch.sh` polling test to pass `minAutoDaysIntervalMs: 0` while keeping the real 2 s minimum enforced.
- **Timed holds auto-log at zero and share one countdown across iPhone and Apple Watch.** Reaching zero on either device signals, logs the set with `r = target` via one idempotent `completeRunningHold()` helper (never toggling a done set via `dset()`), and starts rest from `HOLD_START + target` (late unlock shows remaining rest or advances quietly without a second alarm; editing a day/session is never interrupted). Removed holds from `watchBlock()` and added `holdSet`/`holdStart`/`holdTarget` state fields plus `holdStart`/`holdStop` commands; `WatchFlow.reconcileHold()` keeps and syncs the same running hold from the iPhone and protects pending `holdStart` commands from older states. Native iPhone schedules both hold-end and predicted rest-end notifications when a hold starts and cancels/reschedules both on stop, pause, resume, cancel, un-log, and finish.
- **Pause now freezes the workout clock, running hold, and running rest on both devices** (plus Plate Stack on the rest screen). Resume shifts `ST.t0`/`startedAt`, `HOLD_START`/`holdStart`, `restStart`, and `restEnd` forward by the paused duration; logging a set, skip, +15 s, or starting a hold while paused resumes first at that tap's time. Native notifications are cancelled while paused and rescheduled on resume.
- **Apple Watch: confirmation before starting a day.** Tapping a day opens a compact confirmation screen (day name, exercise count, Start, Back) that fits 41 mm without scrolling or ellipsis; only Start sends `startDay` with that tap's timestamp.

### Fixed
- **Apple Watch: stopped the `days` request storm.** `WatchStartMachine` now tracks `hasWorkout` (sending no `days` requests while a workout state is shown), allows at most one `days` request in flight, and enforces at least 2 s between automatic requests (Retry taps may still ask at once).
- iPhone app: it could close by itself when it opened, when the watch app opened, or when the connection to the watch came back. The callback for a failed watch message ran on a background queue while Swift expected the main one. The same kind of callback on the watch is fixed too, and a failed live message no longer causes a needless resend.

## [2.17.0] - 2026-12-30

### Added
- **Apple Watch: workout controls one swipe away (`pause`, `resume`, `finish`, `cancel`).** While a workout runs, the watch screens sit inside a horizontally paged `TabView` (`controls | workout | controls`, starting on the workout) so swiping either left or right opens Controls without resetting drum values (horizontal drags pass through to the pager; vertical drags roll the drum). Controls shows the live elapsed time (frozen in lime when paused), the logged/total set count (or "Paused"), a 74 pt lime Pause/Resume button (with `.stop`/`.start` haptic and `HKWorkoutSession` pause/resume), a 50 pt Cancel button (full-screen confirmation with lost-set count, red "Cancel workout" button, and lime "Keep training" bar; `.failure` haptic only after confirming), and a 50 pt Finish button (opens `OverallRatingView` with a Back chevron; disabled with 0 sets logged). Protocol v2 adds optional `paused`, `pausedAt`, `pausedMs` state fields and `pause`, `resume`, `cancel` commands using tap time `at` (no-ops when already in state, rest keeps running while paused, sets can still be logged while paused). `cancel` calls `doCancelWorkout()` (closes the iPhone cancel sheet if open, never touches history, works while overall rating is pending, and turns later commands for that `wid` into `stale`); `ended {how:"cancelled"}` removes all commands for that `wid` from the watch outbox and overlay, with a 20 s recovery if the iPhone still reports that `wid` running. Added en/ja/ko strings, `scripts/test_watch.mjs` tests and `pause_resume`/`cancel` fixtures, `scripts/test_ios_watch.sh` tests, and spec updates.
- **First-run setup weight is now treated as a starting guess, and Profile shows all synced body measurements with origin and date.** `obFinish()` saves the setup weight with `src.w='setup'`, and pure helper `isSetupWeight(bw,e)` in `js/math.js` also recognises a legacy single non-Health entry with no `src.w` or `at.w`. `latestBWEntry()` / `latestBWField()`, `curBW()`, `syncBW()`, `bwAt()`, `recomputeBadges()`, Climb charts and `applyHealthBodyDelta()` skip setup weights once any real Health or logged weight exists (regardless of date), while Climb's list still shows them as deletable. `collectBodyPushes()` never pushes setup weights or calculated BMI derived from them, and `ownSamples` leaves existing setup entries unchanged. Typing a weight in Profile or logging one replaces `'setup'` with `'me'`. Profile now shows localized origin lines under Weight, Height and Body fat (`Apple Health, …`, `You, …`, `Calculated, …`, `From setup`), read-only Lean mass / BMI / Waist rows when present, and a 44 px link to Climb → Body. Opening Profile or Settings → Apple Health on iPhone with sync on triggers `healthBodySync('open')`, and the Health status line shows "Reading your measurements" during the first sync and "{n} days read from Apple Health" afterwards. Added en/ja/ko strings and tests in `test:units`, `test:data`, `test:a11y` and `test:i18n`.
- **iPhone app: two-way body measurements sync with Apple Health.** Settings → Apple Health adds a separate switch, **Sync body measurements** (off by default, iPhone app only), for weight, body fat %, BMI, lean mass, waist and height (`HealthBodyCore.swift`, `HealthBodyStore.swift`, `gpHealth` actions). Sync runs on switching on, launch, coming to the front, edits and while open via `HKObserverQuery` + paged `HKAnchoredObjectQuery` (no background delivery). Per-field source/time/uuid tracking prevents echo loops, respects existing user entries without timestamps, handles deletions both ways with tombstones, keeps a persistent atomic queue for failed writes, and advances anchors only after GainPath's save succeeds. `ST.bw` entries now allow optional `fat`, `bmi`, `lean` and optional `w` (all readers checked; `CFG.bf` mirrors the newest dated `fat` entry; `CFG.ht` is reused; `convertUnitData` converts `lean` like `w`; Arms stays in GainPath only). Climb > Body adds compact latest-value tiles, a localized chart picker (Weight, Body fat, BMI, Lean mass, Waist), localized list labels, and a compact two-column Log weight form that preserves untouched fields and auto-calculates BMI when height is known. Backups carry the new values without Health bookkeeping and never restore `healthBody`. Added `exportBodyCSV()`, Swift core tests (`scripts/test_ios_health_body.sh`), and unit/data/bridge tests.
- **Mobility group support (`mg:'mobility'`):** added localized "Mobility" / "モビリティ" / "가동성" label last in `MG_LIST` and exercise add lists; mobility exercises exclude weight suggestions, warm-ups, first-weight prompts, progress chips, records, volume, Climb Balance/strength pickers, split/Full Map coverage, break chips, bodyweight added/assisted modes, and cross-group swap suggestions. Mobility sets still save, count toward streaks/calendar/history, and skip reps-left ratings on both iPhone and Apple Watch (`noRate` flag in `WatchState`/`WatchModel`/`WatchFlow`, plus test and spec update).
- **First-run language from the phone:** when starting fresh (no saved profile), setup picks the first of `navigator.languages` / `navigator.language` matching Japanese, Korean or English (falling back to English) without saving until setup finishes. The language buttons on the first screen reflect and can change it; set-up users and restored backups keep their saved language, and setup still opens if exercise text fails to load.
- **Browser and Android Back button (web only):** closes the top dismissible sheet or dialog, follows each screen's own back action (Settings subpages, session/day editors, swap, custom exercise, plate calculator, program builder, tutorial, feedback, summary, onboarding step), returns from workout/rest/rating screens to Home with the workout and rest timer still running, switches from other tabs to Train, and leaves from Home/Train with nothing open. Uses one guard history entry renewed after a user gesture, with no URL or hash changes.
- **32 stretching and mobility exercises** in their own Mobility group, each with the 3D figure, tips and steps in three languages. Stretches are timed, movements count repetitions; they have no weights, records or reps-left rating. Every exercise now also has a Japanese and Korean name (102 were missing).
- **148 new strength and power exercises** from the TalktoFit library, each with the 3D figure, form tips and steps in English, Japanese and Korean: for example Trap bar deadlift, Wide-grip and Neutral-grip pull-up, EZ bar skull crusher, Barbell hang power clean, Bar muscle-up, Copenhagen plank and Turkish get-ups. The library now has 1,207 exercises. Starting-weight ratios copy the closest existing lift or sit a little under it; the lower ones never raise another lift's suggestion.
- **TalktoFit 3D exercise animations and "Turn and zoom" viewer:** 322 existing exercises and all new ones use TalktoFit 3D three-panel stills (`images/exercises/3d/<slug>.webp`), 24-frame movement strips (`images/exercises/3d/<slug>-24.webp`, duration from `EX_3D`), and an optional on-demand interactive 3D viewer (`js/viewer3d.js`, `vendor/ttf-viewer-2.2.4.min.js`) inside the "How to do it" sheet with drag/pinch/pan, play/pause, half speed, frame slider, reset view, reduced-motion pause, retry on error, and gzip-compressed male model files cached on first view in `models/`. Added `scripts/anim/build_3d.mjs`, `scripts/anim/viewer/`, `models` in `scripts/publish_list.mjs`, and MIT licences for TalktoFit 3D Exercises, gym3d and three.js in Settings → Open source licences.
- **iPhone app: Apple Watch app.** Settings → Apple Health → Use Apple Watch (off by default). With GainPath open on your iPhone, start any training day directly from the watch (suggested day first, custom programs included; live requests only with a 10 s freshness limit and duplicate protection, never opening a second watch session; shows "Open GainPath on your iPhone" with Retry and 3 s polling when closed or unreachable, and "Finish what is open on your iPhone first" when an editor or sheet is open). Log a workout from the wrist: weight and reps with − and + or the Digital Crown (only the weights your gear allows), timed holds (count-up timer from a saved start time, best-time haptic, adjust seconds with − / + or Crown), first-time weight prompts, machine empty weights (save or skip, waiting for iPhone after the last answer), rest countdown with +15 s and Skip, the reps-left rating after an exercise's last set, the next exercise, and the overall rating that finishes the workout. After a workout ends, the Saved screen stays until Done is tapped or 10 s pass, then returns to the day list. Protocol v2 adds `hold`, `best`, `first`, `ask`, and stable set ids (`<item.u>-<t><k>`). The iPhone keeps the only history (`js/watch.js`, `ios/Watch`, `ios/Shared`); every tap is saved on the watch and on the iPhone before it is applied, applied once, and uses the time of the tap, so late or repeated messages never add a set twice. Workout edits stay on the iPhone. The website is unchanged.
- **iPhone app: heart rate and calories from Apple Health** on the workout summary and past sessions, read live with permission, never stored or estimated. Samples Health already has are linked to the saved workout; GainPath writes no calories or heart rate itself.
- **iPhone app: workouts save to Apple Health without a Shortcut.** Settings → Apple Health has one switch, off by default. Each finished workout is saved as Traditional Strength Training with its start and end times; GainPath adds no calories. If Health can't be reached, the workout waits and is tried again. The Shortcut setup is gone from the iPhone app and stays on the website.
- **24 new achievement badges (40 total, 8 per group):** added session milestones (`quarter_century`, `session_250`, `session_500`), streaks and tenure (`eight_weeks`, `half_year_streak`, `full_year_streak`, `six_months_in`, `one_year_in`), strength milestones (`flags_100`, `one_half_bodyweight`, `big_three`, `three_in_one`), volume/set/rep totals (`five_tonne`, `hundred_thousand`, `quarter_million`, `sets_1000`, `sets_5000`, `reps_10000`), and variety (`explorer_10`, `explorer_50`, `explorer_100`, `every_muscle`, `toolbox`, `own_program`). Added inline SVG glyphs, en/ja/ko strings, unit tests, and a one-time `CFG.badgeRoster` notice on the Badges tab when existing users already qualify for new badges.
- **iPhone app compliance & privacy:** single `isNative()` switch (`window.GP_NATIVE === true` set by `ios/bridge-start.js`), hiding web-only install/Safari/analytics UI in native with native en/ja/ko copy; in-app Privacy Policy sheet (`#privacy-sheet`) loading bundled `privacy.html` (with a new iPhone app section); safety note in Settings → Privacy and onboarding step 3; Open source licences page in Settings → About (`#s-setlicences`); `ios/PrivacyInfo.xcprivacy` manifest (no tracking, `C617.1` file timestamp only); localized `InfoPlist.strings` (en/ja/ko); `store-check` mode in `ios/install.sh`; Dynamic Type scaling (100–200%) with `gp-large-text` reflow; one-time in-page rest notification pre-prompt before iOS asks.
- **Plate Stack:** an optional falling-block game on the rest screen, built with round weight plates and eight piece shapes. It never changes the rest timer, keeps its board and daily best across rests (in `ps_game`, outside backups and the mirror), freezes for the last 3 seconds with "Get ready", waits for an unanswered last-set rating, and blocks stray taps for 700 ms when rest ends or is skipped.

### Changed
- **Timed holds count down and auto-stop at 0:00 (iPhone + Apple Watch).** Added pure `holdTarget(item)` and `holdElapsedSecs(startMs, target, nowMs)` in `js/math.js` (default 30 s convenience with no research basis; else the longest done work set of the most recent non-deload session rounded to the nearest 10 s, clamped 10..3600; session-only on `item.holdTarget` in `ST.sd`/`gp_wip`, cleared on exercise swap, never written to history). Both iPhone and Apple Watch compute remaining and saved seconds from the start timestamp (capped at the target, at least 1), stop automatically at 0:00 (iPhone keeps the 5..1 s beeps and final signal; watch plays light `.click` haptics for the last 3 s and a strong `.notification` haptic at 0:00 from `WatchStore`, idempotent with manual Stop), and expose 10 s target controls (`−10s` / `+10s` inside the set's `…` panel on iPhone; a 10 s target `Drum` on the watch idle screen alongside the weight drum when weighted). Added native hold-end notifications (`scheduleHold` / `cancelHold` with their own identifier/token so rest and hold never cancel each other), additive `item.target` and `log.tgt` in protocol v2, optional `target` in `WatchHoldTimer`, and updated `WatchFlow.swift`, `test_units`, `test_watch` (`hold_target` fixture), `test_a11y`, and `test_ios_watch.sh`.
- **Smaller first download:** the tutorial pictures are lossless WebP, about 0.9 MB less with the same pixels.
- **No-scroll exercise screen (`#s-wo`) and warm-ups in supersets:** replaced the stacked workout banner, tip, last note, prefill/suggestion/first-time chips and inline note editor with one compact header row (two-line clamped name, How to do it button, superset/circuit chip, badges, machine base and set count) and one fixed 44 px notice line with inline actions, item count and a `#exnotes-sheet` modal holding all notices in full plus the user's note editor. Added measured set folding (done sets fold above, later sets fold below, active set always visible, unfold/paginate with 40 px controls, compact Add set in the actions row when space is short, skipped while an input has focus or the screen is hidden). In supersets and circuits, logging a warm-up now moves to the next exercise with an undone warm-up (no rest), else starts a warm-up rest returning to the first item with an undone warm-up, else the item with work left and fewest done work sets (lowest index on a tie), with warm-up round status lines in en/ja/ko. Added `woFitTests` and unit tests for warm-up superset flow.
- **Workout summary:** the Facebook box is now one line of text below the buttons.
- **Accessibility & mobile usability (D1):**
  - **Day editor keyboard & VoiceOver controls (A1):** made each exercise title a native `<button>` (`aria-expanded`, 44 px minimum height) and added named **Move up** / **Move down** buttons inside the opened row (disabled at the ends, keeping superset links the same as dragging, retaining focus on the moved row, and announcing the new position politely via `#de-live`). Pointer dragging and swipe stay.
  - **Climb chart summaries & data tables (A2):** added a visible one-line summary (measure, first/latest values with dates, change) and a 44 px **Show data** button below both Strength and Body charts opening `#chdata-sheet` with a semantic `<table>` of dates and values (updating with exercise, measure and range).
  - **Set-row weight and reps hit areas (A3):** raised `.wi` and `.ri` to 44 px tall and at least 40 px wide at 360 px+, let tapping the `×` separator focus the reps input, and wrapped the actions cleanly to a second line at ≤340 px so nothing overflows at 320 px.
  - **Selected states & non-colour cues (A4):** converted single-choice groups (onboarding, Preferences, language, backup reminder days and feedback type) to `role="radiogroup"`/`role="radio"` with `aria-checked`, roving `tabindex`, arrow/Home/End keyboard navigation, and kept My gym equipment chips on `aria-pressed`; added a `ti-check` glyph cue on selected options alongside lime fill.
  - **Calendar workout-type marks (A5):** added distinct localized short marks on logged calendar days and the legend in en/ja/ko (with fallback deduplication for custom programs), a distinct `+` mark for days with multiple sessions, and day-button accessible names including the workout names and count.
  - **Compact Home banners (B2):** stacked backup reminder, deload and gym-setup banners at ≤375 px with full-width text above a 44 px button row, and shortened `bn_since_many`/`bn_since_one` so the message no longer repeats the button.
  - **Sheet swipe-to-dismiss (B5):** added one shared drag helper in `modalOpen()` for dismissible sheets with close buttons (closing after a 64 px downward drag or quick flick, following the finger, returning when released early, respecting Reduce Motion, and ignoring scrolled content and the 3D viewer).
- **Rest after a superset or circuit:** finishing the last set of a superset or circuit now starts the normal rest timer with the effort rating on the rest screen for each unrated exercise in order, plus a per-exercise Skip rating button. Skipping or finishing the rest asks any remaining unrated exercises before moving on (or finishing the workout if the group is last). Updated `js/watch.js`, `ios/Shared/WatchFlow.swift`, `ios/Watch/ContentView.swift` (showing the exercise name above the rating prompt during rest), and the Watch design spec to match.
- **Exercise names localized everywhere:** every visible or spoken exercise name (day editor, swap/add lists, dialogs, next lines, ratings, PR toast, records, session editor, Climb pickers, summary, share card, machine base weights, first weight, aria-labels and alt text) now goes through `exDisplayName()` (merging `exLabel()` into it), and name-sorted lists sort by shown name with `localeCompare(..., CFG.lang)`. Stored keys, CSV, PDF, feedback, analytics and YouTube links are unchanged.
- **Tests for unlogged set propagation:** added unit tests covering straight, warm-up, drop, pyramid and hold propagation across earlier and later unlogged sets without touching logged sets or other set types.
- **Days tab** now uses two segments (Calendar and By exercise) so each fits on one screen; picking a calendar day shows its sessions in place of the month totals and legend, and By exercise shows the latest 4 sessions with Show all for older ones.
- **PRs tab** now uses two segments (Records and Badges); Records shows a compact two-column grid of muscle-group tiles that open a group sheet (with PR history stacking above it), and Badges uses an accordion of the five groups with one open at a time.
- **Feedback form** sends only feedback type, subject, message and optional reply email through EmailJS (no profile name, sex, split or experience level), with a plain-language disclosure above Send. Updated `privacy.html` and `priv_choice_b` to match.
- **Onboarding** first name is now optional (greetings and PDF omit empty names cleanly), with short notes explaining why sex and body weight are asked.
- **Touch targets, safe areas & contrast:** raised interactive buttons/controls to 44×44 pt at ≥375 px (set-row steppers and Log stay 40 px wide at ≤374 px), routed safe-area insets through `--sat`/`--sab`, and raised `--txt3`, locked badge labels, and red text/button contrast to meet WCAG 4.5:1.
- In the “How to do it” sheet only the text scrolls; the movement demo stays in view while you read. The sheet is a little taller, and the picture shrinks on short screens to leave room for the text.
- Barbell deadlift is now listed under Back instead of Hamstrings, in the exercise lists, personal records and weekly muscle balance (past sessions included). Starting weights and weight steps are unchanged, but the ease-back suggestion after a long break now counts from your last back session, not your last hamstring one. The all-round week badge now needs another hamstring lift.
- Swapping an exercise opens its muscle group first, puts similar movements at the top, and highlights exercises you’ve logged before.
- During a workout, the exercise picture and steps now live behind the “How to do it” button so the set screen scrolls less.
- 870 exercises, including the built-in program lifts, now show a 12-frame movement demo in the “How to do it” sheet. With reduced motion on, the demo shows its first frame as a still, and the picture button still shows all three poses.

### Fixed
- **Body measurements, Profile editing, timed holds, Apple Watch hold sync, and summary share preview fixes (T10):** failed saves during Apple Health body sync now restore in-memory weight and Profile fields without advancing the anchor; turning body sync off during a running pull stops applying, saving, or acknowledging it; Climb → Body no longer auto-calculates or pushes BMI from an untouched setup weight (editing the weight, even back to the same number, saves it as your own); leaving a Settings page via a bottom tab now saves edits without writing anything when nothing changed; Profile weight and body fat replace an untouched setup weight or another day's Health entry when edited to the same number; timed holds initialize audio inside the tap, share the one-time iPhone notification prompt with rest timers, finish at the exact target time with a single beep per second in the last 5 seconds, and combine the Start/Stop control and countdown into one button so weighted holds fit at 360 px; protocol v2 adds `holdSet` so the watch drops its timer when the iPhone is holding the same set, while a watch log for a set the iPhone is holding applies cleanly and clears the phone timer; Watch hold Start and Log now use the target shown on the drum, and failed watch auto-stops retry every 5 s while active (and on next activation) with a single failure haptic while showing stopped at target; and the inline summary share preview is hidden and its blob URL revoked when leaving the summary or showing a new one.
- **Finishing on the Apple Watch no longer leaves the watch stuck on "Finish what is open on your iPhone first".** `watchStartRefusal()` now treats `#s-sum` as ready for both `gpWatchDays` and `gpWatchStartDay`. When the summary came from a watch finish (`submitFeel` `opts.fromWatch`), the first succeeding `gpWatchDays()` closes `#s-sum` to Home (clearing summary metrics timers, unless `#share-preview-wrap` is visible); iPhone-finished summaries stay open on `gpWatchDays()` and leave only on a real start. `WatchStartMachine` now polls in `.refused` without flashing `.loading`, so the message clears automatically once the iPhone is ready.
- **Screen readers announce the right tab** after a workout pulls you back from Days, Climb or PRs, and none while Settings is open. Before, the old tab was still announced as the current one.
- **iPhone: tapping a number field no longer zooms the page in and leaves it there**, and weight and reps fields open the number pad.
- **Emptying a weight, added weight or reps field keeps the old number**, also when editing a past workout. Before, every unlogged set dropped to 0 kg or 1 rep.
- **Log looks inactive on a timed hold until there is a time to log.**
- **An update cut off halfway no longer breaks offline start:** the service worker keeps the app's page only together with its own scripts, so a phone that loses its connection during an update opens the installed version.
- **The barbell deadlift still counts for hamstrings in the badges** after its move to Back, and the website no longer keeps Apple Watch bookkeeping.
- **iPhone app:** the privacy manifest declares the app's own preferences (UserDefaults, reason CA92.1), used by the Apple Health switch.
- **Mobility and small phone fixes (H1):** custom exercises now take precedence over built-in exercises of the same name (exact or different letter case) without borrowing built-in strength ratios, 3D models, animations, pictures, tips, steps or translations, and deleted custom exercises keep their metadata for old history while restoring the built-in; the session history editor now guards bottom-tab exits, flushes the focused input before dirty checks, treats empty/missing/`null` notes as equal, and defers rest-end navigation until the editor closes; day-editor Undo restores both neighbours' superset links and clears on other list edits, editor opens and exits (including the program builder); mobility items keep their sets and are skipped by deload banners, completion and the "three hard sessions" suggestion; swapping a custom exercise now applies the mobility/non-mobility filter from the editor row (while Add exercise shows both); day-editor rows add `scroll-padding-bottom`/`scroll-margin-bottom` so the sticky Start bar and tab bar never hide them; returning from record history restores the muscle-group sheet's scroll position using `data-ex`; monthly PDF reports count work sets via `sessionSetCounts()` and list warm-ups separately; equipment labels in pickers and custom exercise lists are localized in en/ja/ko; and `healthResend()` reports native Health status before re-offering workouts while `setSettingHealthSave()` passes `enableSaving:true`.
- **Small phone UI, accessibility and copy fixes (G2):** kept the day-editor Start workout button sticky above the tab bar; skipped reps-left ratings when nothing was logged; named the upcoming exercise on superset rest-screen tips; showed hold seconds on rating lines, PR history and share cards and localized the set-row "BW" label in ja/ko; added an unsaved-changes dialog when leaving session history edit; added inline "Removed. Undo" in the day editor (before and during workouts); validated Profile height (100–250 cm) and body fat (3–70 %) inline while keeping previous values; tightened the 320 px set row so "…" stays inside the card; scoped SVG `.bdg` rules so text pills hug their text; prevented long names from widening pages; raised tap height of number fields and the tour link to 40 px; improved 200 % / 160 px wrapping; added screen-reader names for day-editor rows/fields, Climb measure picker, onboarding body weight, Settings first/last name, session/exercise notes, Previous exercise, and Delete entry; widened ja reps placeholders in onboarding known lifts; scoped hover borders to `@media (hover:hover) and (pointer:fine)`; hid the muscle-group PR sheet while viewing a record's history and returned to it on close; counted work sets consistently across workout header, summary, share card, calendar and Climb Balance with warm-ups shown separately; and made the background contour wave tile seamlessly.
- **iPhone and Apple Watch SwiftUI Pro and build-warning fixes:** exposed localized spoken timer values via `.accessibilityValue` on watch holds and rest countdown without per-second VoiceOver auto-reads; added scrolling large-text layouts with wrapping names and bottom-pinned primary actions on 41 mm watch screens; preserved unsynced watch stores by retrying read errors without overwriting and quarantining undecodable files to `watch-store.corrupt-<time>.json` with a fresh `src`; added pure rest-end reconciliation keyed by `(wid, restRef, restEnd)` with single haptic delivery (including `<60 s` wake-up) and immediate transition off `0:00`; serialized watch startup load and workout recovery through one shared load; made quick hold `+1`/`-1` taps apply deltas inside the serialized write, guarded Start while saving or running, and made Log read the latest post-edit timer; reordered the rest screen so countdown and `+15 s` / `Skip` appear above ratings; raised watch stepper touch areas to 44 pt without overlap; scoped watch view identity to `wid` (and rest to `ref`); made first-weight and machine-base pickers track value and unit across updates; persisted `unsupportedVersion` alongside `lastSeq`; added outbox removal write-failure backoff (`2, 5, 15, 60 s`); made `WatchLink` return `queued`/`deferred`/`failed`, retry the latest envelope, and report honest `ok` through `BridgeHandler`; propagated Apple Health `disable()` failures and gated queue flushing on persisted opt-in; moved share attachment decoding and file writes off the main actor while guarding duplicate taps; replaced the five soft-deprecated watch focus-outline overloads with builder overloads; enabled `adjustsFontForContentSizeCategory` on the iPhone error label; cleared Xcode 27.3 warnings in `WatchStore`, `WatchWorkoutManager`, and `WebViewController` (keeping `UIDeviceFamily` in `ios/Info.plist` for xtool); and added `ITSAppUsesNonExemptEncryption = false` to `ios/WatchConfig/Watch-Info.plist`. Added tests in `scripts/test_ios_watch.sh` and `scripts/test_ios_health_queue.sh`.
- **First weights that were far too heavy:** with known lifts entered at setup, exercises without their own weight ratio could start at a share of the squat, bench or pulldown (60 kg for a dumbbell leg curl). Known lifts can no longer push such a first weight above the exercise's normal start. Lifts with their own ratio are unchanged.
- **Tapping LOG or another row control right after typing weight or reps now works on the first tap:** the redraw from `onchange` is deferred until after the tap completes, saving the typed value and logging exactly once (while still saving immediately when tapping outside or closing the keyboard).
- **Workout screen at 320 px no longer overflows from exercise 2 on:** `.wo-actions` wraps and tightens on sub-340 px screens so Previous, Drop and Next exercise fit without changing the set-row budget at 360 px+.
- **Skipped sets in saved sessions and summary:** undone sets are now visibly dashed with a translated "Not done" label (for screen readers too), and the session summary and share card count only exercises with at least one done set. Stored records are unchanged.
- **Rest screen set numbering and final set text:** warm-ups are named as warm-ups, work sets are numbered like the set rows, and the last set of the last exercise no longer says "rest before next exercise".
- **Balance tab singular phrasing:** "1 set" instead of "1 sets" in English.
- **Resuming after a restart on Remaining exercises:** tapping Train now renders the workout screen instead of showing an empty screen.
- **Session and exercise notes now persist before rating or first set:** typing `#feel-note-inp` or `#ex-note-inp` saves (debounced, and immediately on blur/change) into `gp_wip`.
- **Translated superset/circuit banners, exercise notes, rest choices and Apple Watch Shortcut guide:** added en/ja/ko strings for day-editor headers, workout banners, displayed `ex.note` values (like "each hand", without altering stored data), "60s / 90s / 2 min" rest buttons, and the website-only Apple Watch Shortcut guide (which no longer assumes the fields are visible while the switch is off).
- **Japanese and Korean copy fixes:** reworded `wk_back_to` in ja/ko so it does not read as a Back button, removed the repeated "下半身" from ja `split_ul_desc`, reworded Korean `을(를)` placeholders, and added `word-break:keep-all` for Korean text with `overflow-wrap:break-word`.
- **Deleting an exercise in Remaining exercises keeps the sets already logged for it,** and removing one half of a superset no longer pairs the other half with an unrelated exercise.
- **"Do it now" in Remaining exercises:** jumps immediately to the chosen exercise even when the current exercise has logged sets and sets left, keeps logged sets intact and the unfinished exercise reachable right after, and ends any running rest timer.
- **Day editor bounds and weight typing-error guards:** clamps sets to 1–8 and reps to ≥1 (empty/invalid restores the previous value; existing saved plans outside limits still open), and refuses typed weights above 1000 kg / 2200 lbs in the workout, first weight, machine base, day editor and history edit with a translated message.
- **Body weight validation:** enforces unit-aware bounds (30–400 kg / 66–880 lbs) with an inline message in setup, weigh-in and Profile settings.
- **Non-iPhone "Add to Home Screen" banner:** shows generic browser menu steps instead of Safari-specific steps.
- **Exercise search:** matches every typed word in any order across English, displayed Japanese/Korean, and old `EX_RENAMES` names, ignoring case, full/half width and hyphens, cached per language for speed.
- **Scroll reset on screen change:** `ss()` scrolls to the top when showing a different screen (including `rest` → `wo`) without moving scroll on same-screen re-renders.
- **Rating label contrast:** lightened the green/blue/amber/coral text colours on rating buttons and chips so all four meet WCAG 4.5:1 contrast on dark surfaces.
- **Two finished workouts could not both wait for a failed save:** `gp_done` now keeps every parked workout, not only the last one.
- **An unreadable workout in progress is copied aside** (`gp_corrupt_gp_wip`) before a new workout replaces it.
- The Climb chart no longer fails when a lift has nothing to plot for the chosen measure (for example, only sets above 12 reps with Estimated 1RM). It now says so.
- **Timed holds no longer inflate volume (B12).** A weighted plank's seconds were counted as reps, so 20 kg for 60 seconds added 1,200 kg. Holds now add nothing to session, month and all-time volume, the volume badges or the Climb volume chart. Past totals can drop, and a volume badge that depended on holds goes away.
- Banners on the Train tab have their space below them again.
- A long greeting no longer pushes Days, Climb and PRs past one screen (it did in Japanese in the afternoon).
- The weight and reps boxes in the session editor now have names for screen readers.
- Days shows your edits and deletions at once, and personal record history opened from a muscle group can be closed by tapping. Its text is now translated in Japanese and Korean.
- **Exercise history picker** on the Days tab now lists only exercises with at least one logged session and opens on the most recent session's exercise instead of an empty lift.
- Screens whose content fits no longer scroll. The space for the tab bar counted the phone's bottom inset twice, and `100vh` could be taller than the visible page in Safari.
- **iOS shell data-safety hardening:** launch backup mismatch saves now pass `keepPrevious: true` so `BackupStoreCore.save()` preserves both `gainpath-latest.json` and today's daily file whenever their content differs (ignoring `exported`), aborts without replacing if a protected copy cannot be written, avoids kept-file name collisions, and exempts copies made in the same save from pruning alongside the max-workouts copy. Reset displays a full-screen `role="status"` overlay (en/ja/ko), blocks backup scheduling/flushing, `saveCFG`/`saveData`/`saveInProgress`, and IndexedDB mirror writes while erasing, and always restores state in `finally`. `ios/install.sh` records a SHA-256 of `xtool auth status` (never plain text) after first install and stops before installing over an existing app if the hash is missing, differs, or xtool is logged out. `ios/bridge-start.js` records initial `gp_cfg`/`gp_h` presence so missing `gp_h` at launch still offers recovery even if startup saves `[]`, without running launch backup first (and shows nothing when both history and backup are empty). `migrateName()` now migrates whenever `name` is non-empty and both `firstName` and `lastName` are empty or absent, while still preserving a cleared first name with a surname left.
- **iOS shell review fixes:** Reset now waits for a confirmed native erase before clearing `localStorage` or reloading (on failure, rejection or timeout it warns in en/ja/ko that photos may already be gone and lets the user retry). Recovery offers the newest readable non-empty backup by default and shows any older backup with more workouts as a second choice with its own date and count. Every launch with intact, readable, non-empty data writes a native backup if the latest file does not match (never while recovery is pending or `LOAD_BAD`/`RESTORE_STUCK`). `PresentationCoordinator` enforces its 3 s transition deadline even if UIKit never runs the completion callback. Granting notification permission schedules from the current `ST.restEnd` (or nothing if rest ended/was skipped) and never replaces a newer deadline with an older one. The embedded privacy sheet hides its `index.html` link and Swift refuses subframe navigation except to `privacy.html` (and `about:blank`). `ios/install.sh` matches bundle IDs exactly, requires a single device passed via `--udid`, fails if app listing fails, records device ID and signed bundle ID, and stops before installing if the signing ID is unknown or mismatches while GainPath is installed.
- **Privacy & disclosures:** updated `priv_local_b_native` (en/ja/ko) and `ios/APPLE-REQUIREMENTS.md` 5.1.3 to note that GainPath itself uploads nothing while iPhone iCloud/computer backups can include the data (`todo (store decision)`); updated `privacy.html` feedback sections to state emailed feedback is not removed by Reset and deletion can be requested through the feedback form (5.1.1(i) `todo (owner must confirm retention)`); marked email address and customer support as Linked `true` (Tracking `false`) in `ios/PrivacyInfo.xcprivacy`; aligned `priv_local_b` (en/ja/ko) with the actual feedback payload.
- `migrateName()` now migrates only true legacy profiles without `firstName`/`lastName`, so clearing the first name while keeping a surname survives reload.
- Opening PR history from the PRs tab now traps focus inside the sheet, closes on Escape, and returns focus when closed.
- The leg extension, reverse fly, hamstring curl, kneeling cable crunch and hanging leg raise pictures are redrawn to fix the machine or body position.
- Exercise names on the Swap and Add exercise lists were black on the dark background; they are now readable.
- Rest timer notifications, muscle balance messages and the custom exercise button now follow your language setting.
- Exercise pictures with uneven panels now show a still strip so the loop no longer cuts through the poses.
- **Deload weights could not be loaded.** They were 30% off and never matched to your gear (85 kg became 59.5 kg). A deload is now about 10% lighter, rounded down to your plates, dumbbells and kettlebells, with about a third fewer sets and the same reps. No evidence was found for the old 30% with every set kept.
- **Exercises added during a deload could come in at full weight.** The first-time weight prompt offered the full weight, and added weight on bodyweight moves was never reduced. Both follow the deload now, and the day editor says that it shows your normal weights.
- **A deload was used up too easily.** It now lasts the day of the first deload workout with a logged set, so a second or redone workout that day stays light. A workout with nothing logged no longer uses it up. Home shows when a deload is on, with an End deload button.
- Suggestions to change the weight no longer appear during a deload, an easy deload rating no longer cancels a "hold" on a related lift, and a day-plan weight is no longer used up by a deload.
- **Drop sets and pyramid steps could not be loaded.** A drop set is still about 30% lighter, now rounded down to gear you own. Pyramid steps go to the nearest weight you own (the lower one on a tie), so with few plates or dumbbells two sets can share a weight. A set added to a pyramid continues those steps, also after a drop set. Machine base weights such as 10.2 kg are kept exactly, and a weight under the bar no longer turns into one like 10.5 kg.
- **With manual starting weights, the first exercise's weight prompt came too late.** It was skipped at the start, appeared after the first logged set, and accepting it erased that set. It is now asked before the first set, and never once a set is logged or changed. A lift that starts at 0 no longer gets stuck on the prompt.
- The deload offer no longer returns right after a deload, and the deload banner stays after a reload or a new record.

### Known issues
- The plate calculator picks the largest plate first, so with some sets of plates (15 and 10 kg only) it misses a weight that two smaller plates would make.

## [2.16.0] - 2026-12-01

### Changed
- Design polish (unslop pass): emoji removed from labels, buttons, chips and the rest notification, with a coloured dot for the rating buttons and existing line icons for the suggestion, break and sync chips; small uppercase tracked labels are now sentence case; body weights drop to 400–600 (display titles and buttons keep Archivo 800); stat cards lose their gradient wash; `transition:all` and the rating-button hover lift are gone; "Feedback sent" drops the check mark and exclamation.
- Interface strings lose their exclamation marks in en, ja and ko (greetings, saved/restored toasts, "Session done", PR and streak messages); the Home greeting reads "Good morning, Jed · Last: Push day".
- Padding, margin and gap values that sat between steps (3, 5, 7, 9, 13, 14, 18, 22px) now snap to the 4px scale; white text on the lime accent in the day editor uses `--accent-ink`.
- The feedback buttons get line icons (`ti-bug`, `ti-bulb`, `ti-message-circle`); the icon subset gains two glyphs and `CACHE_NAME` moves to v58. README and tutorial screenshots are retaken.
- The bottom tab bar now follows the iOS tab bar: 49px plus the safe-area inset, translucent blurred background, 24px icons with 10px sentence-case labels, `aria-current` on the active tab and a labelled `<nav>`.

### Fixed
- Pre-fill linked lifts last done 4 weeks or more ago upward from related lifts logged within 28 days, only when the strength gap exceeds 15% and the last normal effort rating allows it. Active day-plan weights take priority. Include Undo and matching day-plan previews; preserve entered sets and the original weight across unit changes.
- Use a range-limited bench-based first-time estimate for Machine chest press, and label first-time starts from that estimate or without a linked lift in en, ja and ko.
- Exclude deload sessions before selecting the last three sessions for lift strength estimates.
- Keep onboarding lift seeds available when family history cannot source the target exercise.
- Clear dismissed lift-sync chips after a completed work set is durably saved, including pending workout recovery.
- Expire planned weights after the exercise is logged, and retain weight edit and workout finish times.
- On first launch after upgrading, save and verify a copy of existing data before stamping old day plans and rebuilding records and badges. Records unsupported by logged history disappear; the pre-upgrade copy is retained.
- Refresh history-derived PRs, badges, reminders and chronological suggestions; preserve deleted custom exercise metadata, rebuild restored exercise pools, and refresh untouched warm-ups when applying a weight.
- Preserve entered and logged sets through mid-workout edits and machine setup, keep deloads until a session is saved, retain customised days after deleting an exercise, convert unfinished and parked workouts across unit changes, and ignore skipped exercises for carry-over.
- Clarified unit conversion rounding and privacy disclosures for shared data.
- Startup measurements now distinguish DOM readiness from the first usable screen; visual checks capture Home without a sheet and capture What’s New separately.
- Failed mirror recovery restores any surviving local values instead of removing them.
- Exercise history and carry-over now use session date and start time, even after sessions are imported or edited out of order.

- A tab that is out of date no longer overwrites a workout or setting another tab saved (`rev_gp` counter). It stops saving and shows an "Updated in another tab" sheet with Reload and Back up; a workout finished in that tab is parked in `gp_done` and added after the reload.
- A restore that can't be fully stored (cfg and history are checked, not just exceptions) is rolled back to what you had, and an unfinished restore (`gp_restore_pending`) is undone from `gp_pre_restore` at the next launch, so settings and history never come from different files.
- Undo last restore is finished forward at the next launch if it is interrupted; a restore that can't be undone (unreadable data) is announced instead of silently accepted, including during onboarding or a resumed workout. The save revision is recorded before the data it protects, including launch reconciliation, so a full store can't leave an unannounced write.
- Reset erases the IndexedDB mirror first, then photos, then local data. A failure no longer says "nothing was changed" after photos were erased; a blocked photo delete says your training data was not erased and the photos may be removed once the other tab closes.

- The failed-save alert's Back up button can be reached with Tab while a sheet is open.
- Pinch zoom is no longer disabled (`user-scalable=no` removed from the viewport).
- The backup and feedback result lines are polite status regions, so screen readers announce them.
- When Chart.js can't load, the Climb chart card says so, shows the latest and best values as text and offers Try again (it used to stay blank).
- The strength chart's "waypoint" tooltip is translated.

- Reports & backup now leads with backup (Back up / Restore backup, then backup status and reminders); the monthly PDF report moved below them. The two buttons were called Export and Import.
- Tutorial step 5 now says to tap "…" on the set row, then Delete set (it still pointed at a bin icon that moved behind "…"); tutorial screenshots regenerated.
- The in-app Privacy text no longer says settings are never uploaded: a few profile details go out only if you send feedback.

### Tests
- Regression coverage for stale tab writes (two workouts, reset in another tab), restore write failures at every boundary, interrupted-restore recovery, and reset ordering.

## [2.15.0] - 2026-11-11

Audit of 10 November 2026 (`docs/audits/2026-11-10/ASSESSMENT.md`, G1–G13).

### Added
- **Exercise pictures move.** The expanded picture plays one panel at a time on a
  CSS loop (no new files, no timers): 1-2-3, 1-2-3-2 or 1-2-1-3 depending on the
  exercise (`EX_LOOP`, `exLoopSeq()`, the `exl-*` keyframes in `index.html`). A
  button on the picture (`toggleExLoop()`, `aria_ex_loop_toggle` in en, ja and ko)
  switches to the three-pose strip and back for the rest of the visit. The
  collapsed strip, custom exercises and the five pictures whose panels are not at
  exact thirds stay still, and with reduced motion on the strip is shown as before.

### Changed
- **206 exercise pictures redrawn in the house style** (one man, flat grey
  background, no sparkle mark, letterbox bars or other characters), from the picture
  audit's E, S and Q lists. They carry `?v=1` (`EX_IMG_REV`, `exImgSrc()`), so a
  phone that already saved the old file fetches the new one once; the other 853
  pictures keep their URL and are not downloaded again. `test:sw` checks that a
  versioned URL skips the stale cached copy.

### Security
- **A backup file could run script in the app (G2, G3).** A custom program day's
  icon and colour were written into the page unescaped, and so was a custom
  exercise's muscle group, so a crafted file ran script after Import (proven in
  Chromium and WebKit). Those values are now escaped where they are written, and
  `tidyCFG()` (`js/state.js`) holds stored and restored settings to their known
  form at load and at restore: the unit is kg or lbs, a day colour is `#rrggbb`,
  an icon is a `ti-…` name, a custom exercise's muscle group and equipment are
  ones the app knows. `test:data` now restores a hostile file (and writes one
  straight into storage) and walks 19 screens in both engines.
- **A restored file can no longer switch on Health sync or choose the Shortcut
  it runs (G6).** Those three settings stay as they are on the phone; after
  restoring on a new phone, turn Health sync on again in Settings.
- **An in-progress workout no longer stores ready-made HTML (G7).** The rest
  screen's "next" card is rebuilt by `renderRestNext()` when a workout resumes.
- **Nothing trusts the old `jedmangubat.github.io` address any more (G1).** That
  GitHub name is unclaimed. The old-address transfer code and its kit
  (`migration/`) are removed, the analytics worker refuses that origin, and the
  changelog link in Settings points at the current repository.
- **Content-Security-Policy on every page (G5):** scripts only from this site,
  and data can be sent only to the counter and EmailJS.
- **jsPDF 2.5.1 → 4.2.1 (G8).** The monthly PDF is byte-for-byte the same size
  with the same text.

### Fixed
- **WebKit test runs reached the live counter (G13).** WebKit sends
  `navigator.sendBeacon()` outside Playwright's request routing, so `chaos` (and
  any WebKit test that logged an event) contacted the real worker, which answered
  403. `scripts/lib/browsers.mjs` now sends beacons as `fetch()`, which the local
  stub answers. `chaos` prints the address of a failed request.

### Changed
- Workflow actions are pinned to commit hashes and checkout no longer keeps
  credentials (G10).

## [2.14.2] - 2026-10-30

### Fixed
- **The narrowest phones got none of 2.14.1's slack.** The sub-340 px rule set
  the Log button's padding back to 5 px a side, cancelling the 2 px the 400 px
  rule gave it. Gone; Log is 2 px a side at every width up to 400 px.
- **The weight and reps boxes no longer depend on the browser engine.** Desktop
  engines (and CI's Linux WebKit) reserve room inside a number input for its
  spin buttons; iPhones never do, which is why the values clipped only there.
  The set row's inputs now hide the spin buttons. The reps box and the weight
  box's minimum are sized in `ch` (they follow the font instead of a fixed pixel
  count, so a wider rendering no longer clips), and the reps box is snapped to
  whole pixels so `scrollWidth` and `clientWidth` agree. 2.14.1's row padding is
  back from 2 px to the original 3 px a side: at 2 px the 40 px end buttons
  touched the row's rounded corner.
- Removed a dead `.sr-x` margin rule from the 400 px media query.
- **Tutorial spotlights pointed at the wrong place.** They had drifted since the
  taller set rows (2.12.0) and the 2.14.0 default days: step 1 (Home) was 3% too
  high, step 2 (day editor) 2% too tall, step 4 (LOG) still the old 30 px
  button, and step 5 could not be measured at all because the bin moved behind
  the "…" button. `capture:tutorial` now finds that row's "…" button, no longer
  fails on step 5, and the screenshots and the spotlights in `index.html` were
  re-measured together. The README's Home and rest-timer images were retaken
  from the same capture.
- Release notes for 2.14.0 and 2.14.1 now list what each actually shipped:
  the CI, publish-list and clean-up items that sat under "Unreleased" are in
  2.14.0, the README link fix is in 2.14.1, and 2.14.1's padding change is
  stated in exact pixels.

### Known issues
- Tutorial step 5's text still says "Tap the bin"; the bin now sits behind the
  "…" button (en, ja and ko copy to rewrite).
- At 320 px wide (iPhone SE 1st gen and similar) a plate-loaded row with a
  137.5 kg weight still overflows by about 12 px (15 px before this release), so
  the "…" button is clipped. The set-row checks cover 360 px and up.

## [2.14.1] - 2026-10-28

### Fixed
- **Set row had no width to spare.** CI's Linux WebKit draws the weight and reps
  inputs 1 px wider than macOS, which clipped their values at 360–390 px. At
  400 px and under, the row's padding went from 3 to 2 px a side and the Log
  button's from 4 to 2 px a side, giving slack on both. `visual-check` now
  passes on the CI runner's rendering as well.
- **README pointed to a dead address.** The app, guides and privacy links used
  `jedmangubat.github.io/gainpath`, which now returns 404; they point to
  `shihatsu1.github.io/gainpath`. The Tech section no longer says "no backend"
  (anonymous usage counts go to a Cloudflare Worker, as Privacy states), and
  Contributing links the issue tracker.

### Tooling (no app change)
- `test:data` no longer assumes `navigator.storage` exists (Linux WebKit has none).

## [2.14.0] - 2026-10-28

### Changed
- **Default exercises for every split day (approved proposal).** One list for
  everyone (men and women no longer get different lists; starting weights still
  follow sex), compound lifts first, a hip hinge and a squat pattern in the lower
  days, fuller Bro chest/back, long-head triceps work on push. Defined in
  `DAY_EX` (`js/exercises.js`) from the exercise pool; the `EX.*` arrays still
  seed the pool. Saved custom days and plans are untouched. Rationale and the
  before/after table: `docs/superpowers/plans/2026-10-28-split-day-proposal.md`.
  `test:units` checks every day resolves, exists in the library, starts with the
  right lift and is the same for both sexes.
- **e1RM (F16, approved).** `e1rm()` returns the weight itself for a single
  (it used to add 3.3%) and 0 (no estimate) above 12 reps, where Epley is
  unreliable. The Climb strength chart skips days with no estimate and the PR
  card hides the "~N 1RM" part. PRs and badges are derived from sets, so they
  update on their own. Visible effect: some chart points and PR cards change.
  `known('B1')`/`known('B2')` became real checks; `guides/one-rep-max.html`
  says what GainPath does. Reasoning:
  `docs/audits/2026-10-27/F16-e1rm-proposal.md`.
- The 221 original PNG exercise images moved to `archive/exercise-png/`, outside
  the published and cached folders (the app uses the WebP files).

### Added (tooling, no app change)
- **CI (F14).** `.github/workflows/precheck.yml` runs `npm ci`, installs Chromium
  and WebKit and runs `npm run precheck` on every push to `main` (Node 22).
  `scripts/lib/browsers.mjs` honours `PW_CHROMIUM_PATH` / `PW_WEBKIT_PATH` for
  machines whose preinstalled browsers don't match the pinned Playwright build.
- **Publish only the app (F13).** `scripts/publish_list.mjs` is the one list of
  published files (`index.html`, `js/`, `sw.js`, `manifest.json`, `privacy.html`,
  `guides/`, `sitemap.xml`, `images/`, `fonts/`, `vendor/`).
  `.github/workflows/pages.yml` stages exactly that (`scripts/stage_site.mjs`) and
  deploys it with the Pages actions, so `docs/`, `scripts/`, `marketing/`,
  `analytics-worker/`, notes and the KV namespace IDs stop being public. **One
  manual step: Settings → Pages → Source → "GitHub Actions".** `visual-check`
  fails if a file `sw.js` precaches isn't in the list.

### Removed
- `brag-output/` (launch video material), `feature-backlog-review.txt`,
  `docs/launch-posts.md`, the Android TWA plan, the achievement-badges design
  spec, the MuscleWiki plan CSVs and `exercise-inventory.csv`, and the repro,
  probe, JSON and log scratch from `docs/audits/2026-10-16/` (all still in git
  history). `docs/index-section-map.md` lost its pre-split line table (F15).

## [2.13.0] - 2026-10-28

### Added
- **A switch for the anonymous usage counts (F12).** Settings → Privacy → "Send
  anonymous usage counts", on by default. Off: `track()` sends nothing and
  `gp_anon_id` is removed (from localStorage and the IndexedDB mirror); on again:
  a fresh ID. `navigator.globalPrivacyControl` is honoured the same way (nothing
  sent, ID removed at every launch, the switch locked off with a note). The
  choice is `CFG.analyticsOff`, saved and backed up with the profile.
  `privacy.html` and the in-app text describe exactly this; `test:data` covers
  default on, off, relaunch, back on with a new ID, Global Privacy Control and
  the privacy page.

### Changed
- **Exercise text is split per language (F11).** `js/exercise-text.js` (3.2 MB,
  parsed on every launch whatever the language) is now `exercise-text-en.js`
  (always loaded, 0.9 MB, with empty placeholders for the other languages),
  `exercise-text-ja.js` and `exercise-text-ko.js` (about 1.1 MB each, same
  globals, loaded on demand by `loadExText()` in `js/ui-core.js`). Boot waits for
  the current language's file (at most 3 s, then starts in English), and
  `setLang()` loads the new file before re-rendering. All three are in
  `SHELL_URLS`, so every language still boots offline. English users now fetch
  146 KB of exercise text instead of 485 KB and reach interactive in 2.6 s
  instead of 4.2 s (`docs/audits/2026-10-27/PERF.md`). `test:sw` asserts the
  per-language requests, offline boot in en/ja/ko and the language switch.

## [2.12.0] - 2026-10-28

### Added
- **Change the weekly target (F20).** Settings → Preferences → "Workouts per
  week" (2–7). The target is only ever set in onboarding before, while the
  streak and "perfect week" logic applied the *current* target to every past
  week, so a naive control would have rewritten history. The old target is now
  kept as the earliest entry of `CFG.freqLog` and the new one starts with the
  current week (changing again the same week replaces that entry);
  `weekTarget()` uses the entry in effect for the week asked about. Past
  streaks and badges don't change; `validateBackup()` checks `freqLog`.
  Covered by `test:units` (past weeks keep their target, perfect-week badge
  survives, same-week replace, backup validation), `test:data` (round trip and
  rejection), `simulate` (the control joins the settings cycle).
- **Push / Pull / Legs split (F5).** A three-day `ppl` split, selectable in
  Settings.

### Changed
- **Beginner split suggestion (F5).** A beginner on 2–3 days is suggested Full
  Body and on 4 days Upper/Lower (5+ days keep the Bro split); the text says
  why. Reasoning added to `2026-09-25-lift-sync.md`. A proposal for the
  exercises in every day of every split is in
  `docs/superpowers/plans/2026-10-28-split-day-proposal.md` (not applied).
- **Home has one primary action (F10).** "Start <suggested day>" is the lime
  button; "Repeat last workout" is secondary; the streak card is a one-line
  card until the first full week, when the hero returns. Before/after
  screenshots: `docs/audits/2026-10-27/assets/`.
- **Set rows are thumb-sized (F8).** The − and + steppers, Log and the new
  overflow button are at least 40×40 at 360/375/390/430 px, in English and
  Japanese (they were 26×26 and 41×30). Plate calculator and Delete moved into a
  per-set "…" panel (a text ellipsis; no new icon needed). `test:a11y` measures
  every control, checks nothing clips or scrolls sideways and drives the panel.
  The sub-340 px rule that hid the plate calculator is gone.
- **The exercise picture folds after its first view (F18).** First view of an
  exercise: full picture. Afterwards a 56 px strip (tap to open, `aria-expanded`),
  so the set rows are above the fold on a 375×667 phone. The seen list is
  `CFG.exImgSeen`, saved and backed up with the profile.
- Tutorial screenshots and spotlights and the README Home / rest-timer
  screenshots were regenerated for the new Home and set row.

### Known issues (fixed in 2.14.0)
- **B1/B2 (F16): e1RM overstates a single and is unreliable above ~12 reps.**
  Epley returns 103.5 for a single at 100, and turns a 20-rep set into a 1RM
  estimate. Recorded as `known('B1')` and `known('B2')`; the formula is unchanged
  pending approval (`docs/audits/2026-10-27/F16-e1rm-proposal.md`).

## [2.11.4] - 2026-10-28

### Fixed
- **Japanese and Korean users no longer hit English on key screens (F6).** A new
  `test:i18n` crawls the rendered ja/ko UI (onboarding, every tab, every
  Settings page, the day editor, workout, rest, plate calculator and sheets) and
  fails on any visible text, `aria-label`, placeholder or title that is English
  (brands, units and exercise data are allowlisted); it is part of `precheck`.
  Fixed what it found: the onboarding split suggestion and every split name and
  description; the Sex label and options and the logo alt text; the rest-screen
  heading (it overwrote the translated "next set") and its exercise name, which
  now uses the Japanese/Korean name when one exists; calendar month stats and
  "Previous/Next month"; "Add drop set" and "Exercise instructions"; the
  pyramid-sets description, "Save day", "Build a custom program" and "Edit
  program"; the day editor's Swap, Delete and "n sets" lines and muscle-group
  names; the day name on a past session; the Apple Watch page; the report
  month picker; and the Reports & backup status, which now re-renders when the
  language changes.
- **Home "Last:" showed the wrong session and the wrong date format (F7).** It
  took the last item in the history array, which isn't in date order after an
  edit, restore or back-dated session, and printed the stored en-PH string.
  It now picks the newest session by `dk` and shows it with `fmtDk()`; stored
  date values are unchanged.
- **Settings no longer leaves a tab highlighted (F17)**, and Home brings back the
  tab you were on.
- **Preferences no longer mention "dark mode" (F15)**: GainPath is dark-only.

## [2.11.3] - 2026-10-28

### Fixed
- **An update no longer downloads 268 MB before it can install (F3).** The
  service worker precached all 221 original PNG exercise illustrations (268 MB)
  inside `install`, so every release re-downloaded them and the new worker
  could not activate until they finished; iOS stopping it part-way left phones
  on the old version, including its data-safety bugs. The 221 images are now
  WebP like the other 838 (`cwebp -q 80`, same pixel size, 11.7 MB in total,
  `webp:true` on their entries), cached the first time they are shown in
  `IMG_CACHE`, which keeps its name across releases. Install is now the app
  shell, libraries and tutorial screenshots (6.2 MB; 3.2 MB of it is
  `exercise-text.js`). The PNG files stay in the repo for pages cached before
  this release. `test:sw` fails if install pulls an exercise image or grows past
  7 MB.
- **A weak or hung signal no longer stalls the app (F9).** Opening the app
  waited on the network with no timeout, including for the 3 MB
  `exercise-text.js`. Now the page waits at most 2.5 s for the network before
  using the cached copy, and every other file (all versioned or replaced as a
  whole by a worker update) is served from the cache first. `test:sw` boots the
  app against a network that accepts connections and never answers (about 2.7 s
  to Home in Chromium and WebKit).

### Changed
- Exercise images you have not opened yet are no longer available offline
  until first viewed online (they used to be from the 268 MB precache).
  README, CLAUDE.md and RELEASING.md say so.

## [2.11.2] - 2026-10-28

### Fixed
- **One damaged record can no longer strand a set-up user on the welcome
  screen (F4).** A saved workout in progress whose exercise list isn't a list, or
  whose position points past it, a history entry that is empty or has no
  exercise list, and a parked finished workout with no exercises each threw
  during startup, after the welcome screen had already been shown. Now:
  - `load()` checks every history record. If any can't be used, the whole
    stored history goes to the existing recovery sheet untouched (nothing is
    dropped or written).
  - A workout in progress that can't be resumed is kept as raw text in
    `gp_corrupt_gp_wip`, the app opens without a workout, and a translated
    notice says so. A parked finished workout that isn't a whole session is left
    where it is instead of being added to history.
  - A crash barrier around the rest of startup: if anything else throws on a
    set-up profile, the recovery sheet opens (Download holds every stored
    value) and onboarding is never shown.
  `test:data` reproduces each case in Chromium and WebKit and asserts that no
  key is written.

## [2.11.1] - 2026-10-28

### Fixed
- **The app's address is one constant (F1, F2).** The app moved to
  `https://shihatsu1.github.io/gainpath`, but the canonical link, `og:url`,
  `og:image`, JSON-LD, `sitemap.xml`, all eight guides, the README, the share
  card text and the marketing posts still named the old host. They now use
  `APP_ORIGIN` (`js/boot.js`) / the new address, and `visual-check` fails if
  any served file mentions the old host again.
- **Analytics and "Notify me" work again (F2).** The analytics worker only
  accepted the old origin, so every event and sign-up from the new address got
  a 403. It now accepts an allowlist: the new origin plus the old one (installs
  frozen there keep counting). `test:worker` covers each allowed origin, a
  refused lookalike, and fails if the app's own origin isn't on the list.
  **The worker must be redeployed for this to take effect** (command in the
  release notes, not run).

### Added
- **Receiving side of the old-origin transfer (F1).** Opened as
  `…/gainpath/?migrate=1` by the migration page, the app announces itself with
  a random nonce and accepts data once, only from a window on the old origin.
  The data goes through `validateBackup()` and the normal confirm →
  `applyBackup()` path (a copy is kept for "Undo last restore"). Nothing is
  imported unless that page is published; the kit lives in
  `migration/old-origin/` and is not part of the app. `test:data` runs a full
  transfer between the two origins in Chromium and WebKit, plus a hostile
  origin that must be ignored.

## [2.11.0] - 2026-10-16

### Changed
- **Visual consistency pass (audit A14).** The First Rep and First Flag badges
  have heavier, more recognisable glyphs (the flag now carries a rising-trend
  cut-out; it is knocked out of the card when locked, so it is still one SVG
  with `.lock`), and Back on Track has a bolder arc so it reads at 24px. Badge
  ids, conditions and translations are unchanged. The shared session card now
  uses the dark Kinetic palette and the app's own fonts (system fallbacks keep
  Japanese/Korean names drawing), and its preview image has a translated alt
  text. The starting-weight estimate line uses a light-bulb icon instead of
  sparkles, which read as an AI feature.

### Added
- **Keyboard and screen-reader support for sheets and the workout row.** Every
  sheet (cancel workout, exercise info, What's New, badges, the photo viewer,
  the unreadable-data sheet) is a named dialog: the page behind it is inert,
  focus moves in and stays in, Escape closes it, and focus returns to what
  opened it. Each set-row control says which set it belongs to ("Set 2: weight
  (kg)"), with no change to the row's layout. Form labels are tied to their
  fields, settings toggles are switches, and PR groups and session cards answer
  Enter and Space. `npm run test:a11y` (Chromium and WebKit) covers this and the
  Japanese and Korean screens. Still to be checked by a person: see
  `docs/audits/2026-10-16/MANUAL-CHECKS.md`.
- **`npm run measure:startup`** records cold-start transfer, script time, heap
  and time to interactive (CPU 4x slower, slow 4G).
- **Repository improvement audit.** Added the 16 October assessment, isolated
  failure-path reproductions, validation results, an implementation prompt, and
  four optional badge SVGs with a generated concept sheet. Production behavior
  and existing artwork are unchanged; the data-protection findings (A01–A07)
  are fixed under Fixed below, the rest are still open.

### Changed
- **The app starts about three times faster on a slow connection.** The tutorial
  screenshots (about 1.5 MB) no longer download on the first visit, and Chart.js,
  jsPDF and EmailJS are no longer loaded from a CDN in `<head>`: they are
  self-hosted in `vendor/` (identical files) and loaded only when a chart, the
  PDF report or the feedback form needs them, and precached for offline use. On
  the test profile, interactive time went from 13.0 s to 4.2 s and transfer from
  2.6 MB to 0.8 MB (`docs/audits/2026-10-16/PERF.md`). `privacy.html` no longer
  lists cdnjs or jsDelivr.
- **Offline cache handling is limited to GainPath's own caches and never keeps
  an error page.** The service worker used to delete every other cache on the
  origin and to store 404/500 responses over good cached pages and scripts. It
  now removes only `gainpath-v<N>` / `gainpath-img-v<N>` caches, looks only in
  those, stores only successful responses and serves the cached copy when the
  host returns an error. `CACHE_NAME` is bumped at the next release as usual.
- **Tests can no longer reach production services.** Every test script imports
  Playwright through `scripts/lib/browsers.mjs`, which answers analytics-worker
  and EmailJS requests locally. New checks: `npm run test:sw` (update from an
  older worker, other apps' caches kept, errors never cached, offline boot,
  a workout surviving an update; Chromium and WebKit) and `npm run test:worker`
  (analytics worker against an in-memory store); both join `precheck`.
- **Analytics worker (not deployed).** Event and lead requests need the app's
  `Origin`, oversized bodies are refused without being read whole, PDF counts no
  longer lose updates when requests overlap, and `/stats` takes its secret in an
  `Authorization` header (a `?key=` query is refused). A per-IP rate limit is
  enabled in `wrangler.toml` (the worker ignores it if the binding is absent).
  Nothing about what is collected or kept has changed.

### Fixed
- **Japanese and Korean now cover the saving, backup, restore, install, rest,
  suggestion and feeling screens.** Failed-save and recovery messages, backup
  and restore confirmations, the iPhone install banner and nudges, the feedback
  form's messages, the plate calculator, the rest screen, the suggestion chip,
  effort and session feelings, summary and share card, and the program and
  exercise editors were hard-coded English. Display dates now follow the
  language (stored dates are unchanged). The "Custom" split badge uses dark text
  on lime. The Apple Watch Shortcuts guide and the PDF report body remain English.
- **A workout whose save failed is no longer lost.** Finishing a workout while
  storage is full kept it only in memory and deleted the in-progress copy. Now
  the finished record is parked (`gp_done`) and the in-progress copy is kept
  until history is really saved, then it is saved once, on the next successful
  save or at relaunch. Each workout carries an id (`cid`), so a retry or relaunch
  never duplicates it.
- **The "Couldn’t save" alert no longer disappears after an unrelated save.**
  Config, history and in-progress saves are tracked separately, and a working
  save re-tries the ones that failed.
- **Damaged saved data is no longer replaced by defaults.** If a stored key
  can’t be read, GainPath keeps the original untouched, refuses to write over
  it, and shows a recovery sheet: download the damaged data, restore a backup,
  restore the verified second copy kept on the device (offered only when it
  holds a readable copy of exactly those records), or start those records fresh
  (a copy of the damaged text stays on the device).
- **Exercise, day and program names are escaped everywhere they are shown.** A
  custom name with an apostrophe broke the "?" instructions button, and one
  with HTML characters was drawn as markup.
- **Restoring a backup checks nested data first and rolls back on failure.**
  Malformed programs, sessions or custom exercises are rejected before anything
  changes, and a failure part-way puts the previous state back. People who have
  set up GainPath but not logged a session yet now get the confirmation and
  Undo too.
- **The second copy (IndexedDB) reports failures.** A failed mirror write shows
  a separate notice in Reports & backup instead of silently drifting, and
  recovering from the mirror writes and re-reads everything before reloading.
- **Reset now erases the pre-update safety snapshot as well, and says so when it
  can’t finish** (for example another GainPath tab is holding the photos open),
  leaving your data untouched. Upgrades still keep the snapshot.
- **README screenshots and the launch video showed the old exercise names.**
  The rest-timer and Climb screenshots in the README and the captures inside
  `brag-output/brag.mp4` (and its poster image) were taken before the rename to
  MuscleWiki names, so they still said "Incline barbell chest press" and "Flat
  barbell bench press". Both are retaken from the current app. Nothing in the
  app itself changes.

### Changed
- **`AGENTS.md` now mirrors `CLAUDE.md`.** It still described the app as a single
  `index.html` and was missing most current conventions.

### Removed
- **Unused files.** Nine README screenshots that nothing linked to any more
  (they showed the old five-tab layout), one exercise image no exercise used
  (`bench-dumbbell-press.png`, never precached), `scripts/match_exercise_images.py`
  (its `image-checklist.md` is long gone), the finished MuscleWiki dumbbell plan
  and two contact sheets from the launch video. Nothing the app loads.

## [2.10.0] - 2026-10-11

### Added
- **Kettlebells are their own equipment in My gym.** Settings → My gym has a
  section of its own, "Kettlebells owned" (every even kilo from 4 to 50, or every
  whole pound from 5 to 110, since sets differ by gym and brand), stored as
  `CFG.gymKettlebells`. A kettlebell exercise now snaps its suggested weights
  and its +/- buttons to the kettlebells you ticked, not to your dumbbells.
  With none ticked it uses the standard kettlebell sizes, since kettlebells
  don't come in between (dumbbells with none ticked stay unrestricted, as
  before). Switching kg/lb converts the ticked sizes and switches back exactly.
- **164 kettlebell exercises.** MuscleWiki's kettlebell catalogue is added
  under its own names (swings, goblet squats, cleans, presses, snatches,
  carries, lunges, rows and more), each with its own
  three-panel illustration and with tips and step-by-step instructions in
  English, Japanese and Korean. They live in the exercise picker only (no
  built-in program uses them). 12 of MuscleWiki's kettlebell entries are left
  out because the movement couldn't be confirmed from the name:
  `docs/musclewiki-held-back.md`.
- **Kettlebell lifts take part in the related-lift estimates**, treated like
  dumbbells (`LIFT_REL` type `'k'`, the matching dumbbell ratio or slightly
  under it): a first kettlebell lift starts from your barbell, dumbbell or
  other kettlebell lifts on a real kettlebell size, your kettlebell numbers
  feed your barbell and dumbbell estimates in return, and a kettlebell lift
  that has fallen far behind its related lifts gets the same Apply/Dismiss
  sync chip. 50 kettlebell lifts are targets only (type `'K'`): the ones
  limited by grip or balance (bottoms-up, Z press, Larsen, guillotine, long
  lever, single-leg, cossack, curtsy, step-up, half kneeling, kickstand) and
  the combined lifts (thruster, clean and press, jerk, push press). A light
  number there doesn't mean you are weak, so it never drives another lift.
  Swings, snatches, carries, core and wrist moves start from their default.
- **More dumbbell exercises from MuscleWiki's catalogue** (230), each with its own three-panel illustration and with
  tips and step-by-step instructions in English, Japanese and Korean. Names
  follow the app's hyphenated style (`single-arm`, `step-up`). Plain lifts join
  the related-lift estimates like the existing dumbbell lifts (`LIFT_REL` type
  `'d'`); the ones limited by balance or made of several lifts (Z press,
  thruster, clean and press, single-leg and curtsy work) are targets only
  (new type `'D'`, the dumbbell twin of `'K'`; 66 of them, 133 are `'d'`): they get a starting weight but
  never drive another lift and get no sync chip. Left out, with reasons:
  `docs/musclewiki-dumbbell-plan.csv`.
- **More barbell exercises from MuscleWiki's catalogue** (83): low-bar,
  Zercher and heels-up squats, lunges and step-ups, deficit, block,
  snatch-grip, Jefferson and suitcase deadlifts, feet-elevated bridges and
  single-leg hip thrusts, shrug and press variations, wrist work and the
  Olympic lifts, each with its own three-panel illustration and with tips and
  step-by-step instructions in English, Japanese and Korean. Plain lifts join
  the related-lift estimates like the existing barbell lifts (`LIFT_REL` type
  `'b'`, 28 of them). The ones limited by balance, mobility or technique
  (Zercher, single-leg, cossack, curtsy, step-up, behind-the-neck, Z press,
  Larsen, guillotine, JM press, thruster, clean and press, jerk) are targets
  only (new type `'B'`, the barbell twin of `'K'` and `'D'`; 41 of them): they
  get a starting weight but never drive another lift and get no sync chip.
  Snatches, carries, core and wrist moves start from their default. Left out,
  with reasons: `docs/musclewiki-barbell-plan.csv`.
- **More exercises from the rest of MuscleWiki's catalogue** (361: EZ bar 11,
  trap bar 8, Smith machine 21, weight plate 51, landmine 49, machine 30,
  cable 111, bodyweight 80), each with its own three-panel illustration and
  with tips and step-by-step instructions in English, Japanese and Korean. EZ
  bar and trap bar lifts join the related-lift estimates as barbell lifts
  (`'b'`, or target-only `'B'` for the Zercher squat, Cuban press, single-leg
  and staggered ones); trap bar entries carry `equip:'barbell'` so they sort
  and load like a barbell. Smith machine lifts use the Smith type `'s'`.
  Weight-plate and landmine exercises are labelled "Other" (`equip:'other'`)
  and start from their default, like the existing Landmine overhead press.
  Cable entries carry `equip:'cable'` so names such as "Cable hamstring curl"
  are not mistaken for a machine or a barbell lift; cable presses, flys, rows,
  raises, curls and triceps lifts get a one-way cable estimate (`'c'`), core
  moves none. The bodyweight additions (lunges, single-leg squats, Nordic
  curl, feet-elevated bridges, push-up and chin-up variants, core work, and
  20 plyometric and conditioning moves such as box jumps, burpees and jump
  rope) start with no weight and take no related-lift estimate; the planks,
  hanging L-sit, jump rope and butt kick are timed, and the weighted push-up,
  chin-up, pull-up and forearm plank log the added weight. Left out, with
  reasons: `docs/musclewiki-held-back.md`.
- **"Kettlebell" is its own label in the exercise lists**, sorted straight
  after Dumbbell, and a choice when you add a custom exercise. An exercise
  with "kettlebell" in its name used to be labelled Dumbbell. A custom
  exercise you saved as Dumbbell stays Dumbbell.
- **`marketing/` folder for Facebook graphics** (dev-side only, the app never
  loads it): the Page cover (`facebook-cover.html` over `facebook-cover-art.png`,
  rendered to `facebook-cover.jpg`), the "Home Screen in 4 taps" post graphic
  and caption, and `render.mjs`, which renders either HTML file to an image
  with the app's own fonts. `brag-output/` holds the launch video and its
  sources.

### Changed
- **The catch-up chip now also covers a lift you haven't done for a while.**
  Before, "your related lifts say you can lift more" appeared only when a
  lift's own strength was below 75% of what its related lifts imply. When the
  lift hasn't been done for 4 or more weeks (and its body part was still being
  trained, so the "back after a break" chip doesn't apply), the line is now
  85%. Example: skip the dumbbell bench for five weeks while your barbell
  bench goes up, and coming back at 22.5 kg a hand you're offered 30 kg. It is
  still an Apply/Dismiss chip, a lift rated 1–2 or 0 reps left last time never
  gets it, and lifts done within the last 4 weeks behave exactly as before.
  85% rather than 90% because comparing two lifts is only accurate to about
  ±13%; the sources are in `docs/superpowers/plans/2026-09-25-lift-sync.md`.
- **118 built-in exercises are renamed to the names MuscleWiki uses**, so the
  list reads equipment-first and matches what people search for ("Flat barbell
  bench press" is now "Barbell bench press", "Lat pulldown" is "Machine
  pulldown", "Leg press" is "Machine leg press"). The other 103 keep their
  names: 57 already matched and 46 have no clear MuscleWiki equivalent. The
  full list is `EX_RENAMES` in `js/exercises.js`; the matching is recorded in
  `docs/exercise-inventory.csv`.
- **Saved data follows the rename.** `migrateExNames()` runs on every load, on
  every restore and when an in-progress workout resumes: logged sessions,
  custom days, day plans, dismissed sync chips and machine base weights move to
  the new names, and PRs are rebuilt. A backup made before the rename restores
  under the new names. An exercise you created yourself is never renamed, even
  if it shares an old built-in name. The hack squat machine's base weight stays
  saved under "Hack squat", shared with the hack squat calf raise as before.
- Exercise images keep their original file names (`EX_OLD_NAME`), so the
  update doesn't make phones download them again.
- **New exercise images are cached the first time they are shown, not at
  install.** An exercise marked `webp:true` loads
  `images/exercises/<slug>.webp` (about 50 KB, against 1.2 MB for the older
  PNGs), and the service worker keeps it in its own `gainpath-img-v1` cache,
  which a release doesn't clear. The 222 existing PNGs are still precached as
  before. An exercise whose picture you have never opened shows the
  placeholder if you first open it offline. `CACHE_NAME` is now `gainpath-v46`.

## [2.9.1] - 2026-10-01

### Added
- **`scripts/fb_post.py --video`** (dev tooling, nothing the app ships): uploads
  an mp4 to the Page's `/videos` endpoint on `graph-video.facebook.com`, with
  the caption as the video `description` and an optional `--title`. It works
  with `--schedule` and is still a dry run unless `--yes`. Added to schedule
  the launch video.

### Fixed
- **The "back after a break" chip counted weeks per exercise, not per body
  part.** Skip barbell rows for 6 weeks while doing pulldowns every week and
  rows still offered "It's been 6 weeks — ease back in at −10%", though your
  back was never off. `breakSuggest()` now counts from the last logged work set
  for any exercise of the same muscle group (warm-ups and unlogged sets don't
  count), and the chip says "since you last trained this body part" (en/ja/ko).
  The break guide says the same.

- **A deload stuck at −30%.** "Deload next session" lightens that session's
  weights, but the session was then logged like any other, so the next one
  started 30% light too and the easy deload ratings proposed raises from there.
  Lightened exercises are now logged with `deload:true` and skipped for
  carry-over and next-weight suggestions (`carrySessions()`); the session after
  a deload starts from the last normal one. Deloads logged before this update
  aren't tagged, so they still carry once.
- **The deload banner re-fired from a deload, or from holding weight.** The
  stall check counted the deload session as a drop, and counted three sessions
  at the same weight as a stall, which is what the 1–2 reps-left rule asks you
  to do. Deload sessions are now skipped, and a stall needs the latest session
  to fall below the first of the three.
- **Pyramid sets raised themselves every session.** The top set was carried as
  the next base, so the pyramid climbed two increments per session with no
  Apply tap. The base (lightest work set) now carries over.
- **Dumbbell leg and back lifts got the 5kg barbell step per hand.** An "easy"
  20kg lunge suggested 25kg a hand. Dumbbell lifts now use 2.5kg (5 lb) like
  other dumbbell lifts; the increase-weight guide says so.

## [2.9.0] - 2026-09-28

### Added
- **Save failures are visible.** `saveData()`, `saveCFG()` and `saveInProgress()`
  used to swallow every error (`catch(e){}`), so full or blocked storage lost
  workouts without a word. Any failure now raises a fixed alert on every screen
  ("Couldn't save…") with a **Back up** button. The backup is built from
  memory, so it still works while saving fails. The alert clears on the next
  successful save.
- **iPhone "not installed" warning.** On iPhone/iPad outside an installed Home
  Screen app, Train shows a red warning: iPhone erases a site's script-written
  data after 7 days without a visit. It gives install steps and, when there is
  data, a Back up button plus how to restore inside the installed app, because
  Safari data isn't guaranteed to carry over. Dismissing it ("Later") brings it
  back after 30 days, since the risk doesn't go away. It replaces the softer
  install tip on iOS; other platforms keep that tip.
- **Settings → Reports & backup → Data safety.** Shows the days since the last
  backup, whether this browser protects the data (`navigator.storage.persist()`,
  now requested at startup) or, on a non-installed iPhone, the 7-day risk. Also
  a reminder interval of 3/7/14/30 days (`CFG.backupEveryDays`, default 7, which
  was the old fixed value).
- **Backups go where the user chooses.** On phones, Export uses the share sheet
  (iOS: Save to Files / iCloud Drive). Elsewhere it downloads. Files are now
  dated (`gainpath-backup-YYYY-MM-DD.json`). A cancelled share isn't counted as
  a backup. A browser can't write a file on a timer without a tap, so
  "scheduled" means the reminder at your chosen interval plus a one-tap save.
- **Safer restore with undo.** Restoring over existing sessions asks first and
  keeps the replaced data (`gp_pre_restore`). If that copy can't be stored, the
  restore stops and asks for an export first. **Undo last restore** in Reports &
  backup brings it back.
- `npm run test:data` (`scripts/test_data_safety.mjs`, 43 checks) runs as part of
  `npm run precheck`. It drives the real UI with real files:
  - a 400-session lbs user exported, then restored on a fresh device through
    onboarding, record-by-record identical;
  - restore-over-data cancel, restore and undo;
  - a non-backup file rejected;
  - a forced `QuotaExceededError` showing the alert, rescuing an unsaved weigh-in
    through Back up, and clearing;
  - the reminder interval;
  - the iPhone warning and its 30-day return, in WebKit with an iPhone user
    agent.

- **A second, verified copy of your data in IndexedDB.** On first launch the app
  runs this sequence:
  1. Snapshot every `gp_*` key into an IndexedDB `backups` store
     (`pre-idb-2.9.0`, kept for at least two releases).
  2. Copy the keys into a `kv` store in one transaction.
  3. Read them back and compare them key by key, and session by session for the
     history.

  Only a full match enables mirroring. After that, every save also goes to
  IndexedDB. An interrupted or partial copy re-runs next launch. A mismatch
  records `state:'failed'` with the reason, logs it, and changes nothing.
  `localStorage` stays the copy the app reads. IndexedDB is read only if
  `localStorage` has lost the profile while the mirror still has it; the data
  is then written back and the app reloads once. "Erase all data" now clears
  both, so an erase stays erased. Switching reads over to IndexedDB is left
  for a later release, once this mirror has proven itself on real devices.
  `test:data` covers it: fresh user; a 400-session lbs user with custom
  exercises; running twice; dual-write; recovery after `localStorage` is wiped;
  reset; a partially migrated state; and a forced verification failure.

- **Settings → Privacy and `privacy.html`.** An audit of everything the app
  sends, checked against both the code and captured network traffic:
  - **Usage counter** (Cloudflare Worker, `analytics-worker/`): each message is
    exactly `{id, event}`. `id` is a random ID made on the device (`gp_anon_id`),
    and `event` is one of six actions (session start, workout complete, PR,
    program saved, PDF report, backup export). For each ID the worker stores the
    first and last time it was seen, a count per event, and the times of the
    first two finished workouts, plus a monthly PDF-report count. It stores no
    IP address or user agent.
  - **Feedback** (EmailJS): the message, an optional reply address, and the
    user's name, sex, split and experience level.
  - **Native app updates:** the email address entered, with a timestamp.
  - **Other hosts:** the app is served by GitHub Pages and loads Chart.js and
    jsPDF from cdnjs and the EmailJS SDK from jsDelivr. There are no cookies, no
    Google Fonts and no ads.

  The Privacy screen summarises this in all three languages and shows the
  device's random ID, without creating one. `privacy.html` is a standalone
  page, precached for offline use, that says only what the code supports. It is
  linked from Settings and the README. There is **no opt-out for the usage
  counts yet**, and both places say so plainly.
- **Lifting guides (`guides/`) and search/share tags.** Seven short static
  pages answer questions the app already solves: starting weight, dumbbell vs
  barbell, when to add weight, reps in reserve, estimated one-rep max, plate
  math, and coming back after a break. Each explains the rule GainPath itself
  uses, and every worked example was computed by the app's real functions
  (e.g. bench 80 kg × 8 at 3–4 reps left → incline 57.5 kg, dumbbell press
  25 kg per hand). Research is cited only where
  `docs/superpowers/plans/2026-09-25-lift-sync.md` already grades it as a
  study, and heuristics are called heuristics. The pages are plain HTML with a
  shared `guides.css`, no scripts, and link back to the app. `index.html` gets
  a descriptive title, a meta description, a canonical URL, Open Graph/Twitter
  tags, a 1200x630 `images/branding/share.png`, and `SoftwareApplication`
  JSON-LD (price 0, no rating). `sitemap.xml` lists every public page.
  `visual-check` now loads every guide in WebKit at 390px and fails on page
  errors, sideways scrolling, missing tags, a missing app link, broken links,
  or a guide the hub or sitemap doesn't list.

- **Progress photos (Climb → Body, `js/photos.js`).** Add photos from the
  camera or library; each is downscaled to a 1600px JPEG plus a 400px
  thumbnail and kept in its own IndexedDB database (`gainpath-photos`), never
  in localStorage, the workout mirror or the JSON backup, and never uploaded.
  The card says plainly that photos aren't backed up and are lost with the
  phone or its browser data. It shows how much space photos use and how much
  is left, warns when under 100 MB remains, and asks before adding more. Every
  failure (storage full, unreadable file, a write that aborts) shows a "Not
  saved" message; nothing that failed ever reads as saved. Tap a photo to view
  it full size, **Save to Photos** (share sheet on phones, download elsewhere)
  or delete it. **Reset app** erases photos too. Photos are stored as
  ArrayBuffers, not Blobs: WebKit refused a Blob in IndexedDB during testing,
  and an early version then reported the lost photo as saved. `test:data`
  now covers all of this in Chromium and WebKit (16 checks each). The Privacy
  screen and `privacy.html` mention photos, and What's New has a fifth item.

### Fixed
- **Installed-app colours now match the dark theme.** `manifest.json`
  `theme_color`/`background_color` were still the pre-v2.0 light `#EDEBE3`, so
  on Android the splash screen and title bar flashed light cream before the dark
  app appeared. Both are now `#0C1512`, matching `<meta name="theme-color">`.
  Found while writing `RELEASING.md` and logged there as a known issue.
- Export wrote `gp_last_export` before the download without a `try`, so when
  storage was full the one rescue path threw before saving anything.
- Restore accepted any JSON object as a backup (e.g. a random config file). A
  file with neither settings nor history is now rejected before anything is
  replaced.
- Restore trusted the file's cached PRs. PRs and badges are now rebuilt from the
  restored history, as everywhere else.

### Changed
- **CLAUDE.md rewritten short** (635 → 212 lines, 46.0 → 13.4 KB): only
  rules that still apply, each stated once, without the version history; every
  rule that prevents a real past mistake is kept. Developer docs only.
- **The app's JavaScript moved out of `index.html` into 16 files under `js/`**
  (boot, exercises, exercise text, state, i18n, storage, UI core, onboarding,
  math, history, settings, day edit, workout, Climb, data safety, main). The
  code was moved, not rewritten: the files concatenate back to the old inline
  script line for line, and they are plain scripts in the same global scope and
  order, so behaviour is unchanged. Native ES modules were considered and
  rejected: inline `onclick` handlers call ~150 functions by name, and shared
  state such as `CFG`/`ST` is reassigned from several files, which modules
  don't allow. Each file loads with `?v=<APP_VERSION>`, so a new release never
  pairs with a stale cached script, and `sw.js` precaches every file. Verified
  with precheck after every file, the simulate and chaos fuzzers (Chromium and
  WebKit), an offline boot from the precache, and an upgrade from the live
  v2.8.1 (single file, cache `v43`) that keeps the user's workouts and then
  boots offline. `index.html` goes from 1.27 MB to about 120 KB.
- **First run goes from 10 setup screens plus a 12-step tour down to 3 screens.**
  New users reach the core loop (pick a day, start, log sets, finish) straight
  after setup.
  1. Language, first name and sex.
  2. Unit, body weight and experience. Known lifts are behind an optional
     "Know your current lifts?" button.
  3. Days per week, which reveals the suggested split, then **Start training**.

  Removed questions and why:
  - Last name, height, body fat, fitness goal and "last workout" were stored
    but never used by any calculation. Height and body fat are left empty
    rather than defaulting to 175 cm, so Settings → Profile no longer shows a
    number the user never entered. Last name stays editable there.
  - Reps, sets, rest, set style and warm-ups keep the same defaults the old
    screens pre-selected (10 reps, 3 sets, 90 s, straight sets, warm-ups on)
    and live in Settings → Preferences.
  - Gym plates and dumbbells stay in Settings → My gym. The "set up your gym"
    Home banner now waits until the first workout is logged, so it isn't the
    first thing a new user sees.
  - Starting weights always use the estimate for new users. The "enter my own"
    mode is kept for existing users who chose it; everyone can type any weight
    on the set row.

  The tutorial no longer auto-plays after setup. Home shows a "New here? See
  how it works" link until the first workout is logged, and Settings → How to
  use still opens it anytime. Going Back from step 3 and returning keeps a
  hand-picked split. Existing users are unaffected: setup only runs when
  `CFG.setup` is false. 45 strings used only by the removed screens were
  deleted in all three languages.
- **The selected split card in setup had white text on lime,** which fails
  contrast. It now uses `--accent-ink`.
- **The README is short and scannable:** a one-line summary, a screenshot row,
  and grouped feature bullets. Full detail stays in this changelog. It also
  drops the stale "Save" tab and the iPhone advice to restore a backup after
  installing, because workouts carry over. The in-app What's New items are now
  one line each. `images/screenshots/onboarding.png` was regenerated for the
  new first screen.
- `visual-check` and `test:units` drive the new three-step setup. They check
  that the split list appears only after a day count is picked, that known lifts
  are saved, that setup lands on Home with the tour link, and that Back then
  Continue keeps the user's split.
- The Facebook Page token moved from a plaintext file into the macOS
  Keychain (dev tooling, nothing the app ships). `scripts/fb_post.py` reads it
  with `security find-generic-password` and never prints it. The local
  `secrets/save.sh` now writes the clipboard into the Keychain, passing the
  token on stdin so it never appears in a process list, and reads it back to
  confirm. The old `secrets/facebook_system_user_token.txt` has not been
  deleted yet; it's waiting for the owner's go-ahead.
- `eslint.config.js` renamed to `eslint.config.mjs`. It uses ES module syntax,
  so Node printed a `MODULE_TYPELESS_PACKAGE_JSON` warning on every lint run.
  Dev tooling only.
- Tutorial screenshots regenerated with `npm run capture:tutorial`, because the
  Reports & backup screen gained a section. Every spotlight was re-measured,
  and only step 1's box moved (0.2 points).
- `sw.js` `CACHE_NAME` → `gainpath-v44`.

## [2.8.1] - 2026-09-28

### Fixed
- **lbs users got kg-sized defaults (about 2.2× too light).** Built-in exercise
  defaults are written in kg but were used as-is for lbs users, so a new lbs
  user's barbell bench default read "60 lb" and first-time estimates were
  scaled from that. A new `defaultW()` converts built-in defaults to lb
  (rounded to 5 lb) wherever a default feeds a weight. Custom exercises already
  store their default in the user's unit and are left alone.
- **Switching kg ↔ lbs and back changed weights and shrank "My gym".** lbs-entered
  weights came back 0.1 off (225 → 225.1, 165 lb body weight → 164.9), 1.25 kg
  came back as 1.3, and a full dumbbell rack lost 6–8 sizes (and the 25 kg
  plate) because several sizes map to the same size in the other unit. New
  rounding rule: converted weights still round to 0.1 for display, but
  `CFG.unitMemo` remembers each pre-switch value and gear size, so switching
  back restores the exact originals. Anything logged or edited in between
  converts normally, and a converted value shared by two different originals is
  never "restored" to the wrong one. Repeated switching can't drift.
- **Two failed sessions at the lightest weight could propose a 0 kg deload.** It
  now holds instead.
- **Fallback starting estimates landed on weights that don't exist** (14.5 kg per
  hand, a 36 kg barbell). They now snap to the nearest standard dumbbell for
  dumbbell lifts and to a 2.5 kg / 5 lb step otherwise, before snapping to owned
  gear.


### Added
- **`RELEASING.md` and `npm run precheck` (2026-09-28): a written release
  checklist and a single pre-release gate.** Release steps used to live only
  as scattered rules in `CLAUDE.md`, which is how the What's New sheet re-fired
  in v2.0.2 and GitHub releases fell behind at v1.1.1 while `main` was at
  v1.2.6. `RELEASING.md` puts the steps in order: release type, every version
  string location, `sw.js` cache bump, manifest check, docs, checks, then
  commit, push approval, tag and release. `npm run precheck`
  (`scripts/precheck.mjs`) runs `lint` → `test:units` → `visual-check` in
  sequence, stops at the first failure with a banner naming the step, and exits
  non-zero. Dev tooling only: nothing the app ships changed, so there is no
  version bump and no `CACHE_NAME` change.

- **`scripts/fb_post.py` (2026-09-22) — dev tooling for posting to the GainPath
  Fitness Facebook Page.** Subcommands `check`, `post`, `get` and `delete`,
  pinned to Graph API v26.0, supporting text, link and photo posts and
  scheduling (10 minutes to 75 days ahead). Every write is a dry run that
  prints exactly what would be sent unless `--yes` is passed, so the
  draft-then-approve rule for public posts is enforced by the tool rather than
  by memory. After a post it re-fetches what Facebook stored. It reads the
  system-user token from `secrets/` and never prints it; it shells out to
  `curl` (token on stdin, not in argv) because the python.org Python on this
  machine has no CA bundle and fails TLS verification. Used to schedule the
  first Page post. Nothing here touches `index.html`, `sw.js` or anything the
  app ships, so there is no version bump and no `CACHE_NAME` change.

### Changed
- **All weight formulas now live in one section of `index.html` (2026-09-28).**
  The estimation, progression and conversion code was spread across four places
  in the file, mixed in with UI code. It is now one block, between
  `// ═══ GAINPATH MATH` and `// ═══ END GAINPATH MATH ═══`, with no DOM access,
  storage writes or UI strings. That block covers starting-weight estimates,
  related-lift sync, RIR progression, body-weight scaling, rep re-targeting,
  ease-back after a break, gear snapping and kg↔lbs conversion. Code was moved,
  not rewritten. A line-by-line comparison of the old and new file shows the
  same lines in a new order, except that `convertUnits()` is now split in two:
  `convertUnitData()` (data only, inside the section) and a `convertUnits()`
  wrapper that recomputes PRs/badges and saves in the same order as before.
  `stepWeight`, `feelChip`, `dismissSync` and the label maps moved just outside
  the section because they are UI. No behaviour change: all 178 existing unit
  tests pass, and `simulate` and `chaos` are clean. `sw.js` `CACHE_NAME` bumped to
  `gainpath-v43` because `index.html` changed; `APP_VERSION` is unchanged because
  nothing is user-visible.
- **`npm run test:units` now covers every formula in that section (248 checks,
  up from 178).** New cases cover zero and missing history, missing or invalid
  body weight, very light and very heavy lifters, women's defaults,
  bodyweight-only users, timed holds, lbs users, gear snapping, and kg↔lbs round
  trips over history, weigh-ins, machine bases, baselines, day plans, custom
  exercises and gear. A new check fails if the math section ever gains DOM,
  storage or UI calls. The bugs these tests exposed are fixed above; the
  `known('Bn', …)` helper stays for recording future found-but-unfixed bugs.
- `.gitignore` now ignores `secrets/`, where the Facebook token lives.
- `CLAUDE.md` documents `fb_post.py` and the token-handling rules, and records
  the v2.6.5 convention that mid-workout edits are session-only (that note was
  written during v2.6.5 but never committed).

## [2.8.0] - 2026-09-25

### Added
- **Related lifts inform each other's starting weight.** `getAIEstimatedWeight()`
  used to ignore logged history entirely. It only mapped the four onboarding
  baseline numbers onto whole muscle groups with one flat multiplier, so an
  80 kg barbell bench still produced a 10 kg first dumbbell press, and a 60 kg
  lat pulldown produced "48 kg per hand" for dumbbell rows. A first-time lift is
  now estimated from the strongest related free-weight lift in estimated-1RM
  space (`LIFT_REL`, `liftStrength()`, `liftEstimate()`):
  - Epley with reps capped at 12, plus the last-set RIR rating.
  - Evidence decays 1%/week past 4 weeks (floor 0.85).
  - Per-pattern ratios from comparison studies where they exist: dumbbell
    bench at 72–83% of barbell for both hands, incline at ~0.8 of flat, front
    squat at ~0.8 of back squat.
  - A barbell↔dumbbell stability curve, so stronger lifters get a
    proportionally smaller dumbbell share.
  - Confidence discounts for different equipment, isolation vs compound, and
    cross-pattern links (OHP, row and deadlift from bench/squat, used only
    when a pattern has no data of its own).
  - Converted back at the planned reps with 3 reps in reserve, then snapped to
    owned gear.

  The onboarding baseline is a seed that logged lifts supersede. **Cable
  lifts** are included as a lower-confidence ballpark (×0.85 from another
  cable, ×0.75 from a free weight), because stack numbers vary by station.
  The direction is one-way: a cable number never feeds a free-weight estimate
  (with strongest-wins selection, a heavy-numbered stack would otherwise
  inflate it), and cable lifts never get a sync chip. The onboarding lat
  pulldown now seeds cable pulls only, not dumbbell rows. Plate-loaded
  machines and bodyweight moves stay excluded and keep the old estimate; the
  per-muscle-group baseline mapping now applies only to them.
- **Bodyweight moves count toward weighted estimates, scaled by your body
  weight.** Push-ups, dips, pull-ups, chin-ups, inverted rows and pike
  push-ups (plus the machine-assisted pull-up and dip) are now sources.
  - The load is the share of body weight moved, plus added weight or minus
    assistance, using the weigh-in from that session's date (`bwAt()`).
  - Shares: push-up ≈64% (≈70% feet-elevated; Ebben 2011), dips/pull-ups
    ≈90% (body minus the arms), inverted row ≈65% (69–73% measured with the
    body parallel to the floor, discounted for less-horizontal setups),
    pike push-up ≈70%.
  - Confidence is ×0.85.

  So 20 push-ups suggest a heavier first dumbbell press for a 90 kg lifter
  than for a 70 kg one, and 8 pull-ups now estimate a first lat pulldown.
  Lower-body bodyweight moves are deliberately not sources, since the body
  moves in the barbell squat too. Only a logged weighted lift retires the
  onboarding baseline, not push-ups. Design notes:
  `docs/superpowers/plans/2026-09-25-lift-sync.md`.
- **Sync chip for lifts logged far below their relatives** (`syncSuggest()`).
  It appears when a lift's own e1RM is under 75% of what related lifts imply.
  It's an Apply/Dismiss chip like the progression one and takes precedence over
  it. Own history is never overwritten, a weaker related lift never lowers a
  stronger one (a logged weight only proves a lower bound on strength), and a
  last-set rating of 1–2 reps left or failure suppresses it. Dismissals are
  remembered per exercise in `CFG.syncDismiss` and resurface only if the
  estimate rises 10%+.

- **Smith machine lifts join the related-lift model.** Every Smith exercise
  uses one guided bar, so Smith↔Smith converts at high confidence (×0.95)
  and Smith↔free weight at ×0.85. Cotterman 2005 gives Smith bench 1RM ≈
  0.95 × free − 6.76 kg, so the ratio is 0.88. Smith squat ≈ free weight.
- **Ease-back-in chip after 4+ weeks off an exercise** (`breakSuggest()`):
  −10% for 4–8 weeks, −15% beyond, snapped down, Apply/Dismiss only. It takes
  precedence over the sync and effort chips. The 4-week threshold is from
  Bosquet 2013 (meta-analysis: maximal strength essentially unchanged for
  ~4 weeks of cessation). The size is a conservative heuristic, since no
  primary source pins it.
- **Changing the rep target re-targets the carried weight**
  (`carriedWeight()`). Last session's weight used to carry over unchanged
  when the Settings rep preference or a day-plan rep count changed, so 60 kg
  × 10 stayed 60 kg for sets of 5. It's now converted through the same Epley
  relation as `e1rm()` (reps capped at 15), so 60 kg × 10 becomes ~68.5 kg × 5.
  Pyramid, bodyweight and timed holds are untouched.
- **Default weights scale with body weight** when no related lift is logged
  (`bwScale()`): body mass^0.55 for men and ^0.50 for women relative to a
  75/60 kg reference, clamped 0.75–1.25×. The exponents are measured
  general-population allometric values, not the theoretical 0.67. Until now
  the README said starting weights used "your body stats", but the fallback
  never read body weight.

### Changed
- **Weight suggestions now sit above the sets, not below Add Set.** Both the
  related-lift sync chip and the last-set effort (RIR) chip used to render at
  the bottom of the exercise card, easy to miss until after the first set was
  logged at the old weight. They now appear directly above set 1.

### Fixed
- **Switching kg ↔ lbs only relabelled every stored number**, so an 80 kg
  bench became "80 lbs". `convertUnits()` now converts all of them: history,
  weigh-ins, profile, machine base weights, onboarding baseline, day plans,
  custom exercises, sync dismissals and an in-progress workout. Logged
  weights keep 0.1 precision. Owned plates and dumbbells map to the nearest
  real size in the new unit. PRs and badges are re-derived. The Settings
  body-weight field refreshes too, so leaving Settings can't log the old
  number as a weigh-in.
- **Women got men's default weights on swapped-in and custom-day
  exercises.** The shared pool keeps each exercise's first definition (the
  men's program). `poolEx()` now uses the women's program default when one
  exists.
- **Profile body weight was frozen at the onboarding value.** Weigh-ins never
  updated it, and editing it in Settings never logged a weigh-in. Body weight
  now has one source, the latest weigh-in by date (`curBW()`). Logging,
  deleting, importing and loading all re-sync `CFG.bw` (`syncBW()`, which also
  re-derives badges). A Settings edit logs today's weigh-in, and onboarding
  logs the first one.

## [2.7.0] - 2026-09-25

### Changed
- **Climb charts only draw when there's a line to draw.** Before any workout
  the Strength segment showed its lift and metric pickers above an empty chart
  box, and after one session it plotted a lone dot on invented axes. Now there
  are three states: nothing logged → a single "Your climb starts here" card
  with a Go to Train button (no pickers, no axes); one logged day for the
  selected lift → a "Starting point" card with the value, metric and date;
  two or more → the chart. Body weight follows the same rule — the chart
  appears from the second weigh-in, with a hint after the first.
- **The Strength picker lists the lifts you've actually logged**, grouped by
  muscle (`<optgroup>` in `MG_LIST` order) and defaulting to the most-logged
  one, instead of four fixed barbell "bellwether" lifts — anyone training with
  dumbbells or machines previously got an empty chart forever. The list is
  rebuilt on every visit (`chLifts()`), keeping the current pick if it still
  exists. `PR_KEY_LIFTS` stays, since the deload check still uses it.
- **Charts open on the last 30 days, with 1M · 3M · 6M · All range chips**
  (`chWindow()`, `rngChips()`, shared `ST.chRange`). The chips only appear once
  the data reaches back more than a month; before that there's nothing to
  choose between. A windowed chart spans the whole window on its x axis, so
  a quiet week still reads as a gap. Waypoint flags are computed over the full
  history, so a range starting mid-climb doesn't flag its first point as a new
  best. A range with fewer than two points says so instead of drawing one dot.

### Added
- **Facebook page invite on the "Session done!" screen** — a small card below
  Share / Back to home asking users to like the GainPath Fitness page, linking
  to it in a new tab. Shown after every workout; strings in all three languages.
- `test:units` cases for `chLifts()` (only plottable lifts, most-logged first)
  and `chWindow()` (no window for ≤1 month of data, 30-day default, All).

### Other
- README "What's new" rewritten for v2.7.0 (v2.6.6's bullets folded into
  Features), progress screenshot and the tutorial's Climb screenshot
  regenerated (spotlight re-measured, unchanged), `CACHE_NAME` → v41.

## [2.6.6] - 2026-09-22

### Fixed
- **Plate calculator used the wrong bar/frame weight on machines (2026-09-24).**
  The bar/frame field is meant to default to the machine's saved base weight
  (e.g. Hack squat at 38.5kg) or 20kg/45lb for a barbell, but it was only reset
  when restoring an in-progress workout. Whatever value an earlier exercise left
  in it carried over, so after a barbell lift a machine showed the 20kg Olympic
  bar and the per-side plates were computed against the wrong base. It now
  resets every time the calculator opens. Covered by new `test:units` cases.
- **Exercises on the same machine now share one base weight (2026-09-24).**
  Base weight was saved per exercise name, so the Smith machine lifts (nine of
  them) and Hack squat / Hack squat calf raise each asked for the same
  machine's weight separately, and could disagree. They now share one entry
  ("Smith machine", "Hack squat"): you're asked once, and Settings lists one row
  per machine. Existing per-exercise values are folded into the shared entry on
  load and on backup restore (the first value found wins; an existing shared
  value is never overwritten). Other machines stay per-exercise.

### Added
- **Settings → About** — a tenth Settings section showing the app version
  you actually have installed (`APP_VERSION`), plus a "What's new" button
  that reopens the same sheet returning users see automatically, and a link
  to the full `CHANGELOG.md` on GitHub. Requested because the auto-shown
  "What's new" sheet only ever appears once per release and there was no way
  to check the current version or recent history on demand.

### Changed
- **Apple Watch sync's setup walkthrough now flags a known iOS 27 issue.**
  Apple appears to have tightened when the "Start Workout"/"End Workout"
  Shortcuts actions are allowed to run — community reports describe
  shortcuts triggered via URL/automation (rather than opened and run
  manually) now failing with "This action could not be run with the current
  user interface," which matches how `healthSyncTrigger()` invokes them
  (`shortcuts://run-shortcut?name=...`). Investigated a possible fix
  ("Continue Shortcut in App," Apple's own documented action for forcing
  Shortcuts to the foreground before a UI-dependent action runs) but left it
  out of the instructions: it wasn't findable in the standard action picker
  when tested, so it may be scoped to widget-editing contexts rather than
  generally available, and we don't want to send users chasing an action
  they can't find. The in-app note now just flags the issue and links to the
  feedback form so real device reports can inform an actual fix. README's
  Apple Watch sync section gets the same one-line caveat.

## [2.6.5] - 2026-09-21

### Fixed
- **Picking a different exercise mid-workout no longer rewrites the day you
  organized.** Before pressing Start, arranging a day (reorder, swap, delete,
  planned sets/reps/weight) is meant to stick, and it still does. But once the
  workout was running, going back to do another exercise first (or swapping or
  deleting one) ran through that same save path, so a one-off change for
  today's session permanently replaced the saved day. Mid-workout edits now
  change only the running session: `commitDayEdit()` and `closeDayEdit()` no
  longer write `customDays`/`dayLinks`/`dayPlan` in their mid-workout branches.
  The session itself is unaffected, since `renderEx()` already saves it to the
  in-progress snapshot, so relaunching the app mid-workout still restores the
  new order.

### Changed
- `npm run test:units` covers this: it organizes a day, starts it, does a
  mid-workout reorder and a delete, and asserts the saved day (in `CFG` and in
  `localStorage`) is untouched while the running session and its snapshot
  reflect the change.

## [2.6.4] - 2026-09-14

### Fixed
- **Tutorial spotlights pointed at the wrong thing on iPhone.** Each tutorial
  step's highlight is an SVG stretched to `.tut-ss-wrap`
  (`preserveAspectRatio="none"`) over an `object-fit:cover` screenshot, so the
  two only line up when the wrap is exactly 390:844. The wrap got that ratio
  from `aspect-ratio` plus `max-height:54vh`, and WebKit — the only engine on
  iPhone — doesn't carry a max-height across the ratio to the width: the wrap
  stayed full-width (358x456 on a 390x844 phone), the screenshot was cropped,
  and every spotlight drifted 4–7 points off its target (step 1 highlighted
  the gap between two day cards). Chromium does carry it, which is why desktop
  checks never saw it. The wrap now sets its width explicitly
  (`min(100%, 54dvh × 390/844)`, with a `vh` fallback) and lets `aspect-ratio`
  derive the height, which both engines agree on. Found while checking layouts
  for the iPhone 18 Pro and the iPhone Duo's short 466x678 / 890x626
  viewports, where the crop was worst (only ~35% of the screenshot visible).

### Changed
- **`npm run visual-check` now also runs the tutorial in WebKit** at 390x844
  and at the iPhone Duo's folded (466x678) and unfolded (890x626) viewports,
  failing if any step's screenshot isn't 390:844 or runs off-screen.

## [2.6.3] - 2026-09-10

### Fixed
- **Rest-timer alert was silent after backgrounding the app** (e.g. switching
  to watch a video mid-rest, then returning). The "Rest over — back to work!"
  banner appeared, but the beeps didn't play. Root cause: browsers
  auto-suspend the Web Audio `AudioContext` when a tab/PWA is backgrounded to
  save power. The `visibilitychange` handler already correctly detected a
  rest that finished while hidden and fired the catch-up alert, but never
  resumed the suspended context first, so the beeps were scheduled against
  dead audio. Fixed by calling `ensureAudio()` before `finalRestAlert()` in
  that handler. Also added a belt-and-suspenders `armRestAudioKick()`: some
  browsers only honor `AudioContext.resume()` inside a direct user gesture,
  not a `visibilitychange` event, so a one-shot tap/touch listener is now
  armed for the duration of a rest and resumes audio on the very next
  interaction, guaranteeing at minimum the *next* countdown's beeps are
  audible even if the catch-up beep was itself blocked.

### Added
- **`npm run ios-chaos`** (`scripts/ios_chaos.mjs`) — `chaos`'s Gremlins horde
  driven against real Simulator Safari via the same Appium/XCUITest
  scaffolding as `ios-verify`, instead of desktop Chromium/WebKit. The horde
  itself runs at native in-page speed regardless of engine (only one
  WebDriver round-trip to start it and await completion), so this trades
  volume for the real rendering/hit-testing engine desktop WebKit can't
  exercise. `COUNT` defaults to 2000 (matching `chaos`'s desktop default),
  verified clean at both count=100 and count=2000 (zero failures, no hang)
  — see the CLAUDE.md dev-tooling note for the native permission-dialog risk
  this still carries structurally, even though it didn't occur.

## [2.6.2] - 2026-09-09

### Fixed
- **Black bar below the bottom nav on notch/Dynamic-Island iPhones (iPhone 15
  and newer), still visible after v2.4.1/v2.4.2's nav fixes.** The
  `<meta name="viewport">` tag never included `viewport-fit=cover` — absent
  it, iOS resolves every `env(safe-area-inset-*)` to `0px` and confines the
  page to the "safe" rectangle instead of extending it to the true screen
  edges, regardless of any CSS written against those variables. `.bottom-nav`
  and `.app.has-nav .screen.active` were already correctly written against
  `env(safe-area-inset-bottom)` (added in v2.4.2) — that math was silently a
  no-op on real hardware the whole time, and the home-indicator strip below
  the nav was unpainted OS canvas, not app content. Fixed by adding
  `viewport-fit=cover` to the viewport meta; no other change needed since the
  safe-area CSS was already in place waiting for it. The status bar area is
  unaffected — `apple-mobile-web-app-status-bar-style="default"` reserves
  that space independently of `viewport-fit`. Not verifiable with the
  existing Playwright test scripts (`env(safe-area-inset-*)` only reports
  non-zero on real iOS hardware/Simulator, never desktop WebKit) — confirmed
  instead from [WebKit's own documentation](https://webkit.org/blog/7929/designing-websites-for-iphone-x/)
  and needs a real-device check to close out.

### Added
- **`npm run chaos`** (`scripts/chaos.mjs`) — blind monkey/chaos testing via
  [Gremlins.js](https://github.com/marmelab/gremlins.js), complementary to
  `npm run simulate`. Where `simulate` is semantic (it calls real
  window-scope functions in random order, so it only ever catches the two
  invariants it was written to check), `chaos` clicks, taps, fills forms,
  and scrolls at random DOM coordinates regardless of what's there, across
  six seeded starting screens (home, day-edit, active workout, Settings, and
  the mid-workout organize/cancel sheets from the v2.5.0-v2.6.0 redesign) in
  both Chromium and WebKit — the class of bug neither invariant check would
  think to look for, at thousands of actions per second. A run is clean if
  nothing throws; failures print the seed for exact replay
  (`SEED=<n> npm run chaos`).
- **`npm run ios-verify`** (`scripts/ios_verify.mjs`) — drives actual iOS
  Simulator Safari via Appium's XCUITest driver, for the one thing
  `chaos`/`simulate` structurally can't do: `env(safe-area-inset-*)` only
  ever resolves non-zero on real iOS hardware/Simulator, never desktop
  WebKit, so this is the only automated way to see the effect of the
  `viewport-fit=cover` fix above. Loads the app past onboarding and screenshots
  it. Real hardware-accurate rendering; needs Xcode + a booted Simulator, and
  is noticeably heavier than the other two scripts — treat it as a
  deliberate, occasional check, not routine tooling.

## [2.6.1] - 2026-09-06

### Fixed
- **Settings changes are now saved the instant you make them, not only when
  you tap the sub-screen's back arrow.** Every preference (reps target, rest
  timer, sets, warm-up, set style, rest sound, wake lock, health sync, and
  "My gym" plate/dumbbell inventory) previously only updated the in-memory
  config; `saveCFG()` ran solely from `closeSettingsSection()` on the
  explicit back tap. If the PWA was backgrounded or killed before that tap —
  routine on iOS: swipe to Home, take a call, switch apps — the change
  silently reverted on relaunch, with no error shown. This is the same class
  of bug fixed for the workout screen in v2.4.1, just never applied to
  Settings. "My gym" plate/dumbbell chips get the same fix even though they
  weren't backed by a `setSetting*` function at all — they only toggled a
  CSS class and were read from the DOM by `collectSettingsFields()` on exit
  — because they're what `roundToGymWeight()` uses to decide what weight a
  workout can actually propose.
- **Weight/rep/set numbers typed on the day-edit screen now persist as that
  day's plan, not just for an immediate "Start workout."** They already
  carried correctly into a workout you started right away, but backing out
  of day-edit without starting ("save it for the day") discarded them
  entirely — `closeDayEdit()` only ever persisted the exercise
  selection/order to `CFG.customDays`, never the per-exercise
  `plannedW`/`plannedR`/`plannedSets`, which lived solely on the throwaway
  `ST.editList` and vanished the moment the screen closed. A new
  `CFG.dayPlan` map (alongside `customDays`/`dayLinks`, same
  "sticks until you change it again" contract, cleared by Reset) now
  remembers those overrides per day/exercise; `getEffectiveDayExercises()`
  applies them wherever a day's exercise list is built.
- **Changing your preferred reps in Settings now applies even to exercises
  you've already logged before.** `buildSets()` ranked `getSavedReps()` (the
  rep count from your actual last session) above `CFG.prefReps`
  unconditionally, so a Settings change only ever affected an exercise you'd
  never done — for anything with history it had no visible effect at all,
  which is what most exercises have most of the time. `CFG.prefRepsChangedAt`
  now stamps the date of the Settings change; `getSavedReps()` ignores any
  logged session on or before that date, so the new preference wins
  immediately. Logging a session after the change resumes normal carry-over
  from then on, same as before.
- **Switching kg/lbs in Settings → Preferences no longer leaves "My gym"
  showing the wrong unit's plates.** `setSettingUnit()` updated `CFG.unit`
  but never re-ran `renderGymSettings()`, whose chip ids are keyed by each
  unit's own denominations (kg and lbs aren't just relabeled numbers) —
  found by the new randomized simulator below toggling unit and "My gym" in
  the same run, which crashed reaching for a chip id that no longer existed
  for the new unit.

### Added
- **`npm run simulate`** (`scripts/simulate.mjs`) — a seeded, randomized
  fuzzer that repeatedly drives real Settings and day-edit interactions
  (through the actual window-scope functions, in both Chromium and WebKit)
  in random order and combinations, including simulated app-kill-and-relaunch
  mid-session, and checks two invariants: every Settings change is reflected
  in `localStorage` the instant it's made, and whatever a day-edit session
  ends with (Start / Save-without-starting / Reset) is exactly what
  re-opening that day or relaunching the app shows afterward. Built in
  response to the three bugs above; already caught the "My gym" unit-switch
  bug during development. A failing run prints its seed so it can be
  replayed exactly (`SEED=<n> npm run simulate`).

## [2.6.0] - 2026-09-04

### Changed
- **Redesigned mid-workout exercise management.** The back button on the
  workout screen no longer ends the workout — it opens the "remaining
  exercises" screen (previously reached via a separate reorder icon, which is
  now removed). On that screen:
  - **Drag-to-reorder and the tap-to-expand sets/reps/weight editor are gone
    mid-workout.** Tapping an exercise now opens a "Jump to this exercise
    now?" popup with "Do it now" / "Go back" — confirming moves it to the
    front of the remaining queue and returns straight to the workout screen
    on it, which covers the same need reordering used to (pick what's next)
    in one tap instead of a drag. Swipe-right-to-swap and swipe-left-to-delete
    are unchanged. The pre-workout day editor and the custom-program builder
    (the same shared screen in its other two modes) are untouched — both
    still drag-reorder and tap-to-expand exactly as before.
  - **The top-left button is now a red X that cancels the workout**, in place
    of the old back arrow. Tapping it opens a new warning sheet ("Cancel this
    workout? All progress from this session — every set you've logged — will
    be lost. This can't be undone.") instead of the plain browser `confirm()`
    dialog the app used previously, so it can't be dismissed by reflexively
    tapping through a native OK/Cancel prompt.

## [2.5.0] - 2026-09-02

### Added
- **Preferred reps now offers 6, 8, 10, 12, 15 and a Custom option.** The
  picker was fixed at 8/10/12, which excluded both strength (≤6) and
  higher-rep hypertrophy/endurance (15+) work — and there was no way to
  express anything else at all. "Custom" opens a number field that accepts
  any target from 1 to 50. The onboarding picker (`OB.reps`) and the
  Settings → Preferences picker (`CFG.prefReps`) now share one implementation
  (`REP_PRESETS`, `renderRepOpts`, `setRepsPreset`, `openRepsCustom`,
  `updRepsCustom`, `commitRepsCustom`) so the two can't offer different
  choices or drift apart, and both write the same stored value. Only that
  number is persisted: "Custom" is the highlighted chip whenever the stored
  value isn't one of the presets, so a custom target comes back correctly
  after a reload with no extra flag to keep in sync. New `pref_reps_custom`
  and `ph_custom_reps` strings in English, Japanese and Korean.

### Fixed
- **Reps and weights edited before a workout started were thrown away.** The
  owner-reported symptom — "I modified the reps and weight of multiple
  exercises on the pull day screen, but nothing followed when I pressed
  Start" — turned out to be two independent defects, both of which only bite
  a user who already has history for the exercise:
  - `buildSets()` computed its rep target as
    `getSavedReps(name) || ex.plannedR || CFG.prefReps`, ranking last
    session's carried-over reps *above* the rep target the user had just
    typed on the day-edit screen. Any exercise with a previous session
    therefore silently ignored the new value. The explicit plan now comes
    first (`ex.plannedR || getSavedReps(name) || CFG.prefReps`), and
    `plannedFor()` — which draws that screen — was given the same precedence,
    so the number shown before starting is the number the workout builds
    with. An exercise the user doesn't touch still carries last session's
    reps forward exactly as before.
  - Every field on the day-edit screen commits on `change`, which fires on
    **blur** — i.e. on the very tap that moves the user into the next input.
    `updPlannedEx()` responded by calling `renderDayEdit()`, which rebuilds
    `#de-list` wholesale, so that tap's target was ripped out of the DOM
    mid-gesture and whatever was typed into it went nowhere. In practice the
    *second* field edited on any row was always discarded (reps then weight →
    weight lost; weight then reps → reps lost), and focus fell back to
    `<body>`. `updPlannedEx()` now updates state and patches only the derived
    text (`refreshDERow()` — the row's "N sets" summary and the pyramid rep
    preview, hence the new `de-sub-*`/`de-pyr-*` ids), leaving the inputs
    standing. `updDEBWMag()` gets the same treatment, still redrawing on the
    one case that genuinely changes the row's shape (a magnitude of 0 flips
    the mode to BW and removes the input).
- **The machine base-weight prompt discarded a planned weight too.**
  `saveMW()` rebuilds a plate-loaded machine's sets once its tare weight is
  known, but sourced the weight as `getSavedWeight() || getAIEstimatedWeight()`,
  ignoring `ex.plannedW`. On a legs day, answering the machine prompt at the
  start of a session wiped the weight typed moments earlier on the day-edit
  screen. It now uses the same precedence `startDay()` does.

### Tests
- `npm run test:units` gains 20 cases covering the above: that committing one
  day-edit field leaves the row's other inputs alive in the DOM, that both
  fields edited on a row are recorded, that the typed reps/weight/set count
  are what the workout starts with while an untouched exercise still inherits
  last session's reps, that `saveMW()` preserves a planned weight, and that
  the rep picker offers identical options in both places, stores presets and
  custom values correctly, recovers a custom value from `CFG.prefReps` alone
  after reopening Settings, and feeds a custom target through to `buildSets()`.

## [2.4.2] - 2026-08-29

### Fixed
- **Bottom nav still floated mid-content on iOS after v2.4.1's fix.** The
  `translateZ(0)` GPU-layer hint reduced but didn't eliminate the WebKit
  fixed-element-detaches-during-scroll bug — the nav could still render as a
  detached, rounded, shadowed layer instead of staying flush with the
  viewport edge. The actual trigger is elastic overscroll ("rubber-band")
  bounce past the top/bottom of the page, which is what puts a
  `position:fixed` + `transform` element into this bad compositing state in
  the first place; `overscroll-behavior-y:none` on `html`/`body` removes the
  bounce entirely instead of trying to out-hint the layer WebKit builds once
  it happens.
- **Bottom nav blocked the bottom of the screen during an active workout.**
  `.app.has-nav .screen.active` reserved a hardcoded `86px` of bottom padding
  for the nav, but `.bottom-nav`'s own bottom padding adds
  `env(safe-area-inset-bottom)` on top of that — on any notch/Dynamic-Island
  iPhone (safe-area-inset-bottom ~34px), the nav is taller than the space
  reserved for it, so its own safe-area padding covers the last ~34px of
  screen content instead of sitting past it. Most visible on the rest
  screen's "Next set"/"Up next" card, which sat right at that reserved edge.
  Fixed by including `env(safe-area-inset-bottom)` in the reserved padding so
  it always matches the nav's real height.

## [2.4.1] - 2026-08-28

### Fixed
- **Bottom nav no longer floats mid-content on iOS.** `.bottom-nav` is
  `position:fixed` over a plain document-scrolling layout with no compositing
  hint, which is the standard trigger for WebKit's fixed-element-detaches-
  during-momentum-scroll bug. Not scoped to any one screen — it could happen
  on any screen tall enough to scroll (the long "choose a body part" list just
  made it easy to reproduce). Fixed by promoting `.bottom-nav` to its own GPU
  layer with a `translateZ(0)` transform hint.
- **Switching tabs mid-workout no longer ends the workout.** The bottom nav
  was hidden for the entire duration of a workout (`wo`/`rest` were in
  `NO_NAV_SCREENS`), so the only way off those screens was the back arrow,
  which calls `goHome()` — and `goHome()` treats leaving those screens as
  explicitly ending the workout (confirm dialog + `clearInProgress()`). The
  nav now stays visible during `wo`/`rest`; tapping Days/Climb/PRs just
  switches screens without touching `ST`/`gp_wip`, so the workout (and its
  elapsed timer) keeps running underneath exactly as it already does across a
  manual pause. Tapping Train again while a workout is active returns to the
  live workout screen (resuming mid-rest into the rest screen if that's where
  the countdown still is) instead of the dashboard — there's nothing useful to
  show on the dashboard while a workout is in progress. The explicit "End
  workout" confirm on the back arrow is unchanged and is now clearly a
  separate action from navigating away. The short modal-like sub-screens
  (`mw`/`fsw`/`exfeel`/`plate`/`feel`/`sum`) still hide the nav, unchanged.

## [2.4.0] - 2026-08-21

### Added
- **Sets can be added and removed mid-workout.** Until now the set count was
  fixed the moment `buildSets()` ran, from `ex.plannedSets || CFG.prefSets`;
  the only mid-exercise change available was "Drop", which appends a lighter
  drop set. Every un-logged set row now carries a delete button, and an
  **Add set** button under the list appends a work set cloning the last one's
  weight and reps (pyramid exercises continue their ramp by
  `weightIncrement()`, snapped through `roundToGymWeight()` like every other
  proposed weight).
- Removal is deliberately refused on **logged** sets — `ST.prs` is derived from
  logged work, so silently dropping a completed set would strand a PR — and a
  lift always keeps **at least one work set**, so it can never become
  unloggable. Un-logged warm-ups are removable. Rows that can't be removed
  render the button as a hidden placeholder so the Log column stays aligned.
- **Onboarding now asks which plates and dumbbells you own** (new step 8 of 10,
  between Session preferences and Starting weights). It reuses the same
  denominations as Settings → My gym and is optional — leaving everything off
  keeps the existing "unrestricted, standard-gym" assumption. Previously this
  inventory existed only in Settings, so a new user's first session was
  snapped by `roundToGymWeight()` against an empty inventory (a no-op) until
  they happened to find that screen.
- The gym step's i18n keys are its own (`obgym_*`) rather than the shared
  Settings strings, because those strings embed the unit `<span>` **by id** —
  reusing them would have put duplicate ids in the DOM.
- **Existing users get a one-time Train-tab nudge** pointing at Settings →
  My gym when both inventories are empty, since they never saw the new step.
  It sits lowest in `renderHomeBanners()`'s priority chain (install → backup →
  deload → gym) and is dismissed via `CFG.gymNudgeDismissed`. Its "Set up"
  button routes through `openSettings()` first: the gym screen's back button
  runs `collectSettingsFields()`, which reads every settings input, so
  arriving directly would have blanked the fields `openSettings()` populates.
- A twelfth tutorial step covering adding and dropping sets.

### Changed
- **The tutorial was rebuilt.** Half its screenshots (day editor, plate
  calculator, program builder, rest timer, workout) predated the v2.x visual
  refresh, the rest had been regenerated without re-measuring the spotlight
  rectangles, and one step reused the home screenshot rather than showing its
  own screen. The worst offender was the "Reports & backups" step: its
  screenshot is the Settings menu, but its highlight sat at 62.9–70.7% —
  around Apple Watch sync — while the row it describes is at 24.5–31.0%. The
  bottom-nav highlights were each off by a percent or two in the same way.
  All twelve screenshots are recaptured and every spotlight coordinate is now
  **measured from the same live DOM the screenshot is taken from**, by the new
  `scripts/capture_tutorial.mjs`, so the two can't drift apart again. Tooltip
  positions are likewise computed from measured tooltip heights so none covers
  the control it describes.

### Fixed
- **Set rows no longer overflow the card on phone-sized screens.** A
  plate-loaded row carries up to ten controls, and at 390px it already
  overflowed by 3px, at 375px by 18px, and at 320px by 73px — clipping the Log
  button off the right edge. The row is now tightened below 400px, drops the
  redundant unit label there (the unit is shown throughout the rest of the
  app), and drops the plate-calculator button below 340px, where a clipped
  unreachable button is worse than an absent one.
- **The weight input no longer clips long values.** `.wi` was a fixed 44px, so
  a 3-digit decimal weight such as `137.5` was cut off at *every* width,
  including desktop. It is now elastic (`flex:1 1 44px`), absorbing the row's
  spare space — which `.log`'s `margin-left:auto` previously swallowed. Values
  up to five characters render in full at 360px and above; at 320px a
  five-character weight still clips by ~2px.
- README: the Settings section still described five bottom tabs including
  Save, and undercounted the settings menu.

### Dev
- `npm run visual-check` now gates the set-row layout (no overflow, no clipped
  input, all rows one line, add/delete controls present) at 360/375/390/430px,
  the onboarding gym step, the gym nudge, and tutorial integrity (step count,
  no broken or reused screenshots, no tooltip covering its own spotlight).
- `npm run test:units` covers `addWorkSet`/`delSet`, including the logged-set
  and last-work-set guards.
- New `scripts/capture_tutorial.mjs` regenerates the tutorial screenshots and
  their spotlight coordinates together.

## [2.3.0] - 2026-08-20

### Changed
- **The all-time personal-record list on the PRs tab is now grouped by muscle
  part instead of being one flat alphabetical list.** With 221 built-in
  exercises a well-used account can hold dozens of PRs, and a single A-to-Z
  run of cards was unreadable — you had to scroll past every chest lift to
  find a squat. Records are now bucketed by each exercise's `mg` and rendered
  in `MG_LIST` order (chest → back → shoulders → arms → legs → core), which
  matches how the rest of the app orders body parts, rather than
  alphabetically.
- Each muscle section is a collapsible header showing the number of records
  held for that muscle and its heaviest lift, and **starts collapsed**, so the
  whole tab fits on one screen. Opening a section renders exactly the same PR
  cards as before, with the same tap-through to each record's timeline.
  Open/closed state lives in `ST.prOpenMG` and survives navigating away and
  back within a session.
- Exercises whose muscle group can't be resolved (a deleted custom exercise
  still referenced by a historical PR) fall into an "Other" section listed
  after the known groups, so no record can be hidden by the grouping.

- **The Progress (Climb) tab is one segment at a time — Strength, Balance or
  Body — instead of three panels stacked end to end.** Measured with 68 logged
  sessions it ran 3,251px, roughly four phone screens; it is now 1,342px. Only
  the visible segment renders, because a Chart.js canvas sized inside a
  `display:none` parent comes out 0px wide, so each segment draws on the way in
  rather than all three up front. The chosen segment persists for the session.
- **Session history moved from the Progress tab to the Days tab.** It browses
  logged sessions, which is what the Days tab is for, and it was the single
  biggest contributor to the Progress tab's length while the Days tab was half
  empty below the calendar.
- **Session history and the body-weight log now show the most recent 8 with a
  "Show all" button.** Both grow without bound — an exercise trained weekly for
  a year is 50+ cards. The weigh-in list was already cut off at 8 but had no way
  to reach anything older, so older entries were simply unreachable; that is
  fixed rather than merely capped.
- **The Save tab is gone; the monthly PDF report and backup/restore now live in
  Settings → Reports & backup.** Five controls did not justify a whole nav slot.
  The bottom bar is now four tabs — Train · Days · Climb · PRs — and the
  orphaned `nav_export` string was removed. The Settings row sits directly under
  Planned rest so it stays above the fold.
- Tutorial step 10 now points at Settings → Reports & backup instead of the
  Export tab, and its screenshot plus every other tutorial and README screenshot
  showing the bottom bar, the Progress tab, the Days tab or the PR list was
  regenerated. Spotlight rectangles were re-measured from
  `getBoundingClientRect()` rather than adjusted by eye.
- Screenshot captures now dismiss the install banner with the value the app
  actually checks for (`gp_a2hs_dismissed === 'true'`, not `'1'`), so the
  regenerated shots no longer carry a banner that shifted every coordinate.

### Notes
- `renderPRs()`'s per-record card markup was extracted unchanged into a new
  `prCard()` helper; the visual design of an individual PR card is identical
  to v2.2.0.
- Uses `ti-chevron-down`/`ti-chevron-up`, both already present in the
  self-hosted Tabler subset — no re-subsetting was needed. Verified the glyphs
  actually render (17px measured width) rather than trusting the class names.
- `CACHE_NAME` bumped to `gainpath-v30` for the changed app shell.

## [2.2.0] - 2026-08-19

### Added
- **102 new exercises, taking the built-in library from 119 to 221.** Each one
  ships complete rather than as a bare name: an illustrated three-panel image in
  `images/exercises/`, six `EX_TIPS` form cues, and five `EX_INSTRUCTIONS`
  steps, all three of those in English, Japanese and Korean (a total of 612 new
  localized string arrays). All 102 go into the `sub` pool, so they surface
  wherever an exercise can be swapped or added, and they inherit PR tracking,
  charts, volume, suggestions and export/import with no extra wiring. Biggest
  gains by muscle group: chest, back and quads for barbell/dumbbell/machine
  variety, and glutes, calves, abductors and core, which were thin before.
  The one new assistance movement, `Machine-assisted dip`, carries `noPR:true`
  so PR logic skips it — a lower logged weight there means more assistance, not
  a better lift (matching the existing `Machine-assisted pull-up`).
- `scripts/gen_exercise_image.py` — generates exercise tutorial images through
  the Gemini image API instead of pasting briefs into a chat UI. Passes
  already-approved images from `images/exercises/` as reference inputs so the
  locked mascot and flat-vector style stop drifting between generations, and
  crops the 2K output to the library's exact 1774x887 canvas. Logs per-call
  token usage and estimated cost to `scripts/.gen/spend.tsv`. Dev-only and
  paid (~$0.14/image); nothing in `index.html` depends on it.

### Changed
- `sw.js` precaches all 221 exercise images (`EX_IMAGE_URLS`, up from 120) and
  `CACHE_NAME` moves to `gainpath-v29`, so the new illustrations are available
  offline-first rather than only after being viewed online. Also drops
  `bench-dumbbell-press.png` from the precache — a stray file with no matching
  exercise, superseded by `bench-dumbbell-chest-press.png`.
- `WHATS_NEW_VERSION` moves to 2.2.0 with rewritten `WHATS_NEW_ITEMS` copy in
  all three languages, so upgraders see the exercise-library news rather than
  v2.1.0's badge announcement.

### Notes
- Four exercises planned for this batch were **dropped rather than shipped**
  because no acceptable reference image could be produced for them: Fire
  hydrants, Landmine twist, Dumbbell Russian twist and Dead bug. Each failed
  repeated generation attempts on the same class of defect — exact joint
  geometry (a knee held at 90 degrees through hip abduction, a bar seated in a
  landmine sleeve, contralateral limb pairing). Per the project rule that no
  exercise enters `EX` without its image already in place, they are absent from
  the `EX` object entirely; the batch shipped 102 of a planned 106.

## [2.1.1] - 2026-08-03

### Fixed
- **Empty Train tab that survived relaunching the app.** Reopening GainPath
  with an unfinished workout or day-edit saved (`gp_wip`) sent startup down the
  restore path, which never rendered the home screen. Tapping a bottom-nav tab
  from there switched to a Train tab nothing had ever filled in — no greeting,
  no day buttons, a streak card frozen at the markup's `0` and `0/0` — and it
  came back on every relaunch, because the saved session kept startup on the
  restore path. `ss()` now renders home whenever it shows home, so every route
  in (`bnav`, `closeDayEdit`, `cancelProgram`, startup) is covered rather than
  each caller having to remember. No JavaScript error was involved, which is
  why nothing looked wrong in the console.
- **Every icon rendering as an empty box offline.** The service worker
  precached the Tabler icon *stylesheet* but not the font file that stylesheet
  points at, so with no connection the whole app fell back to tofu boxes. The
  icons are now self-hosted — the same treatment the display fonts already
  got — as a 65-glyph subset in `fonts/`, which also drops the download from
  779 KB to 13 KB and removes a third-party dependency from first paint.
- **Two icons that were blank for everyone, online or offline.** Settings →
  "Machine base weights" and the machine-weight prompt asked for `ti-dumbbell`,
  which does not exist in Tabler 2.47.0. Both now use `ti-barbell`.
- **The whole app dying when a CDN was unreachable.** `emailjs.init()` ran as
  the first statement of the app's only script block, so a blocked or failed
  CDN request threw before any function was defined and left users stuck on a
  dead onboarding screen with no access to their data. It is guarded now; the
  feedback form already reported send failures on its own.

## [2.1.0] - 2026-08-01

Sixteen achievement badges, earned from the training you've already logged.

### Added
- **Achievement badges.** A fixed set of sixteen milestones across five themes —
  showing up (First Rep, Ten Deep, Half Century, Century, Perfect Week), staying
  with it (Chain of Four, Twelve Weeks, Back on Track), getting stronger (First
  Flag, Ten Flags, Bodyweight Club, Double Bodyweight), putting in work (Ten
  Tonne, Million Club) and covering ground (All-Rounder, Twenty-Five Ways). They
  fill the gap between a single good session and a lifetime PR: the months of
  showing up that produce neither.
- **The badge case lives on the PRs tab**, above the all-time PR list — the
  screen that's already the trophy shelf, one tap from anywhere. Earned badges
  render in the lime accent; locked ones stay greyed out rather than hidden, so
  they read as goals. Tapping any badge opens a sheet with its name, exactly what
  it takes, and either the date earned or the reason it's still locked.
- **Unlocks appear on the session summary**, one card per badge under the PR
  stamps — no modal and no confetti takeover, since the summary already
  celebrates. Newly earned badges are also listed on the shared session card.
- **Everything already logged counts.** `recomputeBadges()` replays history
  chronologically, so shipping this unlocks what was already earned, and each
  badge is stamped with the date its condition was *first* met rather than
  today's — a badge earned in March reads "Earned Mar 14", not "Earned Aug 1".
  The first time the case is opened it says so, once.
- Volume thresholds follow `CFG.unit`: Ten Tonne is 10,000 kg or 22,000 lb and
  Million Club 1,000,000 kg or 2,200,000 lb. Switching units never revokes a
  badge already earned. The two bodyweight badges stay locked until at least one
  weigh-in exists, and say so instead of looking unreachable.

### Changed
- **Badges are derived, never stored** — the same contract `ST.prs` has.
  `ST.badges` is rebuilt from `ST.history` / `ST.bw` / `CFG` on load and after
  any session edit or delete, so correcting a logged session revokes a badge it
  no longer justifies. Nothing new is written to localStorage, and backup
  export/import carries badges implicitly with the history they derive from.
- **`streak()` was refactored, not duplicated.** It could only answer "what is
  the streak right now", but badges need "what was the streak at *that*
  session". The walk-back is now `streakEndingAt(weekDays, wk, open)`, called by
  both — one definition of a qualifying week, including how planned rest weeks
  bridge a gap, rather than a second copy drifting out of sync.
- Badge art is inline SVG rather than PNG files: ~6 KB total, crisp at any size,
  no `EX_IMAGE_URLS` entry in `sw.js` to keep in sync, and the locked state is a
  CSS class on the same drawing instead of a second set of artwork.

### Testing
- `scripts/test_units.mjs` covers `recomputeBadges()` the way it already covers
  `recomputePRs()`: the earned id set for a seeded history, first-met earned
  dates (the 10th session stamps Ten Deep, not the latest), revocation when the
  qualifying session is deleted, the `Perfect Week` weekly target, the 13-vs-14
  day boundary on Back on Track, kg-vs-lb thresholds, bodyweight badges with no
  weigh-in, warm-ups and `noPR` lifts never producing a PR badge, and
  `streakEndingAt` agreeing with `streak()` for the current week. 57 assertions
  passing.

Bumped `APP_VERSION` and `WHATS_NEW_VERSION` to `2.1.0` and service-worker
`CACHE_NAME` to `gainpath-v26`.

## [2.0.3] - 2026-08-01

### Fixed
- **Progress and body-weight charts spaced every point evenly, so time was
  compressed out of the picture.** Both charts fed Chart.js a `labels` array of
  formatted date strings, which selects the default **category** x-scale — one
  equal-width slot per entry regardless of the dates on them. Two sessions a day
  apart and two sessions three months apart drew the same distance apart, so the
  line's slope said nothing about how fast progress actually happened and a long
  layoff was invisible. Both charts now plot on a `type:'linear'` x-axis keyed on
  a whole-day index (`dkDay`), with date-formatted ticks (`dayLabel`) and a
  shared axis config (`timeAxis`) — a six-week gap now renders six times wider
  than a one-week gap. Tooltips gained an explicit date title, which the category
  scale used to supply for free. Deliberately no Chart.js time scale: that needs
  a date-adapter library, and whole-day numbers on a linear scale give the same
  spacing plus tick marks that land on real day boundaries.
- **The Progress chart plotted sessions in the order they were saved, not in
  date order.** `drawChart()` walked `ST.history`, which is only ever appended
  to — so a back-dated or edited session drew out of sequence, and the
  "waypoint" flags (running-max markers) followed that wrong order. Points are
  now collected into a day-keyed map and emitted chronologically. Same fix
  handles two sessions of one lift on the same day, which previously produced
  two points sharing an x position: volume now sums within a day, max weight and
  estimated 1RM take the day's best.
- **The v2.0.2 update announcement showed off the v2.0.1 redesign.** The in-app
  What's New sheet fired whenever `CFG.lastSeenVersion !== APP_VERSION` and
  titled itself with `APP_VERSION`, but `WHATS_NEW_ITEMS` still held the Kinetic
  redesign copy — so upgrading from 2.0.1 to a bug-fix-only 2.0.2 produced a
  sheet headed "What's new in v2.0.2" listing a redesign that shipped a version
  earlier and had already been seen. The sheet is now pinned to a separate
  `WHATS_NEW_VERSION` constant (the version its items actually describe) and
  gated on a numeric version comparison (`cmpVer`) rather than string inequality:
  a release that ships no user-facing news leaves that constant alone and
  correctly shows no sheet at all, while someone upgrading from further back
  still sees the news they missed, headed with the right version number.

### Testing
- `scripts/test_units.mjs` covers the new pure helpers: `dkDay` day spacing
  (including across a year boundary), `dayLabel` formatting, `timeAxis` tick
  count/step/range (wide span, narrow span, and the single-point case), and
  `cmpVer` ordering including the legacy `'0'` default. 42 assertions passing.

Bumped `APP_VERSION` to `2.0.3` and service-worker `CACHE_NAME` to
`gainpath-v25`. Bug-fix-only release — `WHATS_NEW_VERSION` stays at `2.0.1` and
there's no README "What's new" section for this version.

## [2.0.2] - 2026-07-30

### Fixed
- **Dumbbell weight +/− could drift off your logged rack, especially when
  tapping up then down (or vice versa).** `stepWeight()` moved the displayed
  weight by a flat increment (e.g. 2.5 kg) and rounded to the nearest 0.5,
  without checking `CFG.gymDumbbells` at all — fine for barbell/plate
  exercises, where any combination of owned plates is achievable, but a
  dumbbell rack is a fixed set of discrete weights with uneven gaps. A flat
  step could land between two owned dumbbells, and the opposite arrow would
  then step by the same flat amount from that in-between value instead of
  back to the dumbbell you started from. `stepWeight` now steps to the
  actual next/previous weight in your "My gym" dumbbell list, so +/− always
  lands on a dumbbell you own and up-then-down round-trips correctly. Plate
  exercises are unaffected (unchanged flat-step behavior).

- **`tipFor()` could throw for any exercise with no tips defined for the
  current language.** It declared a local `const t=tipsFor(name)`, shadowing
  the global `t()` translation helper, so the fallback branch's
  `t('tip_fallback')` call tried to invoke `t` as a function while it was
  actually the (empty/undefined) tips array — a `TypeError` instead of the
  intended fallback string. Renamed the local variable to `tips` so the
  global `t()` resolves correctly.

- **README screenshots were showing the "What's New in v2.0.1" bottom sheet
  stacked on top of every screen.** The v2.0.1 screenshot regen seeded a
  fresh install (`CFG.lastSeenVersion` unset), so the one-time What's New
  sheet — and on some screens the "Add to Home Screen" banner too — covered
  most of the actual UI in `home.png`, `day-editor.png`,
  `program-builder.png`, `plate-calc.png`, `rest-timer.png`,
  `exercise-instructions.png`, `dark-mode.png`, `progress.png`,
  `pdf-report.png`, `backup.png`, and `feedback.png`. Also fixed
  `pdf-report.png`/`backup.png` being pixel-identical (the export tab was
  never actually scrolled between the two captures) and updated the
  README's "Design" section, which still described the pre-Kinetic "Trail"
  theme and its light/dark toggle.

Bumped `APP_VERSION` to `2.0.2` and service-worker `CACHE_NAME` to
`gainpath-v24`. Bug-fix-only release — no new features, so no README
"What's new" section for this version.

## [2.0.1] - 2026-07-25

The full **Kinetic** redesign — GainPath is now a dark-only, high-contrast app
built around a single electric-lime accent, oversized Archivo numerals, and
Space Mono for data. Same features and data; a completely rebuilt look.

### Changed
- **Dark-only Kinetic theme across every screen.** Removed the light theme and
  the light/dark toggle in Settings (the app now renders dark from first paint;
  `applyTheme()`/`accentColor()` are pinned to the Kinetic palette, base
  `--page-bg` set to `#0C1512`, `theme-color` meta updated).
- **Workout logging rebuilt.** Each set is now a single compact row —
  `set · − · weight · + · × reps · plate · LOG` — with the current set
  highlighted in lime and a `LOG` button replacing the old two-line
  "Mark done". Drop sets moved to a bottom action next to "Next exercise".
- **Home** — compact lime streak-hero card (a full 5-day week fits without
  scrolling) and the bottom tabs renamed **Train · Days · Climb · PRs · Save**
  (en/ja/ko). The streak card and install banner now only show on the Train
  tab, so Days/Climb/PRs/Save read as their own screens.
- **Plate calculator** — visual, color-coded loaded-barbell diagram (plates to
  the Olympic standard) instead of a text list; shown only for barbell /
  plate-loaded exercises.
- **Personal records** — flag-motif cards with big lime figures.
- Regenerated all README screenshots and the in-app "What's New" for the new
  look; bumped `APP_VERSION` to `2.0.1` and service-worker `CACHE_NAME` to
  `gainpath-v23`.

### Fixed
- Contrast bugs surfaced by the palette: the home streak card's label/CTA were
  invisible (white-on-white / dark-on-dark) and selected chips/toggles showed
  white text on lime — both now use the correct on-surface / on-accent colours.

## [2.0.0] - 2026-07-24

This is a milestone release: a full visual redesign ("Kinetic Athletic")
alongside a reworked per-exercise rating and smarter, equipment-aware weight
suggestions. No breaking data changes — existing history and settings carry
over untouched.

### Changed
- **The per-exercise rating is now about your last set — reps in reserve (RIR).**
  Instead of "How did this exercise feel? (Too easy / Just right / Hard / Too
  much)", GainPath now asks *"On your last set, how many reps could you still
  have done?"* with four buckets: **5+ reps left / 3–4 reps left / 1–2 reps left /
  0 — to failure**. This is a more precise autoregulation signal. The stored
  values (`easy`/`good`/`hard`/`max`) and colors are unchanged, so past history
  keeps working; older sessions simply render with the new labels. The separate
  end-of-session "how did it feel overall" rating is untouched.
- **Weight suggestions now use the whole RIR scale.** 5+ reps left → suggests a
  full increment heavier; 3–4 left → a smaller step up; 1–2 left → hold (the
  ideal zone, no suggestion); hitting failure two sessions in a row → suggests a
  deload. Suggestions remain a one-tap Apply/Dismiss chip — never a silent
  change. The chip copy now reflects the reps-left wording.
- **Suggestions, warm-ups, and the starting-weight estimate now snap to the
  plates and dumbbells you actually own** (Settings → My gym). Snapping rounds
  **up** to the next weight you can load — so the app never proposes, e.g., a
  2.5 kg dumbbell when your rack is whole numbers only, or a barbell total you
  can't build. A deload snaps down instead. With no gym inventory configured,
  behavior is unchanged. (`roundToGymWeight` gained a direction argument;
  warm-up sets and `getAIEstimatedWeight` now call it, and the plate search
  scans the real loadable grid so it works for any target.)
- **Kinetic Athletic visual reskin.** New color palette (light mode: lime-green
  `#4F7D16` accent on a clean white/off-white base; dark mode: bright lime
  `#C6F24E` accent on near-black) and new typography (Archivo / Space Grotesk
  for display and body, Space Mono for numerics), replacing the previous
  forest-green + Fraunces serif look. The topographic background texture and the
  tutorial spotlight SVGs were recolored to match. Visual-only — no changes to
  app behavior, data model, or features; only theme CSS, the accent/theme-color
  and share-card canvas color literals in `accentColor()` were touched.
- **Self-hosted the reskin fonts for full offline support.** The Kinetic
  typefaces (Archivo, Space Grotesk, Space Mono — latin subset) are now bundled
  locally under `fonts/` and declared via `@font-face`, instead of being pulled
  from `fonts.googleapis.com`. The service worker precaches them, so the new
  design renders identically online and offline with no dependency on Google's
  servers. Also removed the now-unused Fraunces font link (and its entry in the
  service worker `CDN_URLS`). Latin-only by design — JA/KO text keeps the system
  font fallback, as before.
- Bumped `APP_VERSION` to `2.0.0` and the service worker `CACHE_NAME` to
  `gainpath-v22` so the restyled shell, bundled fonts, and new behavior are
  picked up on next load. Updated the in-app "What's New" sheet accordingly.

### Testing
- `scripts/test_units.mjs` now also covers `suggestWeight` (each RIR bucket plus
  the repeated-failure deload) and `roundToGymWeight` (up/down/nearest snapping
  for dumbbells and plates, and the no-inventory pass-through).

## [1.10.1] - 2026-07-24

### Added
- **`npm run test:units`** — new dev-only Playwright-based unit test harness
  (`scripts/test_units.mjs`) covering `e1rm`, `sessionVolume`, `fmtVol`,
  `recomputePRs`, and `chkPR`. Boots the real `index.html` the same way
  `visual-check` does and calls the actual `window`-scope functions, so it
  exercises production code rather than a reimplementation. Added after
  installing the Superpowers Claude Code plugin and adopting its
  `test-driven-development` skill — verified the harness catches real bugs by
  deliberately breaking the `noPR` check in `recomputePRs`, confirming the
  test failed, then reverting.
- **All exercise images now work fully offline.** The service worker
  (`sw.js`) precaches every bundled exercise illustration (all 120 files in
  `images/exercises/`, ~138 MB) on install, in addition to the app shell.
  Previously an exercise image was only available offline if the user had
  already viewed that exercise while online (the fetch handler caches images
  on-demand); a built-in exercise opened offline before it was ever cached
  had no image. The precache is best-effort (a single failed image can't
  abort install) and the on-demand image caching still covers anything not in
  the list (e.g. a newly added exercise). This is why `sw.js` `CACHE_NAME`
  was bumped again below (v17 → v18). Verified via a headless-browser check
  that a fresh install populates the v18 cache with the shell plus all 120
  exercise images. (2026-07-24)

### Fixed
- **Built-in exercises no longer fall back to a YouTube "Tutorial" link when
  their image fails to load.** The exercise-image `onerror` handler
  (`exImgFallback`) was unconditionally swapping in a red YouTube-search
  button — behavior only ever intended for *custom* exercises, which have no
  bundled image by design. A built-in exercise whose image failed to load
  (most commonly offline, before that image had been cached — see the offline
  precaching item above) would wrongly show the same YouTube link instead of
  its illustration. The fallback now branches on `ex.custom`: custom
  exercises keep the YouTube link, while built-in exercises show a neutral
  "Image unavailable offline — reconnect to load it." placeholder (localized
  in en/ja/ko). Verified in a headless browser that a built-in exercise's
  image error yields the placeholder and a custom exercise's still yields the
  YouTube link. (2026-07-24)

### Changed
- **Deployed the analytics Worker** to `https://gainpath-analytics.jedmangubat.workers.dev`
  and wired the live URL into `ANALYTICS_ENDPOINT` in `index.html` — analytics
  and the email-capture Settings screen are no longer inert. Registered the
  `jedmangubat.workers.dev` subdomain and created the `EVENTS`/`LEADS` KV
  namespaces (IDs now in `analytics-worker/wrangler.toml`); `STATS_SECRET`
  was generated and uploaded as a Worker secret (not committed anywhere).
  Verified end-to-end: `/stats` correctly rejects requests without the key,
  and a test beacon posted through `/e` shows up in `/stats` output.
- **Bumped `sw.js` `CACHE_NAME`** (v16 → v17, then v17 → v18). The v16 → v17
  bump: it had only been bumped once across the whole v1.10.0 body of work
  despite three subsequent commits changing `index.html` (the 11-step
  tutorial, its tooltip-overlap fixes, and the live analytics endpoint above)
  — meaning anyone whose browser had already picked up v16 would keep being
  served that earlier, incomplete `index.html` from cache. The v17 → v18 bump
  covers the offline exercise-image precaching (see Added) — the install-time
  cache contents changed, so the name had to change for the new service worker
  to rebuild the cache. Together these make sure the service worker fetches
  the current shell and populates the full offline image set for every change
  shipped so far.

## [1.10.0] - 2026-07-20

### Changed
- **New visual direction: "Trail"**, replacing the "Ledger" (paper training
  logbook) theme from v1.7.0-v1.9.0. Leans into the GainPath mountain-path
  logo instead of a handwritten-journal metaphor: a topographic contour-line
  background motif, Fraunces serif display type on headers/numerals (in
  place of monospace), rounder 10px corners, dashed set/toggle dividers, and
  a `ti-mountain`/`ti-flag` bottom-nav icon pair for Progress/PRs. The
  moss-green + amber accent colors are unchanged — they were already
  logo-matched as of v1.9.0. All existing CSS variable *names* were kept
  (only values changed), so this is a full re-skin, not a rewrite.
- **Progress tab's chart is now an "elevation profile."** The estimated-1RM
  chart gets a smoother ridge-line curve, and every point that set a new
  best at the time (not just the current all-time PR) is marked with a
  larger amber waypoint dot — PRs read as flags along an ascent, echoing the
  logo's mountain path. Body-weight chart gets the same smoother curve for
  visual consistency.
- Chose this direction from three candidate mockups after review (Chalk &
  Iron, Trail/Topo, Meet Day/Scoreboard) — screenshots generated and
  reviewed before any code changed.

### Fixed
- **GitHub repo "About" description** still read "Free AI-powered workout
  tracker... per-set AI coaching..." — a leftover from before the AI-coaching
  feature was removed in v1.2.0. Updated via `gh repo edit` to match the
  no-AI positioning already reflected everywhere else (README, manifest.json,
  in-app copy were already clean).

### Added
- **`TRIAL_GOALS.md`** — a written go/no-go bar for the free-trial period
  ahead of a possible paid native iOS build: 30-day retention proxy (≥15% of
  anonymous first-use IDs), second-workout rate (≥35% within 14 days), and
  PDF-report engagement (≥15/month). Seeded with moderate starting numbers,
  meant to be revisited once real usage data comes in.
- **`analytics-worker/`** — a self-hosted Cloudflare Worker (deployed
  separately from the app, never bundled into `index.html`) providing
  privacy-first, aggregate-only usage analytics: session count, per-action
  usage (workout completed, PR hit, PDF generated, data exported, custom
  program built), and the 30-day retention / second-workout metrics
  `TRIAL_GOALS.md` is measured against. Tracks a random client-generated
  `gp_anon_id`, never anything that identifies a real person. Not Google
  Analytics, no third-party analytics service. See `analytics-worker/README.md`
  for deploy steps.
- **Anonymous usage tracking wired into the app.** A `track()` helper
  (fire-and-forget, via `navigator.sendBeacon`) fires at six points: workout
  started, workout completed, PR hit, PDF report generated, data exported
  (JSON or CSV), and custom program saved. No-op until `ANALYTICS_ENDPOINT`
  is set to a deployed Worker URL, so it's inert out of the box. The
  "no account needed" claim in the README still holds — this is anonymous,
  aggregate-only measurement, not an account.
- **Optional "notify me when the native app ships" email capture**, in
  Settings → Native app updates. Explicit opt-in (a button tap, not
  autosave), clearly labeled as optional, and the app works fully without
  it — submissions go to the analytics Worker's `/lead` endpoint, stored
  outside localStorage so they survive a device change. Localized in
  English, Japanese, and Korean.
- **A persistent, revisitable tutorial covering the whole app.** First-time
  users see it once right after onboarding (skippable); anyone can reopen
  it later from Settings → How to use. Eleven steps, each a real screenshot
  with a dimmed spotlight ring around the exact element to tap and a
  tooltip explaining the action: pick a day, customize a day's exercises,
  build a custom program, log a set, calculate plates, rest with tips,
  check Progress, celebrate PRs, browse the calendar, generate PDF
  reports/back up data, and find Settings. Swipe left/right between steps,
  or use Back/Next. Reference screenshots live in `images/tutorial/`,
  captured with the add-to-home-screen banner dismissed and their spotlight
  coordinates measured precisely via `getBoundingClientRect()`, not
  eyeballed.
- **A "What's New" sheet for returning users.** Shown once after an update
  (compares `CFG.lastSeenVersion` against `APP_VERSION`), listing the
  current version's user-facing highlights in a bottom sheet. First-time
  users don't see it — they get the tutorial instead. Both the sheet's
  content (`WHATS_NEW_ITEMS`) and the tutorial should be kept current on
  every future version bump — see `CLAUDE.md`.

## [1.9.0] - 2026-07-14

### Changed
- **Consolidated the fragmented type scale.** 19 distinct inline font sizes
  (10-42px) collapsed to a real scale — 11/13/15/17/20/24/32px — plus three
  deliberately-kept exceptions for elements tuned in a prior release:
  `.tn` (42px rest-timer countdown), `.bn-item i` (26px bottom-nav icons,
  bumped in v1.8.3), and `.streak-hero-num`/onboarding wordmark (28px,
  shrunk from 44px in v1.8.3). Body/label text moved from the 12-14px range
  toward 13-15px, closer to Apple HIG's 17px default body size.
- **Consolidated icon sizes to three tiers**: 16px (inline icons — settings
  menu rows, chevrons, banner icons), 20px (button icons — back arrows,
  the settings gear, action buttons), 32px (hero icons — empty states,
  modal headers). Collapsed from 9 previously scattered values
  (15/16/18/20/24/32/34/36/38px).
- **Grew several under-sized icon-only tap targets.** The base `.bg` button
  padding went from `4px 8px` to `9px 11px` (covers every header back-arrow
  and most icon-only buttons app-wide). The per-set weight −/+ and
  plate-calculator buttons (the ones flagged as ~26×28px, well under
  Apple's 44×44pt minimum) grew to `8px 9px` — meaningfully bigger without
  reintroducing the row-overflow bug fixed above (the `.sr` flex-wrap fix
  gives this room to grow safely). The exercise "?" instructions button
  grew from a 28px to a 34px circle, and the workout pause/play toggle
  gained an invisible 8px extended hit area via negative margin.
  **Not fully at 44×44pt** — going further inside the set row would have
  meant either shrinking other elements or reintroducing overflow risk;
  this is a deliberate partial improvement, not full compliance.
- **Consolidated all padding onto a 4/8/12/16/24px spacing grid.** 27
  distinct padding combinations (many off-grid, e.g. `11px 20px`, `13px 16px`,
  `9px 4px`) snapped to the nearest valid grid pair — down to 13 combinations,
  all grid-aligned. Highest-impact single change: `.bp`/`.bs` (every primary
  and secondary button app-wide) went from `11px 20px` to `12px 24px`.
  Verified screen-by-screen (onboarding, home, exercise/workout, calendar,
  progress, PRs, export, settings + preferences) with before/after
  screenshots — no overflow, no layout breaks, zero console errors.

### Added
- **Full Japanese and Korean localization.** New `CFG.lang`, a `STRINGS`
  dictionary (`STRINGS.en`/`.ja`/`.ko`, 269 keys), `t(key)` lookup with
  English fallback, and `applyLang()` which walks
  `data-i18n`/`data-i18n-ph`/`data-i18n-aria` attributes across the app.
  A language picker (English / 日本語 / 한국어) sits at the top of
  onboarding step 1 and at the top of the main Settings screen — all 3
  options shown directly, not buried in a dropdown. Covers every static
  screen (onboarding, home, settings, day-edit, program-builder,
  swap/custom-exercise, session, feedback, workout/rest, summary) plus
  the dynamic strings that matter most while actually training: the home
  greeting (time-of-day and name-aware), streak messages, the day-selection
  list (exercise counts, "Suggested"/"Not done yet"), day names (Push day,
  Pull day, etc.), and the live workout screen (exercise progress counter,
  Mark done/+Drop/Add note, rep/set labels, Next exercise/Finish workout).
  All 119 exercises' names, tips, and step-by-step instructions are fully
  translated and swap in based on the selected language
  (`exDisplayName()`, `tipsFor()`, `instructionsFor()`), verified for
  natural, gym-accurate terminology in both languages — not machine-literal
  translations. Embedded HTML (unit-label spans like `kg`/`lbs`) is
  preserved exactly across all three languages. Also closed a pre-existing
  English-only gap: "Dumbbell standing calf raise" had no tips at all in
  any language (`EX_TIPS` never had an entry for it) — added 6 tips in
  English, Japanese, and Korean matching the style of the other calf-raise
  variants.
  **Known remaining gap:** a handful of lower-traffic dynamic strings
  (PR-list rendering, calendar tooltips, session-summary share card,
  export-screen status messages, some `alert()` dialogs, and the detailed
  Apple Watch setup walkthrough) still display in English regardless of
  the selected language — noted here rather than silently left unclear.

### Fixed
- **The per-set "Mark done" button (and "+ Drop") could be pushed entirely
  off-screen.** The set row (`.sr`) laid out the set number, weight
  controls, rep controls, and action buttons as one non-wrapping flex row —
  on any screen narrower than ~520px of packed controls (i.e. most phones),
  the row simply overflowed past the right edge, hiding the done/drop
  buttons with no way to reach them. Grouped the weight controls and
  rep/hold controls into their own `.sr-grp` spans and the action buttons
  into `.sr-actions`, and let `.sr` wrap — the row now flows onto a second
  line on narrow screens instead of clipping.
- **Rest-timer completion notification silently never fired.** `notifyRestDone()`
  bailed unless `document.hidden` was true, but the only code path that
  fires after the app was actually backgrounded is the `visibilitychange`
  reconcile handler — which runs exactly when `document.hidden` flips back
  to `false`. So reopening the app after a background rest timer finished
  showed nothing: no beep, no notification, nothing in Notification Center.
  `finalRestAlert`/`notifyRestDone` now take a `missed` flag the reconcile
  path sets explicitly, so the full beep/vibration/notification alert fires
  immediately on reopen. (True delivery *while* the phone is locked needs a
  real push server — tracked separately, since iOS suspends page JS in the
  background and there's no way around that from client code alone.)

### Changed
- **Name is now First name / Last name**, both in onboarding and in
  Settings → Profile, instead of one free-text field. The home-screen
  greeting ("Good morning, ...") now uses only the first name.
  `CFG.firstName`/`CFG.lastName` are the source of truth; `CFG.name` (used
  by PDF/email export) is kept in sync via `updateFullName()`.
  `migrateName()` splits any existing saved `CFG.name` into first/last on
  first load after updating.
- **Color scheme reverted to match the logo.** The v1.7.0 "Ledger" redesign
  introduced a red (`#B23A2E`) as the primary `--accent` and
  `--brand-forge` color, which doesn't appear anywhere in the actual
  GainPath logo (dark green mountain/path + amber arrow, cream
  background). `--accent` is back to the brand green, and `--brand-forge`
  (PR stamps, streak-hero border, suggested-day emphasis) now points to the
  amber/gold tones instead of red, in both light and dark themes. Also
  fixed two places still hardcoding the old red as raw hex instead of a CSS
  var: the shareable session-summary card (canvas-rendered) and the PDF
  export's header bar.

## [1.8.3] - 2026-07-13

### Added
- **Persistent bottom tab bar.** The Workouts/Progress/PRs/Export tabs used
  to live at the top of the home screen and vanish the moment you navigated
  anywhere else (a day editor, Settings, etc.), leaving no visible sense of
  where you were in the app. They're now a fixed bottom navigation bar
  (Workouts, Calendar, Progress, PRs, Export) that stays visible across the
  home screen, day editor, program builder, swap/custom-exercise pickers,
  and every Settings screen. It hides only during the focused workout flow
  (active exercise, rest timer, mini-workout logging, feel rating, session
  summary) and onboarding, where a distraction-free full screen makes more
  sense. New `ss()`-level `NO_NAV_SCREENS` set and `.app.has-nav` class
  drive the show/hide; `bnav(t)` jumps home and switches tabs in one call.
  Icons and labels sized up (20px → 26px icons, 10px → 11px labels, more
  padding) after the first pass read as too subtle to register as tabs.
- **The workout calendar is now its own "Calendar" tab** instead of being
  embedded at the bottom of the Workouts tab (previously hidden entirely
  until at least one session was logged). `renderCal()` now runs
  unconditionally in `refreshHome()` so it's always current when opened.

### Changed
- **Streak messaging now adapts to the streak count** instead of always
  reading a static "Keep it up". A zero streak now invites you to start
  ("Start your streak this week"), a 1-week streak encourages continuing,
  2–3 weeks calls out building momentum, 4–7 weeks pushes not breaking the
  chain, and 8+ weeks praises the run by name (`streakMsg()` in
  `index.html`). The streak number itself also shrunk (44px → 28px) so it
  no longer dominates the card at the expense of the message next to it.
- **Settings entry point is icon-only.** The top-right button dropped its
  "Settings" label in favor of a larger (24px) gear icon alone, freeing it
  from competing with the GainPath wordmark for attention.

## [1.8.2] - 2026-07-12

### Removed
- **Dropped the optional "pull calories back into GainPath" step from Apple
  Watch sync.** Its instructions (former walkthrough step 5) named a
  Shortcuts action, "Find Workouts", that doesn't exist — iOS's
  `Find Health Samples` action has no Workouts type, only quantity/category
  types like Active Calories, and reliably scoping a calorie sum to just
  the one just-ended workout (rather than the whole day) would require
  passing a timestamp between two separate Shortcuts, which was too fragile
  for what was meant to be a minor bonus. The core sync (auto start/end a
  Watch workout via `healthSyncTrigger()`) is unaffected and unchanged.
  Removed the now-dead `checkHealthSyncReturn()`/`?syncCalories=` handling,
  the `HEALTH_SYNC_TOAST` banner, and the `rec.calories` display in the
  session-edit subtitle and calendar day panel, since nothing can set that
  field anymore.

## [1.8.1] - 2026-07-12

### Changed
- **Dumbbell inventory is now a tap-what-you-have list, not an
  increment/max.** `CFG.dumbbellInc`/`dumbbellMax` assumed a rack steps
  uniformly from 0 to some max, which doesn't match how commercial gyms are
  actually stocked (e.g. 1kg jumps from 1–10kg, then 2.5kg jumps up to
  40kg+ — two different step sizes on the same rack, which no single
  increment can represent). Replaced with `CFG.gymDumbbells`, an explicit
  array of owned weights chosen by tapping chips from a standard-rack
  preset list (`DUMBBELLS`, 1–60kg / 5–150lbs), the same interaction as the
  plate picker below. `roundToGymWeight()` now snaps a suggested dumbbell
  weight to the nearest value actually in that array. A one-time
  `migrateDumbbellInc()` expands any existing `dumbbellInc`/`dumbbellMax`
  pair into the equivalent list on load, so no one's existing setup is
  lost.
- **Plate inventory is now owned/not-owned, not a quantity per plate.**
  `CFG.gymPlates` used to store how many pairs of each denomination you
  own; `calcPlates()` now treats any denomination you've marked owned as
  available in unlimited quantity instead of capping by count — plate
  count essentially never gates a real load, and it was one more number to
  type for no practical benefit. The Settings UI changed from a number
  input per denomination to the same tap-to-toggle chip as dumbbells.
- **Settings is now sectioned instead of one long scroll.** What was a
  single `#s-settings` screen with six stacked cards (Profile, Preferences,
  Machine base weights, My gym, Planned rest, Apple Watch sync) is now a
  menu of six rows, each opening its own sub-screen
  (`#s-setprofile`/`setprefs`/`setequip`/`setmachines`/`setrestplan`/
  `setwatch`). Every field still lives in the DOM regardless of which
  screen is active, so a sub-screen's back button just calls
  `collectSettingsFields()` (reads every field, writes `CFG`, saves) before
  returning to the menu — autosave-on-exit, matching how the individual
  toggles already behaved, with no separate global "Save changes" button
  needed anymore.
- **Apple Watch Shortcuts setup instructions rewritten with much more
  detail** — numbered steps naming the exact action names, fields, and tap
  sequence in the iOS Shortcuts app for the start shortcut, the end
  shortcut, first-run testing, and the optional calorie-sync steps,
  instead of the previous three-line summary.

## [1.8.0] - 2026-07-12

### Added
- **Custom exercises** — add a user-defined exercise (name, muscle group,
  equipment) from the swap/add-exercise picker for anything the built-in
  database doesn't cover. No bundled image is required: the exercise card
  falls back to a YouTube search link the same way a missing built-in image
  would. Stored in `CFG.customExercises` and merged into `EXPOOL` on load
  and on save/delete, so PRs, charts, history, suggestions, and export/
  import all pick it up automatically since they're keyed off `EXPOOL`
  rather than a hardcoded list. Deletable from the same screen; a day
  still referencing a deleted custom exercise safely falls back to its
  default exercise list.
- **Plate & dumbbell inventory ("My gym")** — a new Settings section to
  record plate pairs owned per denomination and the dumbbell rack's
  increment/max. When set, the plate calculator (`calcPlates`) only uses
  plates you actually have instead of assuming an unlimited standard set,
  and the RPE-based weight suggestion (`suggestWeight`) rounds to the
  nearest weight achievable with your inventory (`roundToGymWeight`) —
  dumbbell increment for dumbbell exercises, plate-combination search for
  barbell/machine ones. Leaving everything at 0 keeps the old unrestricted
  behavior.
- **Per-session & per-exercise notes** — an "Add note" button on each
  exercise during logging (with the previous note for that exercise shown
  as a hint the next time you visit it), plus an optional session-level
  note on the post-workout feel screen. Both are editable afterward from
  the session edit screen, and shown in per-exercise history cards.
- **Streak shield / planned rest** — mark a single day or a whole week as
  planned rest from a new Settings section; `streak()` now bridges a
  marked rest week (doesn't count it, doesn't break on it either) and
  reduces a week's required session count by however many rest days fall
  in it (minimum 1), instead of resetting to zero.
- **Deload & overtraining advisor** — a deterministic (not AI-branded)
  check: if the last 3 sessions all rated "Hard"/"Too much", or a tracked
  key lift's estimated 1RM has been flat or falling for 3 sessions, a home
  banner offers a one-tap "Deload next session" (loads the next workout's
  weights at -30%, consumed once) or dismiss (re-checked again after 3
  more sessions).
- **Weekly muscle-group volume balance** — a new Progress-tab card
  aggregating hard sets per muscle group for the selected week (with
  prev/next navigation), sorted as horizontal bars, with an imbalance flag
  when a mirror-muscle pair (chest/back, quads/hamstrings, biceps/triceps)
  is lopsided.
- **PR history timeline** — tapping a personal record in the PR list now
  opens the exercise-instructions bottom sheet repurposed to show every
  time that record was broken, not just the current best.
- **In-app hold-timer beeps** — timed-hold exercises (plank, dead hang,
  farmers carry…) now beep+vibrate through the final 5 seconds approaching
  your last logged best for that exercise, and fire a stronger alert the
  moment you match or beat it — the same audible-feedback pattern as the
  rest timer, instead of eyeballing a wall clock. Restored correctly if
  the app is reloaded mid-hold.
- **±weight steppers** — small −/+ buttons beside the weight input on each
  set during logging (2.5 kg/5 lbs step, or 1 kg/2 lbs for dumbbell
  exercises under 20 kg/lb) as a two-tap alternative to the keyboard.
- **Keep-screen-awake (Wake Lock)** — a Settings toggle that requests a
  screen wake lock for the duration of a workout (re-acquired automatically
  if the tab is backgrounded and returns to foreground mid-workout, on
  browsers that support the Wake Lock API).
- **Shareable session summary card** — a "Share" button on the "Session
  done!" screen renders a canvas card (day, date, duration, volume, new
  PRs) and hands it to the Web Share API's file-sharing when available,
  falling back to an inline image the user can press-and-hold to save.
- **CSV export** — alongside the existing JSON backup and PDF report, a
  flat CSV of every logged set (date, day, exercise, set, weight, reps,
  feel) for users who want to build their own analysis.
- **Apple Watch sync via Shortcuts** — GainPath is a pure PWA with no
  HealthKit access, so this works by triggering a `shortcuts://` URL: a
  Settings toggle makes starting/finishing a workout in GainPath
  automatically start/end a "Traditional Strength Training" workout on a
  paired Apple Watch, via two Shortcuts the user builds once (named
  configurably in Settings, with in-app setup instructions). A workout's
  calories can optionally be pulled back into GainPath too — the "End
  Workout" Shortcut can look up the completed workout's Active Energy and
  open a `?syncCalories=` URL back into the PWA, which attaches it to the
  most recent session (`rec.calories`, surfaced in the calendar day panel
  and session-edit subtitle) on next load.

### Changed
- **Backup nudge** now also tracks sessions since the last export/dismiss
  (nudges at 15+ sessions, in addition to the existing 7-day check), and
  the banner text names the actual session count when that's what
  triggered it.

## [1.7.0] - 2026-07-12

### Added
- **23 new exercises in the substitution pool**, each with a generated
  3-panel illustrated guide (images/exercises/), ~6 curated form tips, and
  step-by-step instructions: Barbell front squat, Goblet squat, Walking
  lunge, Dumbbell step-up, Barbell deadlift, Cable glute kickback, T-bar row
  (machine-base-weight aware), Machine-assisted pull-up, Single-arm lat
  pulldown, Chest dips, Barbell upright row, Machine lateral raise, Barbell
  push press, EZ bar curl, Incline dumbbell curl, Concentration curl,
  Reverse EZ bar curl, Machine preacher curl, Overhead EZ bar tricep
  extension, Ab wheel rollout, Side plank (timed hold), Bicycle crunch, and
  Farmers carry (timed hold with weight). "Goblet" now classifies as
  dumbbell equipment in the picker ordering.
- **`noPR` exercise flag** — Machine-assisted pull-up's logged weight is the
  *assistance* (lower = stronger), which would invert PR logic, so it's
  excluded from PR detection and recomputation.
- **Calendar session browser** — tapping a colored calendar day now opens a
  panel under the grid listing every session from that day (duration,
  volume, sets, session feel), each opening the existing session
  view/edit/delete screen. Month navigation resets the selection.
- **Background rest-timer notifications (best effort)** — when the rest
  timer ends while the app is hidden, a service-worker notification fires
  (with vibration; tapping it refocuses the app). Notification permission is
  requested when a workout starts (only if rest sound is on). A
  `visibilitychange` reconcile fires the full alarm immediately on return if
  the timer expired while backgrounded — which is also the honest iOS PWA
  behavior, since iOS suspends PWA timers entirely.
- **Beginner split suggestion** — choosing "Beginner" experience makes
  onboarding suggest the 5-Day Bro Split ("one muscle group per day is the
  simplest way to learn") instead of the frequency-based suggestion; still
  freely overridable.

### Changed
- **"Ledger" visual makeover (Direction A of the approved 5-option
  proposal, built 1:1 to its mockups).** The app now reads as a paper
  training logbook:
  - Light theme = graph paper: `#F7F4EC` paper ground with a faint blue
    grid, white cards, ink `#232B36`, red-ink accent `#B23A2E` (buttons,
    active tab, focus, charts, timer-urgent), stamp green `#2F6B4F`,
    ochre `#946F17`, ledger gold `#8A6A1F`.
  - Dark theme = blueprint: `#0F1722` paper, light grid, cards `#15202E`,
    ink `#DCE6F2`, signal accent `#FF7A5C`, brass `#D9B24A`.
  - **Light is now the default theme** (an existing saved preference wins).
  - Display type & numerals in the system monospace stack (SF Mono/Menlo)
    with uppercase tracking on titles, tabs, buttons, labels; tabular
    numerals on timers, streak, stats, and weight inputs.
  - Shape language: 5px base radius (4–6px across controls), 1px hairline
    borders, drop shadows removed; the streak hero is now a white ledger
    card with a 4px red rule and a red numeral.
  - PR moments are **red rubber stamps**: rotated, bordered, stamp-in
    animation (`.pr-stamp`) for the live PR toast and the summary PR list.
  - Motion spec: 160ms ease-out screen fade-up, 500ms pen-stroke underline
    drawing across the active tab, odometer-style streak count-up — all
    disabled under `prefers-reduced-motion`.
  - Day-type colors (calendar, day icons, PDF, custom-program palette)
    re-inked to a muted ledger family; feel-rating colors re-inked to
    match; progress charts draw straight ruled segments (tension 0) in
    accent red.
  - PDF report header/stat blocks re-inked (red/green/ochre); manifest and
    `theme-color` are now paper `#F7F4EC`, updated dynamically per theme.
- **Rest-timer alerts are much louder and actually final** — beep gain
  0.3 → 0.85, each of the last 5 seconds beeps + vibrates (100ms), and zero
  triggers a rising triple beep plus a long `[300,120,300,120,600]`
  vibration pattern (Android; iOS Safari ignores `navigator.vibrate`).
- The home "Recent sessions" list and its View-all toggle are **removed** —
  the calendar browser replaces them without duplicating the list.

### Fixed
- ESLint config now declares the `performance`, `requestAnimationFrame`,
  and `Notification` browser globals used by the new tick/notification code.

### Infrastructure
- `sw.js`: `CACHE_NAME` bumped to `gainpath-v10`; added a
  `notificationclick` handler that focuses (or reopens) the app.
- Repo cleanup: retired the completed image-prompt files and the fully
  implemented 2026-06-24 feature backlog; `feature-backlog-review.txt` is
  now the fresh 2026-07-11 backlog with the picked features (5–7, 9–18)
  queued as the next milestone.

## [1.6.1] - 2026-07-10

### Changed
- **v1.6.0 flipped the "Forge" accent in the wrong direction — reverted, and
  went bolder where it actually mattered.** Comparing the shipped app
  side-by-side against the approved mockup showed v1.6.0 had it backwards:
  the mockup keeps green as the primary action color (Start workout, Apply,
  Mark done, Next exercise) and spends orange sparingly on the moments meant
  to pop — the streak, PR gold, the suggested-day border — not on every
  button and focus ring. This release corrects that and, separately, fixes
  why the redesign read as barely-there even before the color mistake: several
  screens never got the bold-uppercase title treatment the rest of the app
  did.
  - **Green (`--accent`) is the primary/interactive color again** in both
    themes — buttons, the active tab, focus rings, toggles, the calendar's
    "today" outline, and both progress charts. Orange (`--brand-forge`)
    stays reserved for the streak, PR values, and the suggested-day border.
  - **The home streak is now a full-width hero block** instead of a small
    pill — a big solid-orange card with a large streak number, replacing the
    understated badge that made the whole redesign feel like nothing had
    changed.
  - **Bold uppercase screen titles extended to the spots the original sweep
    missed**: the workout screen's day title, the exercise name during a
    workout, and each day's name in the home list now match the same
    bold/uppercase/tight-tracking treatment already used on onboarding and
    settings titles.
  - The weight-suggestion "Apply" chip is now a green pill instead of a flat
    gray button, matching its counterpart in the mockup.
  - Dark-mode-by-default from v1.6.0 is unchanged — this release only
    corrects color roles and typographic consistency, not the theme default.
  - Bumped the service worker cache to `gainpath-v9`.

## [1.6.0] - 2026-07-10

### Changed
- **Made the "Forge" redesign match what was actually proposed and approved.**
  v1.5.0 shipped a much more conservative interpretation than the approved
  mockup — orange was only used as a small streak/border highlight, green
  stayed the primary button/accent color in both themes, and the app still
  opened in light mode by default. None of that matched the bold, dark-first
  design that was actually signed off on. This release corrects it:
  - **Orange (`--accent`) is now the primary accent in both themes** —
    buttons, focus rings, the active tab, the calendar's "today" outline,
    toggles, and both progress-tab charts (previously all green) now use the
    Forge orange. Primary-button text switched from white to a warm near-
    black (`--accent-ink`) since white no longer meets contrast against the
    brighter dark-mode orange.
  - **Dark mode is now the default** for new installs (`CFG.darkMode`
    defaults to `true`), matching the mockup's dark-first flagship look
    instead of requiring a trip to Settings to see it. `manifest.json`'s
    `background_color`/`theme_color` and the `<meta name="theme-color">` tag
    were updated to the dark background so the PWA splash screen and browser
    chrome match on first launch.
  - Green is preserved as a secondary/positive-confirmation color (checkmarks,
    the "this week" pill, the logo wordmark) rather than removed.
  - Regenerated all 12 README screenshots again to reflect the corrected
    palette and the new dark-first default.
  - Bumped the service worker cache to `gainpath-v8`.

## [1.5.1] - 2026-07-09

### Fixed
- **Chart y-axis labels showed raw floating-point noise** (e.g.
  `83.80000000000001kg`) for body-weight and estimated-1RM values whose
  auto-generated tick steps didn't land on clean decimals — a pre-existing
  bug, exposed while regenerating the v1.5.0 screenshots with realistic
  weigh-in data. Chart.js's tick values are now rounded to one decimal place
  before being labeled.

## [1.5.0] - 2026-07-09

### Changed
- **"Forge" visual identity.** A palette and component pass across the whole
  app, evolving the v1.3.0 refresh toward a bolder, block-based look:
  - Warm-toned neutrals replace the previous cool greys in both themes (dark
    mode's background is now a warm near-black `#14120F` instead of neutral
    `#1c1c1e`; light mode's page background and borders got the same warm
    shift).
  - Gradients on buttons, badges, progress bars, the home-screen hero card,
    and stat pills are flattened to solid fills — cards read as blocks, not
    glows. Card borders are thicker (1.5px) and corner radii are tighter
    (`--radius` 16px → 11px) for a harder-edged feel.
  - Screen titles and section headers (onboarding steps, sheet titles, `h2`,
    `label`) are now bold, uppercase, and tightly tracked instead of regular
    sentence case.
  - Two new semantic colors: a **Forge orange** highlight (`--brand-forge`)
    now marks the streak pill, the home hero's top edge, and the suggested-
    workout border — the one "hot" accent reserved for moments that deserve
    attention. A dedicated **PR gold** (`--brand-gold`) now marks the "New
    PR!" toast and every PR value in the PR list, separating personal-record
    moments from the existing amber "suggestion" color they used to share.
  - Consolidated several ad-hoc hardcoded hex colors (suggestion chips,
    machine-weight badges, install/backup nudges, warm-up/dropset badges)
    into the existing design-token system for consistency and easier future
    theming.
- Bumped the service worker cache to `gainpath-v7` since the cached CSS
  shell changed.

## [1.4.0] - 2026-07-06

### Fixed
- **Weekly streak was stuck at 1 in timezones ahead of UTC.** Date keys
  (`dkey`/`mkey`) were derived via `toISOString()` (UTC), so in UTC+ timezones
  (e.g. the Philippines, UTC+8) the streak's week-continuity check compared a
  once-shifted week key against a twice-shifted one and always broke after the
  first week — two complete weeks showed as a 1-week streak. Keys are now built
  from local date components, and a one-time migration repairs any stored
  session whose `dk`/`mk` was stamped with the previous day's UTC date (the
  human-readable `date` field was always local, so it's the source of truth).
  The same bug also stamped any workout logged before 8:00 AM with yesterday's
  date, which skewed "this week" counts and the PDF report's calendar.

### Added
- **Workout calendar on the home screen.** "Recent sessions" is now led by a
  monthly calendar: days you trained are filled with the workout's day-type
  color (with a legend below), today is outlined, a dot marks days with more
  than one session, and tapping a day opens that session for review/editing.
  Month arrows navigate back to your first logged month, and a footer line
  summarizes the month (workouts + total volume lifted). The compact recent-
  sessions list stays below the calendar.
- **Exercise pickers are sorted by equipment.** The swap/add exercise lists
  (and search results) now order each muscle group's exercises barbell →
  dumbbell → machine → cable → other → bodyweight, with a small equipment
  label on each row, so a given exercise is much faster to find.
- **Rep targets set during a workout now carry over.** Changing a set's reps
  mid-workout is remembered the same way weights are: the next session
  pre-fills that exercise's rep target from your last completed work set
  (explicit per-day planned reps and the pyramid scheme still behave as
  before; timed holds are excluded).

### Security
- **Hardened backup import against malicious files.** Imported backups are now
  shape-validated (bad files no longer half-apply before erroring) and all
  imported strings are stripped of HTML metacharacters; user-visible strings
  (day names, session fields, machine names, PR entries) are HTML-escaped at
  render time, and inline-handler arguments are properly escaped so quotes in
  imported data can't inject script.
- **CDN scripts are now integrity-pinned.** Chart.js, jsPDF, EmailJS, and the
  Tabler icons stylesheet load with Subresource Integrity hashes and exact
  pinned versions (EmailJS `@4` → `@4.4.1`, Tabler `@latest` → `@2.47.0`), so
  a compromised or corrupted CDN response is rejected by the browser. The
  service worker no longer caches failed CDN responses (which SRI would then
  reject forever) and its cache was bumped to `gainpath-v6`.

### Changed
- Regenerated `home.png` and `dark-mode.png` screenshots to show the new
  calendar, and updated the README (features, screenshots' alt text).

## [1.3.0] - 2026-07-05

### Changed
- **Visual refresh across the whole app.** Same layout, brand colors, and
  single-file architecture — a bolder token layer instead of a flat one:
  - New shadow scale and a bumped corner radius (12px → 16px) applied to cards,
    day buttons, buttons, and stat tiles.
  - Primary buttons, the suggested-day border, the "Done" set chip, and PR
    badges now use a brand-green gradient instead of a flat fill.
  - The home screen's logo/greeting/streak/weekly-goal are unified into one
    tinted hero panel instead of floating separately.
  - The rest-timer ring is now a conic-gradient that visibly sweeps down as
    rest elapses (same red/amber/neutral thresholds as before), instead of a
    static colored border.
  - The session-summary stat tiles (Duration/Volume/Exercises/Sets) each get
    a distinct subtle color tint instead of being visually identical.
  - Screen navigation gets a brief fade/slide transition
    (`prefers-reduced-motion` respected).
- **Fixed a real dark-mode bug in the Progress charts**: gridlines were
  hardcoded to `rgba(0,0,0,.05)`, which was nearly invisible on dark
  backgrounds. Grid and tick colors are now derived from the active theme, and
  the line chart's fill is now a canvas gradient instead of a flat translucent
  color.
- **Fixed a display bug in session volume**: large volumes rendered as e.g.
  "2kkg" (the abbreviated "2k" ran straight into the "kg" unit with no
  separator). `fmtVol()` now inserts a space before the unit when abbreviating.
- Regenerated every screenshot in `images/screenshots/` (referenced from
  `README.md`) to reflect the new visual design — they were still showing the
  old flat look.

## [1.2.9] - 2026-06-29

### Changed
- **Renamed 3 exercises** to standard fitness industry names:
  - `Cable row` → `Seated cable row`
  - `Dumbbell reverse fly standing` → `Bent-over dumbbell reverse fly`
  - `Vertical leg raise` → `Hanging leg raise`
- **Added missing step-by-step instructions** for Smith machine bench press
  (was the only exercise in the pool without an EX_INSTRUCTIONS entry).

## [1.2.8] - 2026-06-29

### Added
- **8 new exercises** added to the exercise pool (available via Add/Swap in any
  day): Chin-ups, Wide-grip cable row, Cable tricep kickback, Dumbbell sumo
  squat, Single-arm cable fly, EZ bar front raise, Hack squat calf raise, Back
  extension. Each has its image, form tips, and step-by-step instructions.
- **Exercise instruction sheet.** A `?` button next to every exercise name during
  a workout opens a bottom sheet with step-by-step instructions — equipment
  setup, starting position, movement, and key form notes. Instructions are stored
  in a dedicated `EX_INSTRUCTIONS` structure separate from `EX_TIPS`; the random
  coaching tip shown during rest is unchanged. ~90 exercises covered.
- **Toggle a completed set back to undone.** Tapping a "Done" set during a
  workout now marks it undone again, so accidental taps can be corrected without
  abandoning the session.

### Changed
- **Day config persists when you go back.** Opening a workout day to configure
  exercises (add, remove, reorder, change weight) and then tapping back without
  starting now saves those changes automatically — the day reopens with your
  edits intact next time.
- **Mid-workout exercise edits apply on back.** Changes made via the mid-workout
  edit screen (reorder, swap, weight adjustments) now apply immediately when you
  tap back, without requiring the "Save & continue" button.
- **New exercise weight defaults to your estimated weight.** When adding an
  exercise for the first time, the weight field in the day-edit config now shows
  the estimated starting weight based on your profile instead of the generic base
  weight.
- **Merged flat dumbbell bench press duplicates.** All instances of
  `Bench dumbbell press` are now unified under `Bench dumbbell chest press`.
  Removed the stale duplicate entry from the exercise pool and the program day
  lists.
- **Removed duplicate `Incline bench dumbbell rear delt fly`** from the upper-body
  day — was appearing twice in the same day.

## [1.2.7] - 2026-06-27

### Added
- **Rate an exercise while the last-set rest timer is still counting down.** The
  per-exercise "How did it feel?" buttons now appear inline on the rest screen
  after an exercise's final set, so you can tap your rating during the rest
  instead of waiting for the timer to end. If you rate during the rest, the app
  skips straight to the next exercise when rest finishes; if you don't, the
  standalone rating screen still appears as before. (Superset round-rests are
  unaffected — this only applies to the rest after an exercise's last set.)
- **The last-set rest timer now previews the next exercise's first set.** In
  addition to the next exercise's name, it shows the weight and reps of its
  first (or warm-up) set, so you can set up plates/machine and get ready while
  resting.

## [1.2.6] - 2026-06-26

### Changed
- **Streak is now a weekly streak, not a daily one.** Counts consecutive weeks
  where you completed at least your target number of workouts (`freq`/week).
  Week boundaries are Monday–Sunday. The current in-progress week doesn't break
  the streak (it counts only once you hit your target for the week). Label
  updated to "wk streak" everywhere.

### Fixed
- **Warm-up sets now follow exercise position, not a hardcoded flag.** Previously,
  `wu:false` exercises (most cable and dumbbell isolation moves) could never receive
  a warm-up set even when first in their muscle group. Now the first exercise per
  muscle group with a non-zero base weight always gets the warm-up, so reordering
  exercises correctly adapts warm-up assignment to whatever is first.

## [1.2.5] - 2026-06-26

### Changed
- **Russian twist** is no longer locked as bodyweight-only — users can now
  log a dumbbell weight when they add resistance, while it still defaults
  to 0 for those doing it unweighted.

## [1.2.4] - 2026-06-26

### Changed
- **"Build a custom program" button moved from the home screen to Settings**,
  placed directly below the split-type selector where it belongs. The home
  screen now stays focused on starting a workout.

### Added
- **Cable rope hammer curl** added to the substitution pool with image.
- **Incline bench dumbbell rear delt fly** image added; the exercise is now
  renamed from "Dumbbell reverse fly standing" in the Pull and Upper day
  templates (pull_m, upper_m) — the standing bent-over variant remains in
  the substitution pool under its own name.

### Fixed
- Replaced wrong **Arnold press** image (was showing a cable lateral raise)
  with the correct seated dumbbell rotational press.
- Replaced wrong **Barbell skull crusher** image (was showing a flat bench
  press) with the correct skull crusher (bar to forehead, elbows up).
- Replaced wrong **Overhead cable tricep extension** image with the correct
  overhead extension (facing away from machine, arms extending overhead).

## [1.2.3] - 2026-06-26

### Added
- **4 more exercises added to the substitution pool** (available via exercise-swap):
  - *Chest:* Machine chest fly
  - *Shoulders:* Smith machine shoulder press
  - *Glutes:* Cable glute kickback, Machine hip thrust
- New exercise images added for all 4 exercises above.

## [1.2.2] - 2026-06-26

### Added
- **16 new exercises added to the substitution pool** (available via exercise-swap):
  - *Chest:* Smith machine bench press
  - *Back:* Smith machine inverted row
  - *Shoulders:* Pike push-ups
  - *Traps:* Smith machine shrug
  - *Triceps:* Diamond push-ups
  - *Hamstrings:* Dumbbell Romanian deadlift, Smith machine Romanian deadlift
  - *Calves:* Dumbbell standing calf raise, Smith machine standing calf raise
  - *Quads:* Smith machine squat
  - *Core:* Russian twist, Mountain climbers
  - *Rear delts:* Dumbbell reverse fly standing (standing bent-over variant — separate from the pending incline bench rename)
  - *Glutes:* (Barbell hip thrust, Smith machine hip thrust, Glute bridge, Dumbbell hip thrust — added in v1.2.1)
- New exercise images added for all 16 exercises above.
- Exercise image prompts file (`exercise-image-prompts-professional.txt`) rewritten with 10 briefs for the next machine batch (Pec deck, Cable glute kickback, Cable pull-through, Smith machine shoulder press, and others) — exercises will be added to the app once images are generated.

## [1.2.1] - 2026-06-26

### Added
- **8 new exercises added to the substitution pool** (available via exercise-swap):
  - *Glutes (new muscle group):* Barbell hip thrust, Smith machine hip thrust, Glute bridge, Dumbbell hip thrust
  - *Triceps:* Barbell skull crusher
  - *Forearms (new muscle group):* Dumbbell wrist curl, Dumbbell reverse wrist curl, Dead hang (timed hold)
- **Standing rear delt fly prompt** added to `exercise-image-prompts-professional.txt` so the actual standing bent-over movement has its own image brief, separate from the incline bench correction.
- New exercise images copied into `images/exercises/` for all 8 exercises above.

## [1.2.0] - 2026-06-26

### Added
- **Per-exercise session history.** The Progress tab now lists every past session for the selected exercise — the work sets you logged, that session's volume and best estimated 1RM, and the feel rating you gave it. Tapping a row opens that session for editing. The data was always there; it just had no view until now.
- **Edit or delete a logged session.** Tapping any session (from the Progress history or the home "Recent sessions" list, which now also shows each session's volume and expands to all sessions via "View all") opens a detail screen where you can fix a mis-logged weight or rep count, or delete the session outright. PRs are recomputed from scratch across all history on every save/delete, so corrections and deletions can't leave a stale PR behind.
- **Volume and estimated 1RM throughout.** Session summaries now show total volume (tonnage) alongside duration/exercises/sets. The progress chart gained a metric selector — plot **max weight**, **estimated 1RM** (Epley), or **session volume** over time. The PR list shows each record's estimated 1RM.
- **Next-weight suggestions from the feel rating you already give.** The per-exercise "Too easy / Just right / Hard / Too much" rating finally drives something: when you reach an exercise, if last time it felt "Too easy" the app suggests a small increase (2.5 kg / 5 lb, doubled for big lower-body and back lifts), and if it felt "Too much" it suggests backing off by the same. It's a one-tap **Apply** (or **Dismiss**) chip shown only before your first set — never a silent change, keeping progression a deliberate decision. Bodyweight and timed-hold exercises are excluded.
- **Edit a machine's saved base weight.** Machine base weight (the frame weight, asked once the first time you use a machine and added to the plates you load for the total) had no way to fix afterward if you guessed wrong. Settings now has a "Machine base weights" card listing every machine you've recorded, editable inline or removable (removing makes the app ask again next time you use that machine).
- **Add an exercise to a day's plan.** The day-edit screen (and the mid-workout "edit remaining exercises" screen) could already reorder, swap, and delete exercises, but not add one — an "Add exercise" button next to "Reset to default" opens the same body-part-then-exercise picker used for swapping, and appends the pick to the end of the list instead of replacing one.
- **Repeat last workout.** The home screen now shows a one-tap "Repeat last workout — <day>" button when you have history, jumping straight into the day editor for the most recent day (weights prefilled from your saved values as usual) instead of making you find it in the day list.
- **Text search in the exercise picker.** The swap/add-exercise picker was muscle-group drill-down only (pick a body part, then an exercise). It now has a search box over the whole exercise pool — type any part of a name to filter across all body parts at once. The same picker backs swap and add, so both benefit.
- **Weekly goal on the home screen.** Alongside the streak, the header now shows "<n>/<freq> this week" — sessions logged since Monday against your chosen training frequency — so the streak isn't the only at-a-glance progress signal.
- **Exercise form cues on the workout card.** The curated per-exercise cue database (~12 tips each) was only surfaced on the rest screen. A single cue now also shows on the exercise card itself while you're logging sets, so the guidance is there when you're actually setting up the lift, not just resting after it.
- **Rest-timer sound and vibration, with a toggle.** The rest timer now plays a short beep (and vibrates, on devices that support `navigator.vibrate`) when it hits zero, so you don't have to watch the screen. A "Rest timer sound" switch in Settings turns it off.
- **Bodyweight & measurements tracking with a trend chart.** Body weight was collected once at onboarding and never revisited. The Progress tab now has a "Body weight" section: log a weigh-in (date + weight, plus optional waist/arms), see your latest entry and a line-chart trend, and review/delete recent entries. Weigh-ins are date-keyed (re-logging the same date updates it), stored under a new `gp_bw` key, and included in the JSON backup/restore.
- **Dark mode.** A "Dark mode" toggle in Settings switches the whole app to a dark theme, implemented via CSS custom properties so every screen, chart, and control follows. The choice is saved and reapplied on launch.
- **Multi-step ramping warm-ups.** Warm-ups were a single set at 50%. Settings now offers 1, 2, or 3 ramping warm-up sets (e.g. 40/60/80% of the working weight) on the first exercise of each muscle group, for lifters who want to build up to heavy compounds gradually.
- **Plate calculator.** A plate icon next to each weight input opens a per-side plate breakdown for the target weight ("20 + 10 + 2.5 per side"), accounting for the bar/machine base weight and your kg/lb plate set, so you don't have to do the math at the rack.
- **Pyramid set style.** Onboarding and Settings now offer "Straight sets" (same weight/reps across work sets) or "Pyramid sets" (reps step down as weight goes up, e.g. 12/10/8). For both styles, changing the **first** work set's weight recalculates the remaining sets for you; for pyramids the rep ladder is fixed and the weights ramp, for straight sets weight and reps propagate unchanged.
- **Supersets, circuits, and drop sets.** Two new ways to structure work:
  - **Supersets / circuits** — in the day editor, a link button joins an exercise with the next one; consecutive linked exercises form a group (2 = Superset, 3+ = Circuit), shown with a colored bracket and A1/A2 tags. During the workout the group is executed by alternating: you do one work set of each linked exercise back-to-back with no rest, then rest once per round before looping back to the first. Each exercise still gets its own feel rating (asked when the group finishes) and contributes to volume/PRs exactly as a normal exercise. Links are saved per day (a new `gp_cfg` `dayLinks` map) so they persist as that day's default, and survive a mid-workout reload.
  - **Drop sets** — a "+ Drop" button on any work set marks it done and immediately appends a lighter set (70% of the weight, same reps) to keep going past failure. Drop sets count as work sets for volume and PR purposes and flow through the normal done/rest pipeline.
- **Custom routine / program builder.** Beyond the five fixed split templates, you can now build your own program: name it, add training days, name each day, and set each day's exercises with the full day editor (add/swap/reorder/delete, planned sets/reps/weight, and supersets all work the same). Saving activates the program — the home screen shows your custom days, and they behave like any built-in day. The program is selectable in Settings alongside the built-in splits, editable later, and deletable (deleting keeps your logged history). Stored in `gp_cfg` (`customProgram` plus the existing per-day `customDays`/`dayLinks`), so it rides along in backup/restore.

### Changed
- **The Progress chart now tracks one bellwether lift per body part instead of any exercise.** Picking from a flat list of every exercise made the chart noisy and didn't answer "am I getting stronger" the way a single tracked lift per body part does. The chart's exercise dropdown is now a body-part dropdown — chest → Flat barbell bench press, back → Barbell row, quads → Barbell back squat, shoulders → Barbell overhead press — and defaults to plotting Estimated 1RM instead of max weight. Body parts without one obvious 1RM-style compound lift in this app's pool (arms, hamstrings, calves, core, traps, abductors/adductors, rear delts) are left out rather than forced into an arbitrary pick. The separate "Session history" list below the chart still lets you browse any exercise's full history — it got its own dropdown so restricting the chart didn't take that away.
- **Dropped the "AI" branding everywhere now that the only genuine AI feature (the user-API-key coaching, see below) is gone.** The starting-weight estimate that remains is a deterministic formula based on your body stats, experience level, and strength baseline — it was only ever *called* "AI" as marketing, so the label is now misleading. Renamed across the app's user-facing copy and the docs:
  - **App (`index.html`):** page `<title>` and the onboarding splash tagline drop "AI"; the onboarding "🤖 Let AI estimate" weight option becomes "📊 Estimate for me"; "Helps the AI personalise…", "AI will estimate from other data", "Calibrates your AI coach", the setup-summary "AI estimate" line, and the first-set-weight "AI suggests:" banner all reworded without "AI". Two of these also overstated progression as automatic ("AI adjusts from then on" / "AI will adjust from your next session onwards") — corrected to say the weight simply defaults to your last logged value next time, which is what actually happens. Internal identifiers (`startingWeights:'ai'`, `getAIEstimatedWeight`, the `sw-ai`/`fsw-ai` element ids) are left unchanged — they're not user-visible and renaming them risks breaking saved-config compatibility.
  - **`manifest.json`:** PWA `name` drops "AI" (was "GainPath — AI Workout Tracker"), so the home-screen install label matches the app.
  - **`README.md`:** title, the "AI-powered" intro line, the onboarding "AI estimate" bullet, and the "Smart weight system" lead bullet all de-AI'd.
- **Removed dead Anthropic API handling from the service worker.** `sw.js` had a fetch-handler guard that let `api.anthropic.com` requests bypass the cache for "the app-level AI queue" — that queue no longer exists, so the guard is gone. The service-worker `CACHE_NAME` was bumped as the cached shell changed across this release and ships at `gainpath-v4`, so the updated shell replaces any older cached one.
- **README now carries a screenshot under each feature section instead of a single grid at the top.** The old layout grouped six screenshots into one table under the intro; the README now embeds one focused screenshot directly beneath each feature heading (training splits, day editor with a superset, custom program builder, onboarding, plate calculator, rest timer, dark mode, progress, PDF report, backup, feedback). Regenerated with a throwaway Playwright script against seeded demo data (not checked in); the now-unused `workout.png`, `bodyweight-plank.png`, and `prs.png` were removed.

### Removed
- **Removed the user-supplied-API-key "AI coaching" feature.** It briefly existed earlier in this Unreleased window (an "AI coaching" card in Settings for a personal Anthropic API key, upgrading the rest-screen tip, post-exercise feel rating, and end-of-session summary with live Claude responses). Pulled before release: every call billed straight to the user's own Anthropic account with no caching or rate-limiting — one call per set, per exercise rating, and per session, on top of any claude.ai subscription, which doesn't cover API usage. There's no way to make that genuinely free short of running a backend (relocates the cost/key, doesn't remove it) or a local in-browser model (large lift, against this app's single-static-file design), so the feature is gone rather than kept as a paid option. The Settings card, the API-key storage/management functions, and all three call sites are removed; the offline per-exercise tips, weight math, PR tracking, and RPE/session-feel rating underneath them are untouched and work exactly as before.

### Fixed
- **The next-weight suggestion chip ignored a weight/reps plan you'd just set.** If you opened a day's plan before starting a workout and explicitly set a custom weight for an exercise, the new RPE-based suggestion chip (added earlier in this Unreleased window) still showed up on that exercise proposing a different weight from your last session's feel rating — contradicting the plan you'd just made, and silently replacing it if you tapped Apply out of habit. The chip now only appears when you haven't already planned a weight for that exercise this session, matching how the first-set-weight prompt already deferred to an explicit plan.
- **README described several AI features that never actually worked.** The "🤖 AI coaching" section (per-set AI feedback, RPE next-session recommendation, end-of-session AI weight recommendations) and a "Tech stack" bullet credited to Claude were describing a feature that called the Anthropic API with no key and had never functioned since launch. Removed the inaccurate claims, rewrote the rest-timer section to describe what's actually there (offline tips, RPE/session-feel rating), and corrected a "How to use" step that overstated automatic weight adjustment — progression has always been a manual decision based on your last logged weight, AI or not.

## [1.1.2] - 2026-06-24

### Added
- **README screenshots.** Added a 6-image screenshot grid (`images/screenshots/`) right under the intro: home/day-picker, the exercise day editor, live workout logging, the bodyweight weight-modifier + plank hold timer together, the weight-progression chart, and the all-time PR list — covering the features that are hard to picture from text alone. Generated with a throwaway Playwright script against seeded demo data (not checked in), screenshotting the `.app` element directly rather than the full viewport so each image is tightly cropped to its actual content.
- **Rest-timer tips replace the rest-screen "AI assessment."** Each rest period now shows a random tip about the exercise you're resting from, drawn from ~12 curated form/efficiency/common-mistake/safety cues authored for every one of the 65 exercises in the database. The final rest before moving on to a new exercise shows a tip about *that* upcoming exercise instead, and the "Next:" line now names the actual next exercise rather than a generic "Next exercise" label.
- **Confirmation before leaving an exercise unfinished.** Tapping "Next exercise" or "Finish workout" while any set — including the warmup — is still unmarked now asks for confirmation first instead of silently moving on.
- **Mid-workout reorder now includes the exercise you're currently on, if you haven't done its first set yet.** Previously the mid-workout editor always excluded the in-progress exercise; now, as long as its first set (warmup or otherwise) isn't marked done, you can still bump it later in the queue, swap it, or delete it.

### Changed
- **README rewritten to reflect that exercises are no longer fixed per day.** The old "Male/Female workout plans" section listed exact exercises per split/day, which stopped being accurate once exercises became fully reorderable/swappable/deletable. Replaced with a "What each day hits" section describing the muscle groups each day targets (e.g. Push = Chest, Shoulders, Triceps), generated from the actual `EX` muscle-group tags rather than guessed from names, with a note that these are defaults you fully control. Also documented the exercise-customization, planned sets/reps/weight, bodyweight weight-modifier, and plank-timer features in the main Features list, none of which were mentioned there before.

### Removed
- **The "AI assessment" feature (rest-screen feedback, post-exercise "next session" tip, and end-of-workout recommendations) called the Anthropic API directly from the browser with no API key and no backend, so it could never succeed regardless of actual connectivity** — which is why it was permanently stuck "on hold," with failures from one workout sometimes only surfacing as a home-screen banner during the next one. Removed the non-functional fetch calls, the retry queue, and the "AI insights ready" home-screen banner. The rest screen's feedback is replaced by the new static tips above; the other two surfaces are simply gone.

### Fixed
- **Planned reps/weight set in the pre-workout editor were silently discarded for first-time exercises.** Starting a workout correctly built the session from the planned targets, but for any first-time exercise with "manual" starting weights, a first-set-weight prompt then popped up defaulting to the exercise's generic baseline weight — and accepting it silently overwrote the planned weight. That prompt is now skipped whenever a planned weight was already set for that exercise.
- **An in-progress exercise edit (reorder/swap/delete/planned targets), an open swap-picker screen, or an active plank hold could be lost if the app got backgrounded or killed before being saved/committed** — none of these were part of the persisted in-progress snapshot, unlike the rest of an active workout. All three now survive a reload/restore the same way the rest of a workout already does:
  - Opening the day editor — before *or* during a workout — now persists immediately, including swap-picker state (which body part/exercise list is showing) and which row's sets/reps/weight panel is expanded. Restoring drops you back into the same editor screen, mid-workout vs pre-workout context preserved.
  - Cancelling an edit (back arrow) now explicitly discards it instead of leaving stale data sitting in the persisted snapshot.
  - An in-progress plank hold now resumes counting from real elapsed wall-clock time on restore, the same way the rest timer and elapsed-workout clock already do — previously it would have silently reset.

## [1.1.1] - 2026-06-23

### Added
- **Reorder/swap/delete exercises mid-workout, not just before starting.** A new icon button on the workout screen header opens the same exercise-editor used pre-workout, scoped to the remaining (not-yet-reached) exercises in the session — the current and already-completed exercises are left untouched. Saving updates the live session immediately and, like the pre-workout editor, remembers the new order/swap as that day's default going forward.
- **Tap an exercise in the pre-workout/mid-workout editor to set its planned sets, reps, and weight (or added/assisted weight for bodyweight exercises) before starting it.** Previously the editor only let you reorder/swap/delete; now tapping a row expands an inline editor for that exercise's targets, which are used instead of the usual saved-weight/AI-estimate/app defaults once you reach that exercise.
- **Tapping into a weight or reps field now auto-selects its current value**, so typing immediately replaces it instead of requiring it to be manually erased first. Applies to every weight/reps number input in the app: live workout sets, the bodyweight magnitude input, the first-set-weight screen, the machine tare-weight screen, and the new planned sets/reps/weight editor.

### Fixed
- **The swipe-action background layer on exercise-editor rows was intercepting taps on the expanded sets/reps/weight editor underneath it**, making those inputs unclickable on some layouts. It's now purely decorative (`pointer-events:none`) — actions stay driven by the swipe gesture and icon buttons only.

## [1.1.0] - 2026-06-23

### Added
- **Exercise customization: reorder, delete, and swap exercises on any workout day before starting it.** Tapping a day on the home screen now opens an edit screen listing that day's exercises instead of jumping straight into the workout.
  - Drag the grip handle to reorder, tap the trash icon to delete (or swipe a row right-to-left), tap the swap icon to replace an exercise (or swipe left-to-right) by picking a body part and then a replacement from that part's pool.
  - Customizations are saved per day (`CFG.customDays`) and become the new default for that day going forward; "Reset to default order" reverts to the app's built-in list. Backup export/import already round-trips this automatically since it's just part of `CFG`.
  - The swap picker draws from a deduplicated pool of every exercise across all existing day arrays plus 27 newly-imaged substitution-only exercises (chest, back, shoulders, biceps, triceps, traps, core, quads, hamstrings, calves) — the same images added in the prior entry, now actually wired into the `EX` database via a new `EX.sub` array. `cable-rope-hammer-curl` is in the pool without an image yet (pending re-download) and falls back to the YouTube tutorial link like any other un-imaged exercise.
- **Optional added/assisted weight for bodyweight exercises** (push-ups, pull-ups, tricep dips, plank). Each set now shows a small mode toggle (Bodyweight / +Added / −Assisted) next to a magnitude input, instead of a static "BW" label — for a weighted vest/dip belt or a resistance band/assisted machine. Stored as a single signed number (positive = added, negative = assisted) so existing PR-detection and "last weight used" logic work unchanged; PR toasts, the rest screen, the PR list, and the monthly PDF report all display it as "+10kg added" / "15kg assisted" / "Bodyweight" instead of a raw number.
- **Isometric hold timer for Plank.** Instead of a reps field, Plank's sets show a Hold/Stop stopwatch that counts up and records the held duration (displayed as "Xs held" in PR toasts/PR list/PDF report) — separate from the existing rest timer between sets. "Mark done" is disabled until a hold has been recorded, and PRs now register for hold-duration improvement even with no added weight (previously the PR check skipped any set with 0 weight).
- **Editing reps or weight on a set now propagates to that exercise's other not-yet-completed sets** (so adjusting set 1 doesn't require repeating the edit on sets 2 and 3) — sets already marked done are left untouched.
- **27 new exercise reference images** (`images/exercises/`) for the exercise-substitution feature above — illustrated 3-panel tutorials covering chest (flat barbell bench press, decline dumbbell press, cable chest fly, machine chest press, push-ups), back (barbell row, single-arm dumbbell row, chest-supported machine row, pull-ups), shoulders (barbell overhead press, machine shoulder press, cable lateral raise, Arnold press), biceps (barbell curl, preacher curl), triceps (close-grip bench press, single-arm tricep kickback, tricep dips), traps (barbell shrug), core (plank, cable crunch), quads (leg extension, barbell back squat, Bulgarian split squat), hamstrings (seated hamstring curl, Romanian deadlift), and calves (seated calf raise). Cable rope hammer curl is still pending re-download.

### Changed
- **README: moved the PayPal support link up to the top, under the live-app link**, instead of being the second-to-last section after Contributing — donation asks get buried at the very bottom otherwise.

## [1.0.0] - 2026-06-23

### Fixed
- **Rest timer no longer gets stuck at 0 — it now auto-advances** (GitHub issue #1). Previously the countdown just stopped at 0 and the only way back to the workout screen was tapping "Skip rest"; now reaching 0 automatically returns to the workout screen, matching what "Skip rest" already did.
- **Rest timer now also appears after the last set of an exercise.** Previously `dset()` skipped the rest timer entirely on an exercise's final set; now it shows a "rest before next exercise" countdown, and when that countdown finishes it automatically triggers the same effort-rating ("Next exercise"/"Finish workout") flow as the manual button — it no longer dumps you back on the workout screen.
- **Rest timer now plays a sound** at 5 seconds remaining and when it ends, via a Web Audio API tone (no asset files, no new dependency) — addressing the issue's request for audio feedback now that auto-advance means you might not be looking at the screen when it ends.
- **Export backup now always saves as `gainpath-backup.json`** instead of `gainpath-backup-<date>.json`. The dated filename meant every export created a new file rather than overwriting the previous backup, defeating the "tap Export, get the latest backup" workflow; the browser's own download/duplicate-file handling now determines overwrite-vs-rename behavior, but at least repeated exports stop generating an ever-growing pile of differently-named files.

### Added
- **Offline support via a service worker + web app manifest.** GainPath's app
  shell (markup, branding icons, and the four CDN scripts/styles it depends
  on — Tabler Icons, Chart.js, jsPDF, EmailJS) now keeps working with no
  network on repeat visits, and exercise images cache themselves
  opportunistically as they're viewed rather than via a hand-maintained
  precache list.
  - `manifest.json` — new web app manifest for Android/desktop PWA
    installability; iOS continues to use the existing `apple-touch-icon`/
    meta-tag based Add to Home Screen flow, unchanged. Reuses the existing
    `apple-touch-icon.png` (180x180) and `logo.png` (256x256) as its icon set
    rather than generating new 192/512 assets — a known minor gap against PWA
    best practice, not a blocker.
  - `sw.js` — new service worker. Navigation requests are network-first,
    falling back to cache when offline, to preserve the always-fresh-when-
    online intent behind the page's `Cache-Control: no-cache` meta tag;
    same-origin images are cache-first with opportunistic runtime caching;
    the four cross-origin CDN files are precached at install and served
    cache-first at runtime. Requests to `api.anthropic.com` are explicitly
    passed through untouched — the AI queueing below, not the service
    worker, owns retry/offline behavior for those calls. Cache versioning is
    a manually-bumped `CACHE_NAME` string with an `activate` handler that
    deletes any previously-named cache.
- **AI assessments now queue and retry instead of just failing when
  offline.** All three Claude API call sites (per-set rest feedback,
  per-exercise next-session tip, end-of-workout recommendations) now detect a
  network failure and, instead of showing "unavailable," show "On hold — will
  continue when you're back online," persist the prompt to a retry queue
  (`gp_ai_queue` in `localStorage`), and automatically retry when
  connectivity returns — on the browser's `online` event, and once at app
  boot if already online (covering the case where the app was closed while
  offline and reopened later already connected). If the user is still on the
  same screen when a retried call succeeds, the result updates in place;
  otherwise it surfaces as a new "AI insight ready" banner on the home
  screen, reusing the existing install-nudge/backup-nudge banner slot and
  disclosure-toggle pattern. Retries are capped at 5 attempts per item.
- **Pause/resume control for the workout elapsed-time clock.** A new button next to the elapsed-time display on the workout screen freezes/resumes `ST.es` (e.g. for an interruption mid-session) without losing or jumping the recorded time, and the paused state persists across a backgrounded/reloaded session like the rest of in-progress workout state.

- **Dev-only tooling** (doesn't affect the shipped app, which stays a single `index.html` with no build step):
  - `npm run visual-check` — headless-browser smoke check (Playwright) that loads the onboarding and home screens and fails on any console/page error, replacing one-off ad hoc browser scripts.
  - `npm run lint` — ESLint over the inline `<script>` block, scoped to bug-catching rules (`no-undef`, `no-unused-vars`, etc.) only; deliberately excludes formatting rules since the dense inline-script style is intentional. Now also lints `sw.js` directly, with a service-worker-scoped globals allowlist (`self`, `caches`, `clients`, etc.) in `eslint.config.js`.
  - `npm run visual-check`'s static server now serves `.json` (needed for `manifest.json`).
  - `scripts/process_brand_image.py` — reusable Pillow script that turns a square source logo into the full `images/branding/` icon set (transparent-corner logo/favicons + an opaque `apple-touch-icon`), generalizing the one-off processing used for the new logo below.
  - Added a dev-only `package.json`/`package-lock.json` (Playwright, ESLint) and `scripts/requirements.txt` (Pillow) for these tools; updated `.gitignore` for `node_modules/` and the visual-check screenshot output.
- **README: Support section** linking a PayPal donate button, since GainPath has no subscriptions/ads to fund development.

### Changed
- **Replaced the sex-based blue/pink `--accent` color system with the brand green/amber palette as the app's single primary theme.** Following up on the logo/branding work below, after seeing the chrome-only version live we decided to broaden brand green to every interactive element (buttons, tabs, toggles, focus states, progress bars) for all users, and to use brand amber specifically as a "highlight" color for PRs, streaks, and the suggested-next-day badge — replacing those elements' previous blue/purple/gray styling.
  - `--accent` is now a constant brand green (`#153F29`) regardless of `CFG.sex`; `accentColor()`, the monthly PDF report header, and the progress chart line color all updated to match.
  - The "Suggested" day badge/border, "Suggested next" label, all-time PR values, the "New PR!" toast, and the home screen streak pill now use the brand amber highlight pairing (`#FAEEDA`/`#633806`) instead of blue/purple/gray.
  - The monthly PDF report's "New PRs" and "Streak" stat tiles and "New personal records" rows now use amber instead of purple, and the header band uses brand green instead of the old sex-based blue/pink.
  - `CFG.sex` is unchanged and still used for choosing male/female exercise variants — only its effect on color was removed.

### Added
- **GainPath branding/logo.** Added the app's new logo (dumbbell + upward arrow mark in brand green/amber) across the app.
  - `images/branding/logo.png`, `favicon-16.png`, `favicon-32.png`, and `apple-touch-icon.png` generated from the source artwork, with the artwork's black corner padding made transparent (and re-flattened onto the brand cream background for the alpha-intolerant `apple-touch-icon`).
  - Favicon and `apple-touch-icon` `<link>` tags added to `<head>`, plus a `theme-color` meta tag, so the logo now shows as the icon when the app is added to an iOS home screen (previously a generic page screenshot was used).
  - Logo displayed next to the "GainPath" title on the onboarding welcome screen and the home screen header.
  - Introduced `--brand-green`/`--brand-amber` CSS variables and recolored the "GainPath" title text in those two header areas to brand green. The existing sex-based `--accent` system (blue/pink, used for buttons, tabs, badges, progress bars, etc.) is intentionally left untouched — brand colors are chrome-only and don't replace per-user accent personalization.
- **Home-screen-install prompt, backup nudge, and restore-from-backup shortcut**, addressing the risk that iOS Safari purges `localStorage` (and all workout data) after 7 days of site inactivity if the app isn't installed.
  - A dismissible banner now appears on the home screen when the app is running in regular Safari (not standalone) explaining that adding it to the Home Screen prevents the 7-day auto-erase, with an inline "How to add" step-by-step (iOS has no programmatic install prompt, so this is instructional). Dismissing it via "Maybe later" persists via `localStorage` and won't reappear.
  - Once installed (or once the install banner is dismissed), a periodic "Back up your data" nudge appears in the same banner slot for users with at least one completed workout, with a one-tap "Back up now" button wired to the existing `exportData()`. It resurfaces every 7 days, tracked via the most recent of the last export date or last time the nudge was shown/dismissed — never on every single load.
  - The onboarding welcome screen now has a "Restore from backup" link beneath the usual "Continue" flow, wired to the existing `importData()`, so recovering from a wipe is the first thing a returning user sees instead of something buried in Settings.

### Fixed
- **Workout state no longer resets when the app is backgrounded or reloaded mid-workout.** Previously, all workout state (current day, exercise index, set data, elapsed time, rest timer) lived only in JavaScript memory. iOS Safari aggressively suspends/reloads backgrounded tabs, which wiped that memory and forced users back to the home screen, losing all progress on the current session.
  - The full workout state is now persisted to `localStorage` after every set completion, exercise change, and screen transition.
  - On page load, an in-progress (not yet finished) workout is detected and restored automatically — same day, same exercise, same completed sets with their weight/reps, and the workout screen is shown directly (skipping onboarding/home).
  - The elapsed workout timer and rest timer now resume based on real elapsed wall-clock time rather than assuming the timer kept ticking while suspended.
  - Saved in-progress state is cleared once a workout is finished (after submitting overall feel) or when the user explicitly taps "back to home" mid-workout — which now asks for confirmation before discarding progress.
  - Fixed a related issue where a delayed AI rest-feedback response arriving after a workout was finished could resurrect stale in-progress state.

### Added
- `CHANGELOG.md` to track notable changes going forward.

## [2026-06-20]

### Changed
- **Replaced YouTube tutorial links with custom illustrated exercise instruction images.** Each exercise card in the workout screen now displays its 3-panel illustrated instruction image (`images/exercises/<exercise-slug>.png`) prominently above the exercise name and sets, full width of the card with aspect ratio preserved, instead of a "Tutorial" button linking out to a YouTube search.
  - If an image fails to load for a given exercise (e.g. one not yet illustrated), the original YouTube tutorial button is shown in its place automatically — nothing breaks for exercises without artwork yet.

### Added
- `image-checklist.md` — a checklist of all 37 unique exercises from the `EX` exercise database in `index.html`, used to track exercise reference images.
- `scripts/match_exercise_images.py` — scans the project root for dropped image files (`.png`/`.jpg`/`.jpeg`/`.webp`), fuzzy-matches each filename against the exercise checklist, and on a confident match renames it to a standardized slug and moves it into `images/exercises/`, checking it off the checklist. Ambiguous filenames are left in place for manual clarification instead of being guessed.
- `images/exercises/` — populated with reference images for all 37 exercises (the last one, "Bench dumbbell press", reuses the "Bench dumbbell chest press" image since both names refer to the same movement, just labeled differently for the male/female exercise variants in the code).
