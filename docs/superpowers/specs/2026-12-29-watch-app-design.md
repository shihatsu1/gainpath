# GainPath on Apple Watch: design and protocol

Approved by the owner on 2026-12-28 and 2026-12-29. Evidence: `~/Projects/GainPath-watch-probe/FINDINGS.md`.

**Goal:** do a whole workout from the wrist with the iPhone locked: log sets, timed holds, first-time weights, machine empty weights, rest, rate effort, go to the next exercise, finish. With the GainPath iPhone app open, also start a training day from the watch.
**Not goals:** editing a workout on the watch, plate calculator, notes, history. These say "Continue on iPhone".

**Approach.** Probe: `WCSession.sendMessage` reaches native iPhone code in under 0.5 s even when locked, but the web code can be paused for minutes, and
workout mirroring is minutes late. So: the watch holds the CURRENT workout only and moves on by itself; native iPhone code stores each command on
disk and answers at once; `js/watch.js` applies commands when the web view runs. The iPhone's data is the only record. Rejected: waiting for the web
code (up to 2 min late), mirroring for commands (late), rewriting the workout engine natively (two engines to keep equal).

## Identity
- `wid`: random string made in `startDay()`, kept in `ST.wid` and `gp_wip`. NOT `cid`/`ST.t0`: `toggleWoPause()` changes `t0`.
- Every `ST.sd` item carries a short unique `u`. Sets built new (`newWorkoutItem()`, `saveFSW()`, `saveMW()`) get stable ids `<item.u>-<t><k>` (k-th set of type `t`, from 1) so commands still find them after a rebuild. Added sets and drop sets keep random ids; older in-progress workouts with random ids keep working. None are copied to history (`buildRec()` picks fields).
- Every command has a unique `id`, `at` (ms, tap time), `src` (random, one per watch install) and `n` (1,2,3... per `src`, saved on the watch, never reused).

## State (iPhone -> watch)
```
{v:2, wid, rev, startedAt, paused:bool, pausedAt:number|null, pausedMs:number, unit, exi, block:null|"phone", restRef, restStart, restEnd, restTotal, pending:bool, health:bool, done:{src,n},
 ask:[{k,name}],
 rest:{work:90,warm:60}, str:{...labels in the user's language},
 items:[{u,name,note,phoneOnly:bool,hold:bool,target:number|null,best:number|null,bw:bool,pyr:bool,ramp:{"<first shown weight>":[shown weights of the later work sets]},setup:bool,first:null|{def,opts:[w...],sets:{"<w>":[[t,w,r],...]}},base:0,feel:null|"easy"|"good"|"hard"|"max",asked:bool,noRate:bool,g:groupStart,ge:groupEnd,opts:[display weights],
         sets:[{u,t:"w"|"x"|"d",w,r,done,label,wl}]}]}
```
`asked` is `true` once that exercise's reps-left question was answered or skipped (cleared when a set of that item is un-logged or added). `noRate` is `true` for exercises that never ask for a reps-left rating (e.g. mobility). There is no stored rating queue or continuation: both the iPhone and `WatchFlow.swift` derive `pendingRatings(i)` from `ratingGroup(i)` — items in that group with `!noRate`, at least one done work set, `feel == null`, and `!asked`, only when no item in the group has an undone work set left. A `rate` with `feel:null` sets `asked:true` and never clears an existing `feel` (live or late).
`w` is the stored weight (machine base included), shown weight = `w-base`. `wl` is the ready-made weight text for bodyweight sets. `opts` are the only weights
the watch may step through (including non-bodyweight holds); empty = weight can't be changed there. `hold` is true for timed holds (`ex.holdSecs`); `target` is the countdown target in seconds (`holdTarget(item)`: `item.holdTarget` if changed this workout, else longest done work set of the most recent non-deload session rounded to the nearest 10 s, else 30 s, clamped 10..3600); `best` is `ST.prs[ex.name].r` when > 0 for holds, else `null`. `phoneOnly` stays in the protocol and is `false` for holds.
`first` is filled when `setup` is true (`def` = `showFSW()` default or 0, `opts` up to 60 stepped values around `def`, `sets[w]` = `buildSets()` tuples `[t,w,r]`). For pyramid setup items, `item.ramp` also includes every `first.opts` weight computed by `watchRamp()` (matching what the iPhone does when the first work set is edited later). When the JSON state exceeds 45 000 bytes, `first.opts` (and `first.sets` and `item.ramp`) are reduced evenly around `def` until it fits.
`ask` lists machines in `ST.mwCurrent` first, then `ST.mwQueue` (including an interrupted answer whose key is already in `ST.mw` until the prompt is cleared).
`block:"phone"` while the iPhone shows dayedit or swap (`mw`, `fsw` and running holds no longer block).
State carries `holdSet`, `holdStart` (ms), and `holdTarget` (s) so both devices show the same running hold countdown.
`setup`: a first weight must be set (the exact predicate renderEx() uses for showFSW); answered on the watch with `first`.
`done`: the last command fully dealt with, whatever its result; saved in `gp_wip` with the workout in ONE write. `pending`: the workout waits for its overall rating. `rev` only grows.

