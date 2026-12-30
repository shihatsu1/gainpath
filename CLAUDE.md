# GainPath — Project Instructions

A fitness-tracking PWA with real users whose only copy of their data is on
their own phone. Protect existing data first.

## Structure

- **No build step, no framework, no runtime dependencies.** `index.html` holds
  markup and CSS; the code is `js/*.js`, plain `<script src>` tags at the end of
  `<body>`. `package.json` is dev tooling only.
- **The js/ files are plain scripts, not ES modules — keep it that way.** They
  share one global scope: inline `onclick=""` handlers call ~150 top-level
  functions by name, `CFG`/`ST`/`OB`/`TUT` are reassigned from several files,
  and the tests reach in by name. Modules break all three.
- **Load order is dependency order** (`index.html` tag list; each file's role is
  in `docs/index-section-map.md`). Functions only hoist within their own file,
  so code that runs at load may only use earlier files or its own. Put new code
  in the file that owns the feature; never re-add an inline `<script>`.
- **Adding a js file:** tag `js/<name>.js?v=<APP_VERSION>` in `index.html` and
  `'./js/<name>.js?v=<APP_VERSION>'` in `SHELL_URLS` (`sw.js`). Every release
  bumps every `?v=` with `APP_VERSION`, so a phone never pairs a new
  `index.html` with a stale script. `visual-check` enforces both and boots the
  app offline from the precache.
  The one exception is `exercise-text-ja.js` / `exercise-text-ko.js`: loaded on
  demand by `loadExText()` (never by a tag), precached, and filling the same
  globals the always-loaded `exercise-text-en.js` declares as empty placeholders.
  Tests that read them call `loadExText('ja')` first.
- **Only the app is published** (`scripts/publish_list.mjs`, deployed by
  `.github/workflows/pages.yml`); a new top-level file or folder the app loads must be
  added there, and `visual-check` fails if the service worker precaches something that
  isn't. Docs, scripts, marketing and the worker never go on the site.
- **One canonical origin:** `APP_ORIGIN` in `js/boot.js` (`https://shihatsu1.github.io`).
  Canonical links, sitemap, guides and the analytics worker's `ALLOWED_ORIGINS`
  must agree with it; `visual-check` and `test:worker` fail otherwise. The old
  `jedmangubat.github.io` is an unclaimed name anyone could publish under: nothing
  trusts it (no allowlist entry, no transfer code) and `visual-check` fails if a
  published file names it.
- **Nothing external is needed to start, and no library blocks parsing.**
  Chart.js, jsPDF and EmailJS live in `vendor/` (versioned file names, hashes in
  `vendor/README.md`) and load on demand through `loadLib(name)`; call sites
  guard with `typeof Chart` / `window.jspdf` or `await loadLib(...)`, never use
  them at the top level of a file, and `sw.js` precaches them (`LIB_URLS`). No
  `<script src="http…">` in `index.html`; `test:a11y` checks.
- **Sheets go through `modalOpen(id,closeFn,opts)` / `modalClose(id)`** in
  `js/ui-core.js` (inert background, focus in, Tab trap, Escape, focus back); a
  new sheet or dialog needs `role`, `aria-labelledby` and those two calls, and an
  entry in `test:a11y`'s `SHEETS`. A sheet may open over another: `modalInert()` frees the top one, and body scroll unlocks only when `MODAL_STACK` is empty.