## Commands (watch -> iPhone), applied strictly in order
| kind | fields | effect |
|---|---|---|
| log | item, set, w, r, tgt? | mark that set done with these values, start its rest from `at` (for holds, `r` is whole seconds on that set only; `r` < 1 -> `gone`; optional integer `tgt` updates `item.holdTarget`, clamped 10..3600). If a warm-up id `<item.u>-w<k>` is missing on an item whose first weight was set (`wSet`), insert that warm-up in order before the work sets as done (live and late paths) |
| rate | item, feel | effort rating of that exercise (`feel:null` skips the rating) |
| skip | ref | end the rest started by set `ref`; ignored if another rest is running or `at < restStart` |
| add | ref, secs:15 | lengthen that rest; ignored if `at < restStart` |
| first | item, w | set first-time weight for an item that still needs setup (`dup` if already set), rebuild sets with stable ids |
| base | k, w | set empty weight of machine `k` (skip = `w:0`; `dup` if already known and not pending; if still in `mwCurrent`/`mwQueue`, keep stored value, rebuild sets, clear prompt, `ok`), rebuild sets of untouched matching items with stable ids (`later` if `saveData()` fails) |
| finish | feel | finish, with overall rating, at time `at` |
| pause | — | pause the workout timer, running hold, and running rest at tap time `at` (no-op if already paused); native hold/rest notifications are cancelled |
| resume | — | resume at tap time `at`, shifting `startedAt`/`ST.t0`, `holdStart`, `restStart`, and `restEnd` by the paused duration (no-op if already running); logging a set, skip, +15 s, or starting a hold while paused resumes first at that tap's time |
| holdStart | item, set, target, w? | start a timed hold on both devices at `at` with `target` (s) and optional weight `w`; state carries `holdSet`, `holdStart`, `holdTarget`; if already finished when delivered, completes via `completeRunningHold()` |
| holdStop | set, secs | stop a running hold early on both devices at `at`, filling in `secs` so the user can tap Log |
| cancel | — | cancel the running workout via `doCancelWorkout()` (never touches history; works while overall rating is pending; late after save/cancel is `stale`; queued commands behind it for that `wid` become `stale`) |

All carry `id, src, n, wid, at, kind, unit, gen` (`finish` also `kcal`, the measured active energy, or null; kept decodable only, never written as a Health sample). `w` is converted when `unit` differs from CFG.unit. `n <= done.n` for the same `src` -> `dup`.

## Ordering envelope (iPhone -> watch)
Every payload iPhone -> watch is ONE envelope, used identically for `updateApplicationContext` and `sendMessage`:
```
{seq, gen, state: Data?, ended: {wid, how}?}
```
- `seq`: issued by native iPhone code as `max(last + 1, current epoch ms)`, saved on disk in `watch-meta.json` (survives `eraseAll()`).
- `gen`: clock-based reset generation saved together with `seq` in `watch-meta.json` (first creation = now in ms; Reset = `max(gen + 1, now)`; survives `eraseAll()`). On write failure, values stay in memory and keep retrying to save; Reset reports failure.
- `ended`: the last finished/cancelled workout, kept in every later envelope until Reset. On `how:"cancelled"`, the watch removes `cancel` and every other command for that `wid` from both `outbox` and `overlay`.
- `state`: the running workout `WatchState` JSON `Data`, or `nil` when none is running.
The iPhone keeps the latest envelope and publishes it on activation complete (including after `sessionDidDeactivate` -> `activate`) and when reachability becomes true.

The watch saves `lastSeq` and `gen` alongside `src`, `lastN`, `state`, `outbox` and `overlay` in ONE atomic file (`watch-store.json`, migrating once from the legacy four files if present). Envelopes with `seq <= lastSeq` or `gen < current.gen` are dropped. A newer `gen` wipes state, outbox, overlay and the HealthKit session (keeping `src`/`lastN`). `ended.wid` equal to the current `wid` ends it. A different `state.wid` discards the old HealthKit session and its metrics first. Overlay commands for a `wid` are removed only when that `wid` ends or a `State` for the SAME `wid` reports `done.n >= n`. Commands and nudges carry `gen`; the phone answers `{ok:true, dropped:true}` for an older `gen` and stores nothing. If a watch disk write fails, the screen does not advance, no success haptic plays, a failure haptic plays, and `"Not saved. Try again."` is shown so the user can retry.
Results `ok`, `dup`, `gone`, `stale` are final; `later` stops the batch and keeps it and all after it. `stale` is decided before any blocker, so an old command can never wait forever.
**Late logs after a finish:** `gp_watch_last` keeps the last 3 finished workouts (`[{wid,cid,ended,how,map:{setU:[exIndex,setIndex,name]},itemMap:{itemU:[exIndex,name,wSet?]}}, ...]`; old single-object format still readable). If saving the list fails, `watchSaveLast()` retries with only the newest entry; if that fails too, it keeps the entry in memory for the current run and `watchFindLast()` reads it. Parked finishes in `gp_done` carry their `watchMap`/`watchItemMap` until saved to history; a `log` or `rate` for a parked `wid` returns `later` until then. A `log` or `rate` for that `wid` is applied to the saved history record
(only if the name still matches and the set is not done; missing `<item.u>-w<k>` on a `wSet` item is inserted in order before the work sets and shifts `last.map`), then recomputePRs/recomputeBadges/saveData. A cancelled workout -> `stale`.
**Crash safety:** replay suppresses inner saves; each command is followed by one gp_wip write holding both its effect and `done`. A finish is final only after history or `gp_done` was written. `gp_done` keeps multiple parked workouts (single record as an object, multiple as an array). Unreadable `gp_wip` is saved to `gp_corrupt_gp_wip` and blocks draining (unknown `wid`s return `later`) until a new workout starts or Reset.
**Rests in replay:** before each command, move the rest forward to its `at` (a rest already over at `at` ends quietly, keeping `ssReturn` and the last-set rating step); after the batch, move it to now.
**Blockers:** when an editor closes, a hold stops, or weight setup ends, drain again. Drain also at the start of finishWo().

## Watch flow (`WatchFlow`, pure, same on both sides)
view = state + the watch's own commands with `n > done.n` (kept in their own file until then, separate from delivery). One reducer for both.
- After a log: set done; w/r also copied to later undone sets of the same `t` in that item as `updSet()`/`updRep()` do. For a hold, `r` is whole seconds on that set only (never spread) and `r` < 1 is ignored. In a `pyr` item
  a changed FIRST work set sets the later undone work sets from `ramp`, any other weight change stays on that set, and reps never spread.