- **Operational text goes through `t()` in en, ja and ko**: alerts, `confirm()`s,
  banners, status lines, and every `aria-label` (build them with `t()` plus
  `{n}`/`{w}` placeholders). `test:units` fails on a missing key, a missing
  language or a mismatched placeholder. Show dates with `fmtDk()`/`showDate()`;
  stored dates (`dk`, `mk`, `record.date`, PR and weigh-in `date`, CSV) stay as
  they are. Out of scope: the PDF body (Helvetica can't draw ja/ko) and exercise
  data.

## Product rules

- **Not an AI product.** Never call anything "AI" in copy, `manifest.json`,
  README or the title. `getAIEstimatedWeight` and `startingWeights:'ai'`/`sw-ai`
  are legacy identifiers kept for saved configs; the feature is an "estimate".
- **Dark-only "Kinetic" theme.** `#0C1512` base, lime `#C6F24E`, Archivo /
  Space Grotesk / Space Mono. No light theme or toggle. Text on lime is
  `--accent-ink`, never `#fff`.
- **Home has one primary action** (`#h-start-btn`, the suggested day). Repeat
  last is secondary; the streak hero stays `.compact` until the first
  `perfect_week` badge.
- **Back button (web only):** `gpHandleBack()` closes the top sheet or does the screen's own back; it never finishes, cancels or logs. A new
  screen needs an entry there. With a workout running, Home's one primary action is Continue workout (`resumeWorkoutScreen()`).
- **Tabs are Train · Days · Climb · PRs.** No fifth tab: PDF report and backup
  live in Settings → Reports & backup (`openDataSettings()`). Streak card and
  install banner show on Train only (`stab()`). Per-exercise history is on Days.
- **Days and PRs fit one screen, two views each:** Days = Calendar | By exercise (`calSeg()`), PRs = Records | Badges (`prSeg()`).
  Records are tiles per muscle group that open `#prgrp-sheet`; badges are an accordion with one group open. `fitTests` in `test:a11y`
  fails on any overflow at 393x852, 390x844 and 375x667 in en/ja/ko. No titles or hints the tutorial already teaches. Only "Show all",
  a day with several sessions and enlarged text may scroll. The greeting is one line outside Train (`#h-gr.one`): it varies by hour.
- **Climb renders only the visible segment** (`chSeg`/`renderChSeg`): a chart
  drawn in a `display:none` parent is 0px wide. Charts need ≥2 points (else a
  "start here"/"starting point" card), open on 30 days via `chWindow()`, and
  the Strength picker comes from logged lifts (`chLifts()`).
- **First run is three steps** (name + sex; unit, body weight, experience,
  optional known lifts; days/week + split). Only add a question that changes a
  calculation before the first workout. New preferences go in Settings; hold
  any Home nudge until `ST.history` is non-empty (like `checkGymNudge()`).
- **Suggestions are never automatic, with one exception.** Every proposed
  weight change is an Apply/Dismiss chip; don't wire a rating into a weight
  change without a tap. The exception is the pre-fill of a lift last done 4+
  weeks ago (`sessionStartWeight()`): from a related lift logged in the last 28
  days, gap over 15%, with a note and Undo. It only raises (related estimates
  are discounted, so lowering from one is unsafe) and a last rating of 1-2 or 0
  reps left (last non-deload session) holds the weight. Until a set is logged it
  lives only in the workout in progress (`gp_wip`).
- **No invented weight rules.** A new number needs research behind it, or is
  put to the user as a choice marked "no evidence".
- **The rating after each exercise is reps in reserve** (5+ / 3–4 / 1–2 / 0).
  Stored keys stay `easy`/`good`/`hard`/`max`; labels live in `RIR_META`/
  `FEEL_OPTS`, separate from session-level `FEEL_META` — don't merge them.
  `suggestWeight()`: 5+ → full step, 3–4 → small step, 1–2 → hold, `max` twice
  → deload.
- **Ratings are derived, never queued:** `pendingRatings(i)` asks for the exercises of a finished superset, circuit or single exercise
  that have a logged work set, no `exFeel` and no `asked`. A group ends with the normal rest and is rated on the rest screen. Refer to
  workout items and sets by `u`, never by a stored index; `WatchFlow.swift` has the same two functions.
- **Mobility** (`mg:'mobility'`, `isMobility()`): timed or reps, `noPR`, no weights, warm-ups, reps-left rating, deload, volume, Balance or
  swap with strength lifts; its sets still count for history and streaks.
- **Timed holds count down** (`holdTarget()`, js/math.js): the longest logged hold of the last non-deload session, to the nearest 10 s; 30 s the first
  time (a convenience, no research); changed in 10 s steps for this workout only (`item.holdTarget`). At zero it signals, logs itself with `r = target`, and starts rest from `HOLD_START + target` via `completeRunningHold()` (never calling `dset()` on a done set). Stopping early pauses the hold (Pause button, workout clock keeps running) and replaces the running controls in place with Continue, Log {time} (hidden at 0 s held; requires a 3 s press-and-hold on web/iPhone/Watch, short tap shows `Hold 3 s` without resizing, keyboard Enter/Space and VoiceOver log at once, Watch unlocks 0.35 s after phase change), and Reset; leaving the exercise fills in the real held seconds without logging, and finish/cancel clears it. Always compute from `HOLD_START` + `HOLD_HELD_MS`, never from ticks.
- **Pause freezes everything** (`applyWoPause`/`applyWoResume`, `ST.paused`): workout clock, running hold, and running rest (plus Plate Stack) all freeze on Pause and shift forward by the paused duration on Resume; native hold/rest notifications are cancelled on pause and rescheduled on resume. Logging a set, skip, +15 s, or starting a hold while paused resumes first at that tap's time.
- **Supersets:** every logged set, warm-ups included, goes to the next exercise; the rest comes after the round.
- **Deload** (`deloadWeight()`, `deloadSets()`, `deloadOn()`): about 10% lighter
  rounded down to owned gear, same reps, sets × 2/3, applied only in
  `buildSets()`; `sessionStartWeight()` returns the normal weight and the day
  editor shows it. Every item in a deload session is tagged `deload:true`, gets
  no suggestion chip, and is skipped by carry-over, ratings and plan expiry. It
  lasts the day of the first deload session with a logged work set
  (`CFG.deloadDk`; `deloadActive` stays set, so always ask `deloadOn()`).

## Data and storage

- **Never swallow a storage error.** User-data writes go through `lsSave(k,v)`
  and end in `saveOK(group)` / `saveFailed(group)` (raises `#save-alert`;
  groups `cfg`/`data`/`wip`/`lock` fail and clear independently, so one
  successful save never hides another's failure). Rescue paths (`exportData`)
  work from memory, not from a successful write.
- **Stale tabs never overwrite newer saves.** Every user-data `lsSave()`
  (`gp_cfg`/`gp_h`/`gp_p`/`gp_mw`/`gp_bw`) checks `rev_gp` against `MY_REV`.
  A stale tab refuses to write and shows the non-dismissible `#stale-tab`
  sheet (Reload / Back up). Record the revision **before** the data write,
  including launch reconciliation. `rev_gp` deliberately isn't a `gp_*` key,
  so the mirror and backups ignore it. A workout finished in a stale tab stays
  in `gp_done` and merges after reload.
- **The failed-save alert stays keyboard-accessible.** Its Back up button is
  part of the modal Tab cycle in `js/ui-core.js`, even while a sheet is open.
- **A finished workout is never lost to a failed save.** `submitFeel()` keeps
  `gp_wip` and parks the record in `gp_done` if `saveData()` fails;
  `settlePendingDone()` saves it later. History records carry `cid` (the
  workout start time), so retries never duplicate.
- **A stored key that can't be read is never overwritten.** `load()` records it
  in `LOAD_BAD`, `lsSave()` refuses to write it, and the recovery sheet
  (`showLoadRecovery()`) offers download / restore / start fresh (which keeps
  the raw text in `gp_corrupt_<key>`).
- **localStorage is what the app reads; IndexedDB `gainpath` is a verified
  mirror.** `idbRecover()` is the only IDB read (when `gp_cfg` is missing).
  Keep the `pre-idb-2.9.0` backup through upgrades until at least v2.11; only
  a confirmed Reset erases it. The same goes for `pre-2.16.0`, which
  `upgrade216()` writes and verifies before changing anything; Reset waits for
  it. A failed mirror write sets `MIRROR_DEGRADED`
  (shown in Reports & backup) and is never a save failure. Switching reads to
  IDB is a separate future step.
- **Anything that erases user data calls `idbErase()` and `photoClear()`** (not
  `idbClear()`, which spares the `backups` store), or the data comes back.
  `resetApp()` runs `idbErase()` → `photoClear()` → `localStorage.clear()`;
  clear localStorage only after both succeeded. Never say "nothing was
  changed" after photos may be gone.
- **Progress photos** (`js/photos.js`) live only in IndexedDB `gainpath-photos`
  (`photos` = metadata + thumbnail, `full` = image; one transaction for both),
  never in the mirror or `backupPayload()`. Store **ArrayBuffers, never Blobs**
  (WebKit refuses Blobs). Decide "Not saved" with an explicit `failed` flag,
  not by whether an error exists (WebKit can fail with `null`). The card must
  keep saying photos aren't backed up.
- **Restore = `validateBackup()` → `applyBackup()`**: ask before replacing,
  keep `gp_pre_restore` for Undo, stop if it can't be stored, recompute PRs and
  badges. Extend `test:data` whenever backup, restore or storage changes.
  `applyBackup()` sets `gp_restore_pending`: `'pre'` means `gp_pre_restore`
  is a whole dataset used by this restore or undo; `'nopre'` means no undo
  copy. Check the `saveCFG()` / `saveData()` booleans (they don't throw) and
  roll back on failure. `restoreReconcile()` runs before `load()` in
  `js/main.js`, undoing an unfinished restore or finishing an interrupted undo
  forward. If it can't write that complete dataset, `RESTORE_STUCK` blocks
  saves; without an undo copy, announce the possibly partial restore.
- **Exercise history uses chronological order.** `exHistory()`,
  `carrySessions()` and `lastNoteForExercise()` read `chronologicalHistory()`
  (date, then `cid`, then save order). `idx` still points into `ST.history`.
- **Keep recovery UI usable.** The viewport must not disable zoom. A Chart.js
  load failure shows the `chartLoadFailed()` card with Retry.
- **Mid-workout edits are session-only.** `openMidWorkoutEdit()` rebuilds only
  `ST.sd`; its branches in `commitDayEdit()`/`closeDayEdit()` must not write
  `CFG.customDays`/`dayLinks`/`dayPlan`. Pre-start day edits do persist.
- **PRs and badges are derived caches.** Anything that changes or removes a
  logged session calls `recomputePRs()` **and** `recomputeBadges()`. Keep
  `livePR()` and `historyPRs()` on one rule, `prBeats()` (skip warm-ups; zero weight counts
  only for timed holds; skip `noPR` exercises). Badges: eight per group in `BDG_GRP_ORDER`, easiest first (more than eight breaks the fit); a new batch
  updates `NEW_BADGES_40`, which feeds the one-time `CFG.badgeRoster` line. Add to `BADGES` +
  `BDG_GLYPH` (inline SVG; locked = `.lock` class, no second asset) +
  `bdg_<id>_name`/`_cond` in all three languages; weekly logic goes through
  `streakEndingAt()`/`weekTarget()`.
- **`ss('home')` renders Home itself** (`refreshHome()`); don't move that back
  to callers. New screens that cache rendered state render on the way in.
- **iPhone warning:** `isIOS() && !isStandalone()` shows the "could be deleted"
  banner; tests hide it by seeding `gp_ios_warn_dismissed` with a recent date.

## Weight math (`js/math.js`, the GAINPATH MATH section)

- **Known lifts never raise an exercise without a `LIFT_REL` ratio** above `defaultW()` (evidence in the lift-sync doc): one share of the
  squat or bench per muscle group gave 60 kg for a dumbbell leg curl.
- All formulas live here: no DOM, storage writes or UI strings (`test:units`
  fails otherwise). Never silently change a formula's behaviour; an unapproved
  bug gets a `known('Bn', …)` check plus a CHANGELOG "Known issues" line.
- **Every proposed weight is snapped** through `roundToGymWeight(ex,w,dir)`
  (`up`, `down` for deloads) to the user's gear. Dumbbells and kettlebells are
  separate racks: test with `isHandWeight(ex)`, read `handOwned(ex)`/
  `handRack(ex)`, never `CFG.gymDumbbells` directly. Kettlebell is `equipRank` 6
  (display order comes from `EQUIP_ORDER`).
- **Drop sets and pyramids:** `dropWeight()` (70%, rounded down) and `pyramidWeight(ex,first,i)` (nearest owned
  weight, lower on a tie, never under the first set) are the only places those weights are made. `plateBase(ex)`
  says whether plates apply; cables and pin stacks are never snapped to plates there.
- **Starting weights:** `liftEstimate()` via `LIFT_REL`. A new free-weight or
  cable exercise needs a `LIFT_REL` entry. Cables are one-way (never a source
  for free weights, no sync chip). Upper-body bodyweight moves are sources only.
  No lower-body bodyweight moves or plate-loaded machines. Kettlebell lifts are
  type `'k'` (two-way, treated as a dumbbell, the matching dumbbell ratio or a
  little under) or `'K'` (target only, no sync chip: lifts limited by grip or
  balance, and combined lifts like thrusters and clean and press); swings,
  snatches, carries, core and wrist moves get no entry. Dumbbell lifts added
  from the MuscleWiki catalogue follow the same split: `'d'`, or `'D'` (target
  only) for the unstable and combined ones; barbell lifts from that catalogue
  are `'b'` or `'B'` (target only) by the same rule. Related lifts only
  raise a lift (the `syncSuggest()` chip or the pre-fill); otherwise a lift's
  own history wins. In estimate mode, with no day-plan weight and a bench strength inside the
  studied range, a first Machine chest press uses Simpson 1997; it has no `LIFT_REL` entry and never feeds other estimates.
- **One start weight:** `sessionStartWeight()`; the day editor reads it too.
  A day-plan weight (`wAt`) applies until a session finished later (`fin`) logs
  that exercise; read through `plannedWeight()`, never delete the typed number.
- Body weight: read `curBW()`, never `CFG.bw`; end `ST.bw` writes with
  `syncBW()` (or `setWeighIn()`). Next session's weight: `carriedWeight()`.
  Built-in defaults: `defaultW(ex)`, never `ex.baseW` (baseW is kg). Pool days:
  `poolEx()`.
- **Unit conversion:** every stored weight field is in `convertUnitData()`
  (`cv`/`cvGear`, 0.1 rounding, `CFG.unitMemo` for exact round trips); never a
  bare multiply.
- Keep the evidence table in `docs/superpowers/plans/2026-09-25-lift-sync.md`
  current when a number changes; heuristics stay conservative.
- Reuse `e1rm`, `sessionVolume`, `fmtVol`, `exHistory`; don't recompute inline.
- **Dated charts plot time proportionally:** `{x: dkDay(dk), y}` data,
  `dayLabel()`, `timeAxis()`; never a `labels:` array (even spacing). Sort
  and dedupe by day (`ST.history` isn't in date order). No Chart.js time scale.

## UI constraints

- **The workout set row is a width budget** (eight controls, `nowrap`, must fit
  360px) with 40px touch targets: the − / + steppers, Log and the "…" button are
  at least 40×40 and `test:a11y` measures them at 360/375/390/430 in en and ja.
  Plate calculator and Delete live in the per-set `.sr-more` panel behind "…",
  never back in the row. Keep `.wi` elastic (`flex:1 1 40px`), no
  `margin-left:auto` on `.log`, keep the ≤400px/≤340px media queries. Run
  `test:a11y` and `visual-check` after touching it.
- **The set screen never scrolls** at normal text size: tips, notes and the weight suggestion share one `.wo-notice` line that opens
  `#exnotes-sheet`, and `fitWoSets()` folds finished and later sets (`woFitTests`).
- **The set screen has no picture.** The picture, 12-frame demo and steps live in `#exinfo-sheet` behind the "How to do
  it" button (`exPictureHtml()`, filled by `showExInstructions()`, emptied by `closeExInfo()`), and the demo file loads
  only when the sheet opens. The tip stays with the sets. Only `#exinfo-scroll` (the text) scrolls; the name and picture stay put. `showPRHistory()` shares the sheet.
- **Plate Stack** (`js/game.js`) is a panel inside `#s-rest` (`.playing`), not a screen or sheet. The rest timer and workout
  never depend on it: every hook is guarded and `psFailSafe()` falls back to the normal rest screen. Keep the 3 s freeze and the
  700 ms tap shield (a late tap could land on Log). Its save is `ps_game`, deliberately not `gp_*` (no mirror, no backup), and
  `gpSetItem()` drops it first when storage is full. Never call it Tetris.
- **Icons are a self-hosted subset** (`fonts/tabler-icons*.css/.woff2`). A new
  `ti-*` needs re-subsetting with `pyftsubset` (`--drop-tables+=GSUB,GPOS`),
  its CSS rule, a `CACHE_NAME` bump, and a check that it renders (class names
  can be missing upstream, e.g. `ti-dumbbell`).
- **Tutorial** (`TUT_TOTAL`, `tut*`, Settings → How to use, `#h-tour`; not
  auto-played): regenerate screenshots and spotlights only together with
  `npm run capture:tutorial`. New how-to-use features get a `STEPS` entry. The
  wrap's 390:844 ratio comes from width, never `max-height` (WebKit crops).
- **Screenshots** (README, tutorial): block the service worker, seed
  `gp_a2hs_dismissed='true'` (exactly) and a recent `gp_last_export`, and wait
  ≥300ms past screen transitions. Regenerate README screenshots when the UI
  changes visually.
- **Polish rules (unslop pass, v2.15.x).** No emoji in the interface: a colour
  dot (`.feel-dot`) for the rating buttons, `ti-*` line icons elsewhere (badges stay inline SVG). Small
  labels are sentence case with no tracking; body weights stay 400–600; only
  display titles and buttons keep Archivo 800 uppercase (the brand look).
  Negative letter-spacing only on Archivo display titles and buttons (the shared rule at `index.html:121`), never on body or small text. No exclamation marks in `t()`
  strings (en/ja/ko). Padding, margin and gap sit on the 4px scale (6, 10 and 2px
  gaps stay as nudges inside small controls); the set row's sizes are exempt
  because of its width budget. Stat cards and surfaces carry no hue gradients.
- **The tab bar is iOS-style:** `<nav id="bnav">`, 49px items plus a
  1px hairline and `env(safe-area-inset-bottom)` (50px + inset), translucent with blur (solid `--bg` fallback),
  24px icon over a 10px sentence-case label, `aria-current="page"` set in
  `stab()`. Inactive labels stay `--txt2` (`--txt3` at 10px is ~3.2:1, below
  AA). Screens add `--nav-h - 14px` under their content (`--nav-h` = the measured bar, js/ui-core.js) and `.app` adds `20px + inset`: never add the inset twice or leave a margin after the last element, or a page that fits scrolls (`noScrollTests` in `test:a11y`). Keep `translateZ(0)` and
  `overscroll-behavior-y:none` (the iOS floating-bar fix); the subset has no
  `-filled` icons for barbell or mountain, so the active tab changes colour only.

## Content

- **The user's own exercise wins over a built-in of the same name** (any letter case): `isBuiltInEx(name)` guards every lookup keyed by a
  built-in's name (ratios, 3D, tips, steps, translated name). Show names only through `exDisplayName()`; store and compare the English key.
- **Exercise images:** new ones are `images/exercises/<slug>.webp`
  (1774×887, `cwebp -q 80`) with `webp:true` on the `EX` entry; the service
  worker caches them on first view in `IMG_CACHE` (never renamed between
  releases, so an update does not re-download them), so they are not
  precached and need no `CACHE_NAME` bump. All built-in exercises are WebP;
  the original PNGs live in `archive/exercise-png/` (not published, not cached). A renamed exercise keeps its old file through
  `EX_OLD_NAME`, never a file rename. Never add an
  exercise to `EX` before its image exists; stage batches in an image-prompts
  `.txt` at the repo root (delete it when shipped). New exercises also get
  `EX_TIPS` (~6) and `EX_INSTRUCTIONS` (~5); assistance lifts get `noPR:true`.
  A broken built-in image shows a placeholder; only `custom:true` exercises
  fall back to a YouTube link (`exImgFallback`).
  A redrawn picture needs its slug in `EX_IMG_REV` (`js/exercises.js`; bump the
  number) or phones that cached the old file keep it: `exImgSrc()` adds `?v=`.
  The picture in the How to do it sheet loops one panel at a time from `EX_LOOP` (`c` = 1-2-3-2,
  `a` = 1-2-1-3, default 1-2-3; `EX_LOOP_OFF` = still strip); a new picture
  needs its panels at exact thirds and, if it returns to the start, a `c` entry.
  **12-frame animations** (replacing the step loop, lift by lift): add a slug to
  `EX_ANIM` only after the user approves it; the file is
  `images/exercises/anim/<slug>.webp` (12 frames of 296x444 in one row, about
  100 KB, hard cuts, 200 ms each, never precached). A failed lift keeps its
  current picture. Make it as one 12-pose sheet from a single image request
  (frame by frame, short strips and RIFE failed), assemble with
  `scripts/anim/pilot.py`, then check every frame by eye: order of the movement,
  hands and equipment, planted feet (`pin`), loop seam. Do not move a
  three-panel original without asking; its place is `archive/exercise-panels/`.
- **3D exercises (TalktoFit v2.2.4, MIT):** `EX_3D` (slug -> TalktoFit id, seconds, muscle shares) wins over the drawn
  picture and `EX_ANIM`. Files: `images/exercises/3d/<slug>.webp` + `<slug>-24.webp`, `models/` (gzip, male body only), all cached
  on first view. Never edit `EX_3D` or those folders by hand: change `scripts/anim/3d_matches.json`, then run
  `scripts/anim/build_3d.mjs <GainPath-3d folder>` (it moves replaced drawings to `archive/exercise-drawn/`). Check every new
  match by eye over the whole movement: names mislead ("Floor Press" is done with dumbbells). Suspension, band, ball, backpack,
  towel and doorframe exercises are excluded by the owner. "Turn and zoom" is `js/viewer3d.js` + `vendor/ttf-viewer-*.js`
  (`scripts/anim/viewer/`); it never touches workout state. Keep the TalktoFit credit and the three licences in Settings.
- **Generating images** costs money: `scripts/gen_exercise_image.py` (Gemini,
  ~$0.14/image, shared prepaid key) — ask before batch runs, pass approved
  images as references, write corrections as explicit geometry, log spend.
- **Lifting guides** (`guides/*.html`) quote the real math. When a formula or
  step changes, re-run the page's examples through the real functions. Cite
  only studies graded in the lift-sync doc. New guides go in
  `guides/index.html` and `sitemap.xml` (`visual-check` enforces). The share
  image must not claim more than `privacy.html`.
- **Copy must match the code.** Check README on every change and fix stale
  claims. `privacy.html` states only what the code does.

## iPhone app (`ios/`, never published on the site)

- WKWebView shell built with xtool; `ios/APPLE-REQUIREMENTS.md` is the checklist, "done" only with proof. Re-read Apple's live pages
  before any store submission.
- **Frozen, because data is tied to them:** bundle ID `io.github.shihatsu1.gainpath`, address `gainpath://app/index.html`,
  `WKWebsiteDataStore.default()`. Same Apple ID for every install. Never uninstall the app to fix a problem.
- **Own version number** in `ios/VERSION` (0.x until the first public release, which is 1.0.0; user rule 2026-12-30). It is separate from the web
  app's `APP_VERSION`; the build number stays the commit count and only goes up.
- Install only with `bash ios/install.sh install` (builds in `~/Projects/GainPath-ios-build`); it stops when the signed ID can't be
  confirmed against the installed one.
- **Apple Health** (`HealthStore.swift`, `HealthQueueCore.swift`, `gpHealth`): off by default. Writes the workout (type and times) and links heart-rate and energy samples Health
  already has; shows them live. Never writes, stores or estimates calories or heart rate. `healthSaveWorkout()` runs only after the history save succeeded (`submitFeel()`, `settlePendingDone()`, `healthResend()` at
  launch), never on cancel. `cid` is the key everywhere; `healthSave`/`healthSince` are never restored from a file. The website keeps the Shortcut.
- **Body measurements** (`js/climb.js`, `HealthBodyStore.swift`, `HealthBodyCore.swift`): two-way sync, off by default, newest value of a day
  wins (an old local entry without a time stamp keeps priority), no echo. A value from Health is never sent back. The setup weight (`isSetupWeight()`) is never sent to Health and loses to any real
  weight. Advance the Health cursor only after GainPath's own save succeeded. Profile shows each value with its date and source.
- **Watch long presses** never sit at the bottom edge (about the lowest 25 pt): watchOS starts its own gesture there.
- **Watch design:** never an ellipsis and never scrolling on the workout screens at 41 mm; numbers roll on `Drum`, no + or -; controls are one
  sideways swipe away; few words. Look at new screens at 41 and 45 mm with the longest en and ja names before installing.
- **Apple Watch** (`js/watch.js`, `ios/Shared`, `ios/Watch`, `WatchLink.swift`, `WatchInboxCore.swift`; contract:
  `docs/superpowers/specs/2026-12-29-watch-app-design.md`). The iPhone is the only owner of the workout and the only Health writer (the watch
  session is always discarded). Commands name `wid`/item `u`/set `u` and are applied once (`src`+`n`), with the tap's time; a command is confirmed only
  after `gp_wip` or history was saved. Anything that starts, ends, replaces or edits the running workout must keep the ids and drain the queue. iPhone → watch
  is one envelope ordered by `seq`/`gen`. `WatchFlow.swift` must predict what the web code does: after changing `dset`, rests, supersets, pyramids
  or ratings run `UPDATE_FIXTURES=1 npm run test:watch`, then `scripts/test_ios_watch.sh`. Build with `bash ios/install.sh watch-build`
  (`swiftc -typecheck` misses Swift 6 data-race errors).
- Native-only behaviour goes behind `isNative()`, with wording through `NATIVE_KEYS`. The web app must not change by accident.
- Reset clears localStorage only after the native backups are confirmed erased. Recovery offers the newest backup, plus a larger one if
  there is one; the user picks.
- Checks: `npm run test:watch`, `scripts/test_ios_watch.sh`, `npm run test:ios-bridge`, `scripts/test_ios_store.sh`, `scripts/test_ios_health_queue.sh`, `scripts/test_ios_install.sh`, `bash ios/install.sh store-check`.

## Workflow

- Every code change gets a `CHANGELOG.md` entry; commit messages say what and
  why.
- **Push only after the user approves that specific push.** A version-bump
  push also gets its annotated tag and `gh release create` with the CHANGELOG
  notes, in the same approved step.
- **Every version bump follows `RELEASING.md`**; `npm run precheck` (lint →
  test:units → test:data → test:a11y → test:i18n → test:sw → test:worker → test:watch → visual-check) must pass first.
- **What's new:** one README `## ✨ What's new in vX.Y.Z` section at a time,
  folded into `## Features` at the next bump. Feature releases bump
  `WHATS_NEW_VERSION` and rewrite `WHATS_NEW_ITEMS` + strings in en/ja/ko;
  bug-fix-only releases bump `APP_VERSION` alone and list fixes only in the
  CHANGELOG.
- **Coding discipline:** state assumptions and ask when unclear; minimum code
  for the request; surgical changes in the surrounding dense style (remove what
  your change orphaned, leave other dead code); reproduce a bug as a test
  before fixing it. Use the `systematic-debugging` skill for hard bugs.
  Don't convert these conventions into `.claude/skills/`, and don't adopt the
  branch/PR superpowers skills: GainPath commits straight to `main`.
- Keep this file current when a convention changes; nothing task-specific.

## Secrets and public actions

- Secrets live in the macOS Keychain (Facebook token: service
  `gainpath.facebook-system-user-token`, account `gainpath`). Pass them on
  stdin, never argv; never print, echo or commit one (check length only).
- `scripts/fb_post.py` writes only with `--yes`: show the dry run, get a yes
  for that post, then run it. It uses `curl` because this Python has no CA
  bundle; never disable TLS verification. `secrets/save.sh` (gitignored) saves
  a copied token from the clipboard; run it right after Copy, and never make
  the user copy a command while a token is on the clipboard. On a fresh clone,
  recreate it: validate `pbpaste` against `[A-Za-z0-9_-]{100,400}`, pipe
  `add-generic-password -U -a gainpath -s gainpath.facebook-system-user-token
  -w <t>` into `security -i`, verify the read-back, then `pbcopy < /dev/null`.

## Tools

| Command | Use |
|---|---|
| `npm run precheck` | release gate, stops at first failure |
| `npm run lint` | ESLint over all `js/` files as one script, errors mapped to `js/<file>:<line>`; bug rules only, no formatting |
| `npm run test:units` | the real math/PR functions in the browser; add a case when one changes |
| `npm run test:a11y` | keyboard-driven checks: every sheet (name, focus, Tab trap, inert background, Escape, focus return), unique set-row control names in en/ja/ko, nameless controls (Chromium + WebKit) |
| `npm run test:i18n` | crawls the rendered ja and ko UI (onboarding, tabs, every Settings page, day editor, workout, rest, sheets) and fails on any visible text, `aria-label`, placeholder or title that is English; brands, units and exercise data are allowlisted |
| `npm run test:sw` | per-language exercise text (only the current language requested, offline boot in en/ja/ko, language switch); service-worker update from an older worker, foreign caches kept, error responses never cached, offline boot, workout survives an update (Chromium + WebKit) |
| `npm run test:worker` | analytics worker (in-memory KV, synthetic data; never contacts Cloudflare) |
| `npm run test:data` | backup/restore, save failures, IDB mirror, iPhone warning, photos (Chromium + WebKit) |
| `npm run visual-check` | UI smoke, set-row budget, tutorial ratio (WebKit), js/?v=/precache, offline boot, guides |
| `npm run simulate` | seeded fuzzer for Settings/day-edit persistence; extend `settingsCycle`/`dayEditCycle` with new controls |
| `npm run chaos` | Gremlins.js on six screens, both engines; new top-level screens/sheets go in `SCREENS`, with setup inside `runScreen()`'s try/catch |
| `npm run capture:tutorial` | tutorial screenshots + spotlight coordinates, always together |
| `npm run ios-verify` / `ios-chaos` | real iOS Simulator via Appium; occasional only (8 GB RAM gets it killed). Check Add to Home Screen by hand, don't script it. The dev Mac has Xcode since 2026-12-28 but no simulators installed, so these can't run there yet; use `ios_webkit_debug_proxy` (brew) on the Home Screen app over USB instead, injecting unpushed CSS into the live page in memory |
| `scripts/process_brand_image.py` | square logo → `images/branding/` sizes (opaque `apple-touch-icon`); needs Pillow |

The Appium deps' `npm audit` advisories are left as they are: the only fixes
are major downgrades, and it's dev-only tooling that never sees untrusted input.

Failing `simulate`/`chaos` runs print a seed: `SEED=<n> npm run …` replays it.
Set `PW_CHROMIUM_PATH` / `PW_WEBKIT_PATH` to use preinstalled browsers instead of the pinned Playwright
builds (CI images, containers). Test scripts import Playwright from `scripts/lib/browsers.mjs`, which answers
requests to the analytics worker and EmailJS locally; never import `playwright`
directly in a new script.