- After `first`: rebuild the item's sets from `first.sets` with stable ids `<item.u>-<t><k>`, set `setup=false`, `first=nil`, `opts` = `first.opts` plus every weight occurring in the built sets (adjusted for `base`, sorted), and keep the iPhone-supplied `ramp` unchanged.
- After `base`: remove that machine from `ask`; once the last entry is answered, show "Waiting for iPhone" until a state arrives with `done.n` >= that command.
- **Group of more than one item (superset), warm-up set (`t == "w"`):** at item `P`: (1) first item `k > P` in the group with an undone warm-up -> go there, no rest; (2) else first item in the group (from the start, `P` included) with an undone warm-up -> `warm` rest, then that item; (3) else `warm` rest, then the group's item that still has undone non-warm-up sets and has the fewest done non-warm-up sets (lowest index on a tie); (4) nothing left at all -> same as finished group.
- **Group of more than one item (superset), non-warm-up set (`t != "w"`, including drop sets):** next item in the group with an undone non-warm-up set -> go there, no rest. Else first item in the group with an undone non-warm-up set -> rest, then that item. Else start the normal `work` rest with rating buttons for each unrated item in the group in order (skipping/tapping advances to the next while rest keeps running); after rest ends or is skipped, rate any still-unrated items on the rating screen, then move to the item after the group (or overall rating if the group ends the workout).
- Unit conversion: `WatchFlow.applyLog` converts `cmd.w` from `cmd.unit` to `state.unit` using `watchConvertWeight()` rules (factor `2.20462`, round to `0.1`) before comparing or spreading.
- Otherwise: rest (`warm` after a warm-up set, else `work`). After the item's LAST set in the list: rating buttons during the rest, then the next item.
- After the last item is done and rated: overall rating -> `finish`.
- A set skipped on the iPhone stays skippable: the watch shows the first undone set after the last done one, else the first undone.

## Native iPhone
`WatchInboxCore` (actor, pure Foundation, atomic file `Application Support/GainPath/watch-inbox.json`, protection completeUntilFirstUserAuthentication): append (dedupe by
id), appendBatch (in order, stops at first `.full`/`.writeFailed`), list, remove(ids) (remembers the last 200 removed IDs in `watch-meta.json` and answers `.duplicate` for them; cleared by `eraseAll()`), eraseAll, max 500. Older `watch-inbox.json`/`watch-meta.json` without `removedIds` still load. Unreadable file is set aside, never overwritten.
`WatchLink`: WCSession delegate set at app launch; holds a `UIApplication` background task from receipt until after replyHandler is sent; replies `{ok:true}` right after
the command is on disk, BEFORE waking `window.gpWatchWake()` if a web view exists. No web view is created for a background launch.
Second channel (watch -> iPhone): whenever the watch outbox changes and after each failed/timed-out send, the watch calls `updateApplicationContext` with `{"cmds":[each pending command as JSON Data, in order n, max 100, oldest first], "gen":gen, "t":now}` (empty `cmds` once drained). The iPhone handles `didReceiveApplicationContext` and reads `receivedApplicationContext` on activation, appends them in order via `appendBatch` (stopping at the first failure), then wakes once.
Watch outbox sender (`WatchOutboxSender`): 8 s timeout per `sendMessage` resolving false so `isSending` never stays stuck; a reply arriving later still marks that command delivered; failed/timed-out sends schedule the existing backoff (2, 5, 15, 60 s) and retry while pending and the app is active or a workout session is running. Accepted iPhone envelopes whose `state.done.src == src` also act as receipts, removing outbox commands with `n <= done.n` in the same atomic write.
Diagnostics: each side keeps a 300-line ring log (`link-log.txt` beside `watch-store.json` / `watch-inbox.json`) recording event, timestamp, command `n`/kind, error domain/code, reachability and envelope `seq` (never weights, names, heart rate or health data); erased on Reset.
Bridge handler `gpWatch`: `state{state}`, `ended{wid,how:"saved"|"cancelled"}` (posted again at launch when no workout is running), `pull` -> `{cmds}`, `done{ids}`, `start`, `status` -> `{supported,paired,installed}`.
State goes out with `updateApplicationContext` plus `sendMessage` when reachable. Reset erases the inbox and tells the watch to forget.

## Apple Health: one entry per workout
- **One writer: the iPhone**, through the existing `gpHealth` save, its queue and its `cid` check. No holds, no second path.
- The watch runs an `HKWorkoutSession` only for live heart rate and calories and to stay awake. On `ended` (or 12 h) it always calls `discardWorkout()`, never `finishWorkout()`.
- The watch no longer sends or stores `kcal` in `finish` (kept decodable for older commands only). Live kcal on the watch screen may stay. Never create or write an energy sample.

## Setting
Settings -> Apple Health gets "Use Apple Watch" (`CFG.watchOn`, off by default, iPhone app only, never restored from a backup file).

## Delivery speed
Probe facts: a `WCSession` message reached native code in <=0.5 s every time with the iPhone locked; the web code was sometimes paused, and the NEXT `WCSession` message released it at once.
- **Watch nudge:** while the overlay is not empty (iPhone's `done.n` is behind), send `{kind:"nudge", gen}` through `sendMessage` WITH a reply handler at 2, 5, 10 and 20 s after the last command, then every 30 s, only while the session runs and the iPhone is reachable. The iPhone answers `{ok:true}` (or `{ok:true, dropped:true}` for an older `gen`) at once, republishes the latest envelope, and wakes the page. The iPhone also implements no-reply `didReceiveMessage`. A nudge has no `n`, is never stored, and never counts as a command. Stop as soon as `State` catches up.
- **iPhone wake:** on every command AND nudge, start a UIKit background task owned by a guard object that ends it exactly once (including expiration and deinit), then call the web wake through `callAsyncJavaScript`. The injected JS returns `true` only when `window.gpWatchWake` exists and its promise resolved; anything else keeps the retry schedule (every 2 s, at most 4 times in one background task). JS already allows only one run at a time. End the task when JS returns `true` or attempts run out.
- **Immediate State push:** send `State` with `sendMessage` right after a batch when reachable, not only `updateApplicationContext`.
- **WKWebView:** `configuration.preferences.inactiveSchedulingPolicy = .none` (iOS 17). No silent audio, location or other keep-awake tricks.
- **JS wake:** when `gpWatchWake` runs, apply and post `State` with no timers in between (timers may be frozen while hidden).
- With GainPath open on the iPhone, the set must show as done straight away, on the set screen and the rest screen.

## Measured numbers
Never estimates: every number shown or saved from Apple Health comes from measured samples.
- **Live metrics bridge:** `gpHealth` `metrics{start,end}` -> `{kcal|null,hrAvg|null,hrMax|null}` using `HKStatisticsQuery` over `start..end` (`activeEnergyBurned` cumulativeSum and `heartRate` discreteAverage/discreteMax). Returns `null` when there are no samples or no permission (HealthKit does not tell which). Only queried when `CFG.healthSave` or `CFG.watchOn` is on.
- **Permissions:** read permission for `heartRate` and `activeEnergyBurned` is requested together with the existing share permission (`workoutType`, `activeEnergyBurned`, `heartRate`) when either switch is turned on. Users who already allowed saving are asked once more only when they next use a switch or a one-time "Allow heart rate and calories" row on the Apple Health page; never a surprise prompt during a workout. Refusal changes nothing else.
- **Saving a workout to Health:** read existing `heartRate` and `activeEnergyBurned` samples for `start..end` (`HKSampleQuery`, strict start and end date) and attach them with `HKWorkoutBuilder.addSamples` before `endCollection`. Existing samples are linked, not copied. Attach only types that are authorised for sharing. If attaching fails, discard that builder and save the workout again without samples so a workout is never lost. **Never create or write an energy sample** (`Entry.kcal` remains decodable for old queue files only). If samples are missing at save time (watch samples can sync late), wait up to 60 s in the queue while the app is awake until **both** types that may be shared have samples; query errors count as "none" and the workout is still saved.
- **Display (live, never stored):** never stored in `gp_h`, `gp_cfg`, backups, CSV, share card or analytics. Show a small line on `#s-sum` and on a past session's page (for example "Avg 112 bpm, max 148 bpm, 210 kcal"), hiding what is `null`. On `#s-sum`, re-query after 5, 20 and 60 s while it is open. Localized in en/ja/ko through `t()`.
- **Copy:** every "write-only", "never reads", "no calories" statement in `privacy.html`, in-app privacy text, `js/i18n.js`, `ios/README.md`, `ios/APPLE-REQUIREMENTS.md`, `Info.plist` and all three `InfoPlist.strings` reflects what is read, why, and that it stays on the iPhone and is not stored by GainPath.

## Starting a workout day from the watch
Starting a workout requires the iPhone app to be open (`UIApplication.applicationState == .active`, page ready, `watchOn()`).
- **Live messages only:** `days` and `startDay` use `WCSession.sendMessage` with a reply handler and never enter the watch outbox, overlay, iPhone inbox, or application context. `WatchLink` calls the handler registered by `WebViewController` (`callAsyncJavaScript`, 5 s limit, exactly one reply), passing `dayId`, `reqId`, and `at` as arguments (never interpolated into script text). If the iPhone app is not `.active`, `WatchLink` replies `{ok:false, why:"closed"}` without waking the page.
- **Freshness and idempotency:** `startDay` requests older than 10 s when handled are refused (`why:"stale"`). `gpWatchStartDay(id, reqId, atMs)` remembers the last 20 `reqId`s and returns the first answer on repeats so a second tap or duplicate live request never starts a second workout.
- **JS entry points:** `gpWatchDays()` returns `{ok:true, days:[{id,name,n,sug}], str}` (suggested day first, then program order, custom programs included, rest/empty days omitted) or `{ok:false, why:"off"|"busy"|"running"}`. `#s-sum` is not a refusal for either call; if the summary came from a watch finish (`submitFeel` `opts.fromWatch`) and `#share-preview-wrap` is not visible, the first succeeding `gpWatchDays()` sends the iPhone Home and clears summary metrics timers. `gpWatchStartDay()` repeats all checks (`ST.day`, `ST.pendingRec`, parked `gp_done`, `WIP_BAD`, `watchBlockedByBoot()`, `SAVE_FAILS.wip`, stale `rev_gp`, open `MODAL_STACK`, editors/unsaved `setprofile` inputs, invalid/empty day id), starts the day via `startDay(id)` without calling `startWatchApp`, pushes the initial state, and refuses with `why:"not_saved"` if `gp_wip` could not be written. When refused because a workout is running, the iPhone pushes that workout's state so the watch displays it.
- **Timed holds:** State carries optional `holdSet`, `holdId`, `holdStart`, `holdTarget`, `holdPaused`, and `holdHeldMs`. Every hold attempt gets a `holdId` from the device that starts it (carried in state, `gp_wip`, `WatchHoldTimer`, `holdStart`/`holdPause`/`holdResume`/`holdReset`/`holdStop`, and hold-originated `log` commands; `gp_wip` keeps the last 20 `endedHoldIds` so late commands cannot revive a reset/ended attempt; controls or hold-logs with a different `holdId` are ignored and confirmed; manual logs and older commands without `holdId` keep existing behaviour). Commands `holdStart`, `holdPause`, `holdResume`, and `holdReset` (plus legacy `holdStop`) share one countdown and pause state across iPhone and watch (applied once with tap time; out-of-date ignored). During replay, batches apply at tap times before checking any surviving running hold against `Date.now()` (`watchAdvanceHold` only completes against a command's own `at`). Stopping early pauses the hold (countdown frozen, workout clock keeps running) and shows Continue, Log {time} (omitted at 0 s held), and Reset. `WatchFlow.reconcileHold()` keeps a running or paused hold against a state with no `holdSet` only while its `holdStart`/`holdResume`/`holdPause` is still in `overlay`; otherwise the iPhone's state wins (idle target choices stay). `WatchFlow.effectiveHold()` overlays predicted `viewState` (state + overlay) onto the local timer so unconfirmed workout pause/resume shifts apply to display, countdown, and auto-log. Watch timer updates and their commands are saved in one atomic `WatchOutbox.updateHoldAndEnqueueCommand()` write. `WatchFlow.screen()` shows an undone `holdSet` before `nextUndoneSet`. Workout Resume shifts a running hold forward and leaves a self-paused hold paused.
- **Watch state machine (`WatchStartMachine` in `ios/Shared/WatchFlow.swift`):** `loading`, `list`, `closed`, `starting`, `refused` with injected `send`, `clock`, and `sleep`, 6 s timeout, and 3 s polling while `.closed`, `.refused`, `.loading`, or after `.started` answered (never while `startDay` itself is in flight; at least 2 s between automatic `days` requests), without flashing `.loading`, active, and visible (stopped when inactive or when a workout state arrives). An arriving workout `WatchState` always wins. Unknown replies from older iPhone builds resolve to `.closed` ("Open GainPath on your iPhone"). After a workout ends, the saved screen stays until Done is tapped or 10 s pass, then returns to the day list.
