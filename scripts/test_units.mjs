#!/usr/bin/env node
// Unit-tests GainPath's pure calculation functions (e1rm, sessionVolume,
// fmtVol, recomputePRs, prBeats, suggestWeight, roundToGymWeight, dkDay,
// dayLabel, timeAxis, cmpVer) against the
// real inline script, by seeding
// localStorage and loading index.html in a real headless browser — same
// boot pattern as visual_check.mjs. This exercises the actual production
// code (window-scope functions), not a reimplementation of it.
//
// Guards the invariants CLAUDE.md calls out as fragile: recomputePRs()
// must rebuild ST.prs from history (ignoring warm-up sets, dropping noPR
// exercises, only counting zero weight for holdSecs exercises), and prBeats()
// must apply the exact same rules during live-session PR detection.
//
// Also covers day-edit persistence (weight/rep/set overrides must survive
// closing the screen without starting, and Settings changes must save on
// every field, not just the sub-screen's back-arrow tap) — both were lost
// silently before v2.7.0.
//
// Also covers every formula in index.html's GAINPATH MATH section (starting
// estimates, RIR progression, body-weight scaling, rep re-targeting,
// ease-back after a break, gear snapping, kg↔lbs round trips) across edge
// cases, and fails if that section ever gains DOM/storage/UI calls.
// known('Bn', ...) records a bug that has been found but not yet fixed: it is
// printed as KNOWN every run without failing it, and as FIXED? once it passes.
//
// Usage: npm run test:units

import { chromium } from './lib/browsers.mjs';
import { createServer } from 'http';
import { readFile, access, constants } from 'fs/promises';
import { gunzipSync } from 'zlib';
import { appSources } from './app_sources.mjs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8744;

const MIME = { '.html': 'text/html', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function startServer() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        const reqPath = decodeURIComponent(req.url.split('?')[0]);
        const filePath = path.join(ROOT, reqPath === '/' ? '/index.html' : reqPath);
        const data = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    server.listen(PORT, () => resolve(server));
  });
}

// A history with cases that exercise each rule recomputePRs/prBeats must apply:
// - a warm-up set (t:'w') that must be ignored
// - a not-done set that must be ignored
// - a later session with a higher weight that must overtake the earlier PR
// - a noPR exercise (Machine-assisted pull-up) whose sets must never produce a PR
// - a holdSecs exercise (Plank) where w:0 must still count as a valid PR
const HISTORY = [
  {
    day: 'push', dayName: 'Push', date: '2026-07-01', dur: '50m', sets: 4, mk: '2026-07', dk: '2026-07-01',
    exercises: [
      { name: 'Bench press', exFeel: 'right', sets: [
        { done: true, t: 'w', w: 60, r: 5 },
        { done: true, t: 'x', w: 100, r: 8 },
        { done: true, t: 'x', w: 100, r: 10 },
        { done: false, t: 'x', w: 999, r: 99 }
      ] },
      { name: 'Machine assisted pull-up', exFeel: 'right', sets: [
        { done: true, t: 'x', w: 200, r: 5 }
      ] },
      { name: 'Forearm plank', exFeel: 'right', sets: [
        { done: true, t: 'x', w: 0, r: 45 }
      ] }
    ]
  },
  {
    day: 'push', dayName: 'Push', date: '2026-07-08', dur: '50m', sets: 1, mk: '2026-07', dk: '2026-07-08',
    exercises: [
      { name: 'Bench press', exFeel: 'right', sets: [
        { done: true, t: 'x', w: 105, r: 6 }
      ] }
    ]
  }
];

// Deliberately wrong cached PRs — proves recomputePRs() rebuilds from
// ST.history rather than trusting whatever gp_p already holds.
const STALE_PRS = {
  'Bench press': { w: 999, r: 1, date: 'Jan 1, 2020' },
  'Machine assisted pull-up': { w: 500, r: 1, date: 'Jan 1, 2020' }
};

async function main() {
  const server = await startServer();
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto(`http://localhost:${PORT}/index.html`);
  await page.evaluate(({ history, prs }) => {
    localStorage.setItem('gp_cfg', JSON.stringify({
      name: 'Unit Test', sex: 'male', setup: true, unit: 'kg', exp: 'intermediate',
      goal: 'definition', split: 'pplul', freq: 5, warmup: true, wuReps: 12,
      prefReps: 10, prefRest: 90, prefSets: 3, startingWeights: 'ai', keyLifts: {}
    }));
    localStorage.setItem('gp_h', JSON.stringify(history));
    localStorage.setItem('gp_p', JSON.stringify(prs));
    localStorage.setItem('gp_mw', JSON.stringify({}));
  }, { history: HISTORY, prs: STALE_PRS });
  await page.reload();
  await page.waitForSelector('#s-home.active');
  // ja/ko exercise text loads on demand; the content checks below need all three languages.
  await page.evaluate(() => Promise.all([loadExText('ja'), loadExText('ko')]));

  const results = await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => {
      const pass = JSON.stringify(actual) === JSON.stringify(expected);
      out.push({ name, pass, actual, expected });
    };

    // e1rm — Epley estimated 1RM
    check('e1rm(100,10) computes Epley formula', e1rm(100, 10), 133.5);
    check('e1rm(0,10) is 0 for zero weight', e1rm(0, 10), 0);
    check('e1rm(100,0) is 0 for zero reps', e1rm(100, 0), 0);

    // sessionVolume — ignores warm-ups and zero-weight (bodyweight/hold) sets
    check('sessionVolume ignores warm-up and zero-weight sets', sessionVolume({
      exercises: [{ sets: [
        { done: true, t: 'x', w: 100, r: 8 },
        { done: true, t: 'w', w: 60, r: 5 },
        { done: true, t: 'x', w: 0, r: 45 }
      ] }]
    }), 800);

    // fmtVol — formats under/over 1000 differently
    check('fmtVol under 1000 rounds plainly', fmtVol(800, 'kg'), '800kg');
    check('fmtVol at/over 1000 uses k-suffix', fmtVol(1250, 'kg'), '1.3k kg');

    // recomputePRs — the invariant CLAUDE.md flags as fragile
    recomputePRs();
    check('recomputePRs ignores warm-up/not-done sets and keeps the higher session',
      ST.prs['Bench press'], { w: 105, r: 6, date: '2026-07-08' });
    check('recomputePRs drops noPR exercises even if a stale cache had one',
      ST.prs['Machine assisted pull-up'], undefined);
    check('recomputePRs counts zero weight for holdSecs exercises',
      ST.prs['Forearm plank'], { w: 0, r: 45, date: '2026-07-01' });

    // prBeats — the one rule behind rebuilt PRs, badge events and live announcements
    const set = (w, r) => ({ done: true, t: 'x', w, r });
    check('prBeats rejects noPR exercises regardless of weight',
      prBeats('Machine assisted pull-up', set(999, 1)), false);
    check('prBeats rejects zero weight for a lift that is not a hold',
      prBeats('Barbell bench press', set(0, 60)), false);
    check('prBeats accepts zero weight for holdSecs exercises',
      prBeats(Object.values(EXPOOL).find((e) => e.holdSecs).name, set(0, 60)), true);
    check('prBeats beats an existing PR on higher weight',
      prBeats('Bench press', set(110, 4), ST.prs['Bench press']), true);

    // ── suggestWeight — RIR autoregulation. These read ST.history via
    // exHistory(), so swap in a controlled history per case. Leave the gym
    // inventory empty so roundToGymWeight is a no-op and deltas are exact.
    // 'Barbell bent over row' (mg:back) gives a full increment of 5kg and a small step of
    // 2.5kg, so 'easy' and 'good' are distinguishable.
    CFG.unit = 'kg'; CFG.gymDumbbells = []; CFG.gymPlates = {};
    const rowEx = { name: 'Barbell bent over row', mg: 'back' };
    const mkSess = (name, exFeel, w) => ({ date: 'd', exercises: [{ name, exFeel, sets: [{ done: true, t: 'x', w, r: 8 }] }] });

    const orderedSessions = [
      { ...mkSess(rowEx.name, 'easy', 40), date: '2026-11-10', dk: '2026-11-10', cid: 100 },
      { ...mkSess(rowEx.name, 'good', 50), date: '2026-11-10', dk: '2026-11-10', cid: 200 },
      { ...mkSess(rowEx.name, 'hard', 30), date: '2026-10-01', dk: '2026-10-01', cid: 300 }
    ];
    ST.history = orderedSessions.slice();
    const chronologicalResult = [suggestWeight(rowEx, 50), carriedWeight(rowEx), lastNoteForExercise(rowEx.name)];
    ST.history = orderedSessions.slice().reverse();
    check('history chronology is independent of insertion order, including same-day sessions',
      [suggestWeight(rowEx, 50), carriedWeight(rowEx), lastNoteForExercise(rowEx.name)], chronologicalResult);
    check('history keeps the original index of the latest session', exHistory(rowEx.name).at(-1).idx, 1);

    ST.history = [mkSess('Barbell bent over row', 'easy', 50)];
    check('suggestWeight: 5+ reps left → +full increment (5kg)',
      suggestWeight(rowEx, 50), { feel: 'easy', delta: 5, newW: 55 });
    ST.history = [mkSess('Barbell bent over row', 'good', 50)];
    check('suggestWeight: 3–4 reps left → +small step (2.5kg)',
      suggestWeight(rowEx, 50), { feel: 'good', delta: 2.5, newW: 52.5 });
    ST.history = [mkSess('Barbell bent over row', 'hard', 50)];
    check('suggestWeight: 1–2 reps left → hold (no suggestion)',
      suggestWeight(rowEx, 50), null);
    ST.history = [mkSess('Barbell bent over row', 'max', 50)];
    check('suggestWeight: single failure → hold',
      suggestWeight(rowEx, 50), null);
    ST.history = [mkSess('Barbell bent over row', 'max', 50), mkSess('Barbell bent over row', 'max', 50)];
    check('suggestWeight: two failures in a row → deload',
      suggestWeight(rowEx, 50), { feel: 'max', delta: -5, newW: 45 });

    // ── roundToGymWeight — equipment-aware snapping (round to owned gear).
    // Dumbbells: user owns whole numbers 1–10 only, so nothing 2.5 is ever
    // proposed.
    const dbEx = { name: 'Dumbbell curl', mg: 'biceps' };
    CFG.gymDumbbells = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    check('roundToGymWeight up: dumbbell 6.5 → next owned (7), never 2.5-steps',
      roundToGymWeight(dbEx, 6.5, 'up'), 7);
    check('roundToGymWeight down: dumbbell 6.5 → 6',
      roundToGymWeight(dbEx, 6.5, 'down'), 6);
    check('roundToGymWeight up: exact owned weight stays',
      roundToGymWeight(dbEx, 7, 'up'), 7);
    check('roundToGymWeight up: above the rack → the heaviest owned',
      roundToGymWeight(dbEx, 15, 'up'), 10);
    check('roundToGymWeight nearest (default dir): closest owned',
      roundToGymWeight(dbEx, 6.4), 6);

    // Kettlebells are their own rack, separate from dumbbells: a kettlebell
    // lift never snaps to an owned dumbbell and a dumbbell lift never to a
    // kettlebell. With none ticked, the standard cast sizes are the rack.
    const kbEx = { name: 'Kettlebell goblet squat', mg: 'quads' };
    CFG.gymKettlebells = [8, 16, 24];
    check('kettlebell exercises are their own equipment group (rank 6, label Kettlebell)',
      [equipRank(kbEx), EQUIP_LABELS[equipRank(kbEx)], equipRank(dbEx), equipRank({ name: 'Dumbbell goblet squat' }), equipRank({ name: 'My swing', equip: 'kettlebell' })],
      [6, 'Kettlebell', 1, 1, 6]);
    check('roundToGymWeight: kettlebell snaps to owned kettlebells, not the dumbbells 1–10',
      [roundToGymWeight(kbEx, 9, 'up'), roundToGymWeight(kbEx, 15, 'down'), roundToGymWeight(kbEx, 30, 'up')], [16, 8, 24]);
    check('roundToGymWeight: a dumbbell lift ignores owned kettlebells',
      roundToGymWeight(dbEx, 7.5, 'up'), 8);
    CFG.gymKettlebells = [];
    check('roundToGymWeight: no kettlebells ticked → the standard sizes (25 → 28 up, 24 down)',
      [roundToGymWeight(kbEx, 25, 'up'), roundToGymWeight(kbEx, 25, 'down'), roundToGymWeight(kbEx, 16, 'up')], [28, 24, 16]);
    check('equipSort lists kettlebell straight after dumbbell, before machine and cable',
      [{ name: 'Machine row', machine: true }, { name: 'Cable row' }, kbEx, dbEx, { name: 'Barbell row' }].sort(equipSort).map(e => equipRank(e)), [0, 1, 6, 2, 3]);
    CFG.unit = 'kg'; CFG.gymKettlebells = [8, 16, 24]; delete CFG.unitMemo;
    convertUnitData('kg', 'lbs'); const kbLb = CFG.gymKettlebells.slice(); convertUnitData('lbs', 'kg');
    check('convertUnitData: owned kettlebells convert to lb sizes and back exactly',
      [kbLb, CFG.gymKettlebells], [[18, 35, 53], [8, 16, 24]]);
    check('kettlebells in kg: every even kilo 4–50 can be ticked (26 and 30 included), and a ticked 26 is used',
      [KETTLEBELLS.kg.length, KETTLEBELLS.kg[0], KETTLEBELLS.kg[23], (CFG.gymKettlebells = [16, 26, 30], roundToGymWeight(kbEx, 25, 'up')), roundToGymWeight(kbEx, 29, 'down')], [24, 4, 50, 26, 26]);
    CFG.unit = 'lbs'; CFG.gymKettlebells = [];
    check('kettlebells in lb: every whole pound 5–110 can be ticked; none ticked → the standard lb sizes',
      [KETTLEBELLS.lbs.length, KETTLEBELLS.lbs[0], KETTLEBELLS.lbs[105], roundToGymWeight(kbEx, 51, 'up'), roundToGymWeight(kbEx, 51, 'down')], [106, 5, 110, 53, 50]);
    CFG.gymKettlebells = [18, 26, 35];
    check('kettlebells in lb: ticked whole-pound sizes are what a lift snaps to',
      [roundToGymWeight(kbEx, 20, 'up'), roundToGymWeight(kbEx, 30, 'down')], [26, 26]);
    CFG.unit = 'kg';
    CFG.gymKettlebells = []; delete CFG.unitMemo;

    // Plates: user owns a 20/10/5 set (per pair); loadable per-side totals are
    // multiples of 5 on a 20kg bar. Snap up/down to the true next-loadable.
    CFG.gymDumbbells = []; CFG.gymPlates = { 20: 1, 10: 1, 5: 1 };
    check('roundToGymWeight up: barbell 68 → next loadable total (70)',
      roundToGymWeight(rowEx, 68, 'up'), 70);
    check('roundToGymWeight down: barbell 68 → prev loadable total (60)',
      roundToGymWeight(rowEx, 68, 'down'), 60);
    check('roundToGymWeight up: already-loadable total is unchanged',
      roundToGymWeight(rowEx, 60, 'up'), 60);
    CFG.gymPlates = {};
    check('roundToGymWeight: no inventory configured → pass-through',
      roundToGymWeight(rowEx, 63, 'up'), 63);

    // ── dkDay / dayLabel / timeAxis — the chart time axis. The whole point is
    // that x is proportional to elapsed days, so a gap is drawn as a gap.
    check('dkDay: consecutive days are 1 apart',
      dkDay('2026-01-06') - dkDay('2026-01-05'), 1);
    check('dkDay: spacing is the real day count, not one slot per entry',
      dkDay('2026-04-01') - dkDay('2026-01-01'), 90);
    check('dkDay: spans a year boundary correctly',
      dkDay('2026-01-01') - dkDay('2025-12-31'), 1);
    check('dayLabel: round-trips a day number back to its date',
      dayLabel(dkDay('2026-03-04')), 'Mar 4');
    check('dayLabel: full form includes the year',
      dayLabel(dkDay('2026-03-04'), true), 'Mar 4, 2026');

    // timeAxis pins the axis to the data's real span; tick count stays ~6 no
    // matter how wide that span is, and steps stay whole days.
    const axisFor = (dks) => {
      const days = dks.map(dkDay);
      const ax = timeAxis(days, '#000');
      const step = ax.ticks.stepSize;
      return { min: ax.min, max: ax.max, step, ticks: Math.floor((ax.max - ax.min) / step) + 1, whole: step === Math.round(step) };
    };
    check('timeAxis: 3-day span → axis spans the data, whole-day steps, ≤6 ticks',
      axisFor(['2026-01-01', '2026-01-02', '2026-01-04']),
      { min: dkDay('2026-01-01'), max: dkDay('2026-01-04'), step: 1, ticks: 4, whole: true });
    check('timeAxis: 2-year span → still ≤6 whole-day ticks',
      (() => { const a = axisFor(['2024-01-01', '2025-06-01', '2026-01-01']); return { ok: a.ticks <= 6 && a.whole, min: a.min, max: a.max }; })(),
      { ok: true, min: dkDay('2024-01-01'), max: dkDay('2026-01-01') });
    check('timeAxis: single point → padded ±1 day instead of a zero-width axis',
      axisFor(['2026-01-01']),
      { min: dkDay('2026-01-01') - 1, max: dkDay('2026-01-01') + 1, step: 1, ticks: 3, whole: true });

    // ── cmpVer — gates the What's New sheet. A bug-fix release leaves
    // WHATS_NEW_VERSION alone, so upgraders must compare as "already seen".
    check('cmpVer: same version → 0 (sheet stays hidden)', cmpVer('2.0.1', '2.0.1'), 0);
    check('cmpVer: newer than the news version → 1 (already seen it)', cmpVer('2.0.2', '2.0.1'), 1);
    check('cmpVer: older than the news version → -1 (show the sheet)', cmpVer('2.0.0', '2.0.1'), -1);
    check('cmpVer: legacy "0" default is older than anything', cmpVer('0', '2.0.1'), -1);
    check('cmpVer: compares numerically, not lexically', cmpVer('2.0.10', '2.0.9'), 1);
    check('cmpVer: missing segments count as 0', cmpVer('2.1', '2.1.0'), 0);

    // ── recomputeBadges — badges are a DERIVED cache, same contract as ST.prs.
    // Seed a controlled history, recompute, assert on the earned id set.
    const bSess = (dk, exs) => ({ day: 'push', dayName: 'Push', date: dk, dur: '50m', sets: 1, mk: dk.slice(0, 7), dk, exercises: exs });
    const bEx = (name, w, r) => ({ name, exFeel: 'good', sets: [{ done: true, t: 'x', w, r }] });
    const ids = () => Object.keys(ST.badges).sort();
    CFG.unit = 'kg'; CFG.freq = 5; CFG.restDays = []; CFG.restWeeks = []; ST.bw = [];

    ST.history = [bSess('2026-03-02', [bEx('Barbell bench press', 60, 5)])];
    recomputeBadges();
    check('badges: one session earns First Rep and First Flag only',
      ids(), ['first_flag', 'first_rep']);
    check('badges: earned date is the session that met the condition',
      ST.badges.first_rep, { dk: '2026-03-02' });

    // Ten Deep must stamp the 10th session's date, not the newest session's —
    // this is the whole point of replaying history chronologically.
    ST.history = Array.from({ length: 12 }, (_, i) =>
      bSess(`2026-03-${String(2 + i).padStart(2, '0')}`, [bEx('Barbell bench press', 60, 5)]));
    recomputeBadges();
    check('badges: Ten Deep is stamped with the 10th session, not the latest',
      ST.badges.ten_deep, { dk: '2026-03-11' });

    // Perfect Week: CFG.freq sessions inside one Monday-week.
    CFG.freq = 3;
    ST.history = [bSess('2026-03-02', [bEx('Barbell bent over row', 50, 5)]), bSess('2026-03-04', [bEx('Barbell bent over row', 50, 5)])];
    recomputeBadges();
    check('badges: Perfect Week stays locked below the weekly target',
      ST.badges.perfect_week, undefined);
    ST.history.push(bSess('2026-03-06', [bEx('Barbell bent over row', 50, 5)]));
    recomputeBadges();
    check('badges: Perfect Week unlocks when CFG.freq is met in one week',
      ST.badges.perfect_week, { dk: '2026-03-06' });

    // Deleting the qualifying session must revoke it — the derived-cache invariant.
    ST.history.pop();
    recomputeBadges();
    check('badges: removing the qualifying session revokes the badge',
      ST.badges.perfect_week, undefined);

    // Back on Track: a 14-day gap counts, 13 does not.
    CFG.freq = 5;
    ST.history = [bSess('2026-03-02', [bEx('Barbell bent over row', 50, 5)]), bSess('2026-03-15', [bEx('Barbell bent over row', 50, 5)])];
    recomputeBadges();
    check('badges: a 13-day gap is not Back on Track', ST.badges.back_on_track, undefined);
    ST.history = [bSess('2026-03-02', [bEx('Barbell bent over row', 50, 5)]), bSess('2026-03-16', [bEx('Barbell bent over row', 50, 5)])];
    recomputeBadges();
    check('badges: a 14-day gap earns Back on Track', ST.badges.back_on_track, { dk: '2026-03-16' });

    // Ten Tonne threshold follows CFG.unit — 10,000 kg but 22,000 lb.
    const bigSet = (w, r) => ({ name: 'Barbell bent over row', exFeel: 'good', sets: [{ done: true, t: 'x', w, r }] });
    ST.history = [bSess('2026-03-02', [bigSet(100, 150)])]; // 15,000 units
    CFG.unit = 'kg'; recomputeBadges();
    check('badges: 15,000 units clears the 10,000 kg threshold', !!ST.badges.ten_tonne, true);
    CFG.unit = 'lbs'; recomputeBadges();
    check('badges: the same 15,000 does not clear the 22,000 lb threshold', ST.badges.ten_tonne, undefined);
    CFG.unit = 'kg';

    // Bodyweight badges need a weigh-in, then compare against it.
    ST.bw = [];
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 90, 3)])];
    recomputeBadges();
    check('badges: Bodyweight Club stays locked with no weigh-in logged',
      ST.badges.bodyweight_club, undefined);
    ST.bw = [{ dk: '2026-03-01', date: 'Mar 1, 2026', w: 80, waist: null, arms: null }];
    recomputeBadges();
    check('badges: 90kg squat at 80kg body weight earns Bodyweight Club',
      !!ST.badges.bodyweight_club, true);
    check('badges: 90kg squat is not yet Double Bodyweight',
      ST.badges.double_bodyweight, undefined);

    // Warm-ups and noPR exercises must not feed PR-event badges.
    ST.bw = [];
    ST.history = [bSess('2026-03-02', [
      { name: 'Machine assisted pull-up', exFeel: 'good', sets: [{ done: true, t: 'x', w: 200, r: 5 }] },
      { name: 'Barbell bent over row', exFeel: 'good', sets: [{ done: true, t: 'w', w: 40, r: 10 }] }
    ])];
    recomputeBadges();
    check('badges: warm-ups and noPR lifts never produce a First Flag',
      ST.badges.first_flag, undefined);

    // ── 40-badge roster & phase-2 badge checks
    const grpCounts = {};
    BADGES.forEach(b => { grpCounts[b.grp] = (grpCounts[b.grp] || 0) + 1; });
    check('badges: 40 total, 8 per group, unique ids, all have glyphs',
      [BADGES.length, BDG_GRP_ORDER.every(g => grpCounts[g] === 8), new Set(BADGES.map(b => b.id)).size, BADGES.every(b => !!BDG_GLYPH[b.id]), NEW_BADGES_40.length, new Set(NEW_BADGES_40).size, NEW_BADGES_40.every(id => BADGES.some(b => b.id === id))],
      [40, true, 40, true, 24, 24, true]);

    const addDays = (dk, n) => { const d = new Date(dk + 'T00:00:00'); d.setDate(d.getDate() + n); return dkey(d); };
    const bExSets = (name, sets) => ({ name, exFeel: 'good', sets });
    const bSessDay = (dk, day, exs) => ({ day, dayName: day, date: dk, dur: '50m', sets: 1, mk: dk.slice(0, 7), dk, exercises: exs });
    const exByName = Object.keys(EXPOOL);

    // showing_up: quarter_century (25), session_250 (250), session_500 (500)
    CFG.unit = 'kg'; CFG.freq = 5; CFG.restDays = []; CFG.restWeeks = []; ST.bw = [];
    const sess500 = Array.from({ length: 500 }, (_, i) => bSess(addDays('2025-01-06', i), [bEx('Barbell bench press', 60, 5)]));
    ST.history = sess500.slice(0, 24); recomputeBadges();
    check('badges: quarter_century locked at 24 sessions', ST.badges.quarter_century, undefined);
    ST.history = sess500.slice(0, 25); recomputeBadges();
    check('badges: quarter_century earned at 25th session', ST.badges.quarter_century, { dk: sess500[24].dk });
    ST.history = sess500.slice(0, 249); recomputeBadges();
    check('badges: session_250 locked at 249 sessions', ST.badges.session_250, undefined);
    ST.history = sess500.slice(0, 250); recomputeBadges();
    check('badges: session_250 earned at 250th session', ST.badges.session_250, { dk: sess500[249].dk });
    ST.history = sess500.slice(0, 499); recomputeBadges();
    check('badges: session_500 locked at 499 sessions', ST.badges.session_500, undefined);
    ST.history = sess500; recomputeBadges();
    check('badges: session_500 earned at 500th session', ST.badges.session_500, { dk: sess500[499].dk });
    ST.history = sess500.slice(0, 499); recomputeBadges();
    check('badges: deleting 500th session revokes session_500', ST.badges.session_500, undefined);

    // staying: streaks (8, 26, 52 weeks) with freq=1
    CFG.freq = 1;
    const wk52 = Array.from({ length: 52 }, (_, i) => bSess(addDays('2025-01-06', i * 7), [bEx('Barbell bench press', 60, 5)]));
    ST.history = wk52.slice(0, 7); recomputeBadges();
    check('badges: eight_weeks locked at 7 weeks', ST.badges.eight_weeks, undefined);
    ST.history = wk52.slice(0, 8); recomputeBadges();
    check('badges: eight_weeks earned at 8th week', ST.badges.eight_weeks, { dk: wk52[7].dk });
    ST.history = wk52.slice(0, 25); recomputeBadges();
    check('badges: half_year_streak locked at 25 weeks', ST.badges.half_year_streak, undefined);
    ST.history = wk52.slice(0, 26); recomputeBadges();
    check('badges: half_year_streak earned at 26th week', ST.badges.half_year_streak, { dk: wk52[25].dk });
    ST.history = wk52.slice(0, 51); recomputeBadges();
    check('badges: full_year_streak locked at 51 weeks', ST.badges.full_year_streak, undefined);
    ST.history = wk52; recomputeBadges();
    check('badges: full_year_streak earned at 52nd week', ST.badges.full_year_streak, { dk: wk52[51].dk });

    // staying: tenure goes by the calendar, not a day count
    CFG.freq = 5;
    const tenure = (from, to) => { ST.history = [from, to].map(d => bSess(d, [bEx('Barbell bench press', 60, 5)])); recomputeBadges(); return [ST.badges.six_months_in, ST.badges.one_year_in]; };
    check('badges: six_months_in locked a day short of six months', tenure('2025-07-01', '2025-12-31'), [undefined, undefined]);
    check('badges: six_months_in earned on the day', tenure('2025-07-01', '2026-01-01'), [{ dk: '2026-01-01' }, undefined]);
    check('badges: one_year_in locked a day short, across a leap day', tenure('2023-03-01', '2024-02-29')[1], undefined);
    check('badges: one_year_in earned on the anniversary', tenure('2023-03-01', '2024-03-01')[1], { dk: '2024-03-01' });
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 120.3, 1)])]; ST.bw = [{ dk: '2026-03-01', date: '2026-03-01', w: 80.2 }]; recomputeBadges();
    check('badges: one_half_bodyweight counts an exact 1.5x with decimals', ST.badges.one_half_bodyweight, { dk: '2026-03-02' });
    ST.bw = [];

    // stronger: flags_100 (99 vs 100 PRs)
    const pr100 = Array.from({ length: 100 }, (_, i) => bSess(addDays('2026-01-01', i), [bEx('Barbell bench press', 40 + i, 5)]));
    ST.history = pr100.slice(0, 99); recomputeBadges();
    check('badges: flags_100 locked at 99 PRs', ST.badges.flags_100, undefined);
    ST.history = pr100; recomputeBadges();
    check('badges: flags_100 earned at 100th PR', ST.badges.flags_100, { dk: pr100[99].dk });

    // stronger: one_half_bodyweight & big_three (need weigh-in)
    ST.bw = [];
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 120, 1), bEx('Barbell bench press', 80, 1), bEx('Barbell deadlift', 80, 1)])];
    recomputeBadges();
    check('badges: one_half_bodyweight and big_three locked with no weigh-in',
      [ST.badges.one_half_bodyweight, ST.badges.big_three], [undefined, undefined]);
    ST.bw = [{ dk: '2026-03-01', date: 'Mar 1, 2026', w: 80, waist: null, arms: null }];
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 119.5, 1), bEx('Barbell bench press', 80, 1), bEx('Barbell deadlift', 79.5, 1)])];
    recomputeBadges();
    check('badges: one_half_bodyweight locked below 1.5x bw and big_three locked with 2 of 3',
      [ST.badges.one_half_bodyweight, ST.badges.big_three], [undefined, undefined]);
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 120, 1), bEx('Barbell bench press', 80, 1), bEx('Barbell deadlift', 80, 1)])];
    recomputeBadges();
    check('badges: one_half_bodyweight earned at 1.5x bw and big_three earned with all 3 at bw',
      [ST.badges.one_half_bodyweight, ST.badges.big_three], [{ dk: '2026-03-02' }, { dk: '2026-03-02' }]);
    ST.bw = [];

    // stronger: three_in_one (ignores first-ever lifts, counts one exercise once)
    ST.history = [
      bSess('2026-03-01', [bEx('Barbell squat', 60, 5), bEx('Barbell bench press', 50, 5), bEx('Barbell deadlift', 80, 5)]),
      bSess('2026-03-03', [
        bExSets('Barbell squat', [{ done: true, t: 'x', w: 65, r: 5 }, { done: true, t: 'x', w: 70, r: 5 }]),
        bEx('Barbell bench press', 55, 5),
        bEx('Barbell overhead press', 40, 5) // first-ever lift, must not count
      ])
    ];
    recomputeBadges();
    check('badges: three_in_one ignores first-ever lift and counts repeated exercise once', ST.badges.three_in_one, undefined);
    ST.history.push(bSess('2026-03-05', [
      bEx('Barbell squat', 75, 5),
      bEx('Barbell bench press', 60, 5),
      bEx('Barbell deadlift', 85, 5)
    ]));
    recomputeBadges();
    check('badges: three_in_one earned when 3 earlier PRs are beaten in one session', ST.badges.three_in_one, { dk: '2026-03-05' });

    // work: five_tonne (5,000), hundred_thousand (100,000), quarter_million (250,000) in kg and lbs
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 100, 49), bEx('Barbell bench press', 99, 1)])]; // 4999
    recomputeBadges();
    check('badges: five_tonne locked at 4999 kg', ST.badges.five_tonne, undefined);
    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 100, 50)])]; // 5000
    recomputeBadges();
    check('badges: five_tonne earned at 5000 kg', ST.badges.five_tonne, { dk: '2026-03-02' });
    CFG.unit = 'lbs'; recomputeBadges();
    check('badges: five_tonne locked at 5000 lbs (needs 11000)', ST.badges.five_tonne, undefined);
    CFG.unit = 'kg';

    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 100, 500)]), bSess('2026-03-04', [bEx('Barbell squat', 100, 499), bEx('Barbell bench press', 99, 1)])]; // 99999
    recomputeBadges();
    check('badges: hundred_thousand locked at 99999 kg', ST.badges.hundred_thousand, undefined);
    ST.history[1] = bSess('2026-03-04', [bEx('Barbell squat', 100, 500)]); // 100000
    recomputeBadges();
    check('badges: hundred_thousand earned at 100000 kg', ST.badges.hundred_thousand, { dk: '2026-03-04' });
    CFG.unit = 'lbs'; recomputeBadges();
    check('badges: hundred_thousand locked at 100000 lbs', ST.badges.hundred_thousand, undefined);
    CFG.unit = 'kg';

    ST.history = [bSess('2026-03-02', [bEx('Barbell squat', 250, 500)]), bSess('2026-03-04', [bEx('Barbell squat', 250, 499), bEx('Barbell bench press', 249, 1)])]; // 249999
    recomputeBadges();
    check('badges: quarter_million locked at 249999 kg', ST.badges.quarter_million, undefined);
    ST.history[1] = bSess('2026-03-04', [bEx('Barbell squat', 250, 500)]); // 250000
    recomputeBadges();
    check('badges: quarter_million earned at 250000 kg', ST.badges.quarter_million, { dk: '2026-03-04' });
    CFG.unit = 'lbs'; recomputeBadges();
    check('badges: quarter_million locked at 250000 lbs', ST.badges.quarter_million, undefined);
    CFG.unit = 'kg';

    // work: sets_1000, sets_5000 (warm-ups & undone excluded)
    const mkSets = (n, w, r, t = 'x', done = true) => Array.from({ length: n }, () => ({ done, t, w, r }));
    const setHist = n => {
      const out = [];
      let left = n, d = 0;
      while (left > 0) { const take = Math.min(25, left); out.push(bSess(addDays('2026-01-01', d++), [bExSets('Barbell bench press', mkSets(take, 20, 1))])); left -= take; }
      return out;
    };
    ST.history = [
      bSess('2025-12-30', [bExSets('Barbell bench press', mkSets(5, 20, 1, 'w', true).concat(mkSets(5, 20, 1, 'x', false)))]),
      ...setHist(999)
    ];
    recomputeBadges();
    check('badges: sets_1000 locked at 999 work sets (warm-ups & undone ignored)', ST.badges.sets_1000, undefined);
    const s1000 = setHist(1000);
    ST.history = s1000; recomputeBadges();
    check('badges: sets_1000 earned at 1000th work set', ST.badges.sets_1000, { dk: s1000[s1000.length - 1].dk });
    const s4999 = setHist(4999);
    ST.history = s4999; recomputeBadges();
    check('badges: sets_5000 locked at 4999 work sets', ST.badges.sets_5000, undefined);
    const s5000 = setHist(5000);
    ST.history = s5000; recomputeBadges();
    check('badges: sets_5000 earned at 5000th work set', ST.badges.sets_5000, { dk: s5000[s5000.length - 1].dk });

    // work: reps_10000 (timed holds excluded, warm-ups & undone excluded)
    const holdName = exByName.find(n => EXPOOL[n].holdSecs);
    ST.history = [
      bSess('2026-03-01', [
        bExSets('Barbell bench press', [{ done: true, t: 'w', w: 20, r: 500 }, { done: false, t: 'x', w: 20, r: 500 }, { done: true, t: 'x', w: 20, r: 9999 }]),
        ...(holdName ? [bExSets(holdName, [{ done: true, t: 'x', w: 0, r: 1000 }])] : [])
      ])
    ];
    recomputeBadges();
    check('badges: reps_10000 locked at 9999 reps (holds, warm-ups & undone excluded)', ST.badges.reps_10000, undefined);
    ST.history.push(bSess('2026-03-02', [bEx('Barbell bench press', 20, 1)]));
    recomputeBadges();
    check('badges: reps_10000 earned at 10000 reps', ST.badges.reps_10000, { dk: '2026-03-02' });

    // ground: explorer_10, explorer_50, explorer_100
    const mkExSess = (dk, list) => bSess(dk, list.map(n => bEx(n, 20, 5)));
    ST.history = [mkExSess('2026-03-01', exByName.slice(0, 9))]; recomputeBadges();
    check('badges: explorer_10 locked at 9 exercises', ST.badges.explorer_10, undefined);
    ST.history.push(mkExSess('2026-03-02', [exByName[9]])); recomputeBadges();
    check('badges: explorer_10 earned at 10th exercise', ST.badges.explorer_10, { dk: '2026-03-02' });
    ST.history = [mkExSess('2026-03-01', exByName.slice(0, 49))]; recomputeBadges();
    check('badges: explorer_50 locked at 49 exercises', ST.badges.explorer_50, undefined);
    ST.history.push(mkExSess('2026-03-02', [exByName[49]])); recomputeBadges();
    check('badges: explorer_50 earned at 50th exercise', ST.badges.explorer_50, { dk: '2026-03-02' });
    ST.history = [mkExSess('2026-03-01', exByName.slice(0, 99))]; recomputeBadges();
    check('badges: explorer_100 locked at 99 exercises', ST.badges.explorer_100, undefined);
    ST.history.push(mkExSess('2026-03-02', [exByName[99]])); recomputeBadges();
    check('badges: explorer_100 earned at 100th exercise', ST.badges.explorer_100, { dk: '2026-03-02' });

    // ground: every_muscle (all groups in MG_LIST)
    const onePerMg = MG_LIST.filter(mg => mg !== 'mobility').map(mg => exByName.find(n => EXPOOL[n].mg === mg));
    ST.history = [mkExSess('2026-03-01', onePerMg.filter(n => EXPOOL[n].mg !== 'hamstrings').concat('Barbell deadlift'))]; recomputeBadges();
    check('badges: a barbell deadlift still counts for hamstrings after its move to Back', !!ST.badges.every_muscle, true);
    ST.history = [mkExSess('2026-03-01', onePerMg.slice(0, -1))]; recomputeBadges();
    check('badges: every_muscle locked missing one group', ST.badges.every_muscle, undefined);
    ST.history.push(mkExSess('2026-03-05', [onePerMg[onePerMg.length - 1]])); recomputeBadges();
    check('badges: every_muscle earned when all MG_LIST groups trained', ST.badges.every_muscle, { dk: '2026-03-05' });

    // ground: toolbox (5 real equipment types; missing meta & 'other' ignored)
    const byRank = r => exByName.find(n => equipRank(EXPOOL[n]) === r);
    const keepDel = CFG.deletedCustom;
    CFG.deletedCustom = [{ name: 'ZZ Other Tool', mg: 'core', equip: 'other', custom: true, baseW: 0 }];
    const fourReal = [0, 1, 2, 3].map(byRank);
    ST.history = [mkExSess('2026-03-01', fourReal.concat(['ZZ Other Tool', 'No Such Lift Anywhere']))];
    recomputeBadges();
    check('badges: toolbox locked at 4 real equipment types (other/missing ignored)', ST.badges.toolbox, undefined);
    ST.history.push(mkExSess('2026-03-04', [byRank(5)]));
    recomputeBadges();
    check('badges: toolbox earned at 5th real equipment type', ST.badges.toolbox, { dk: '2026-03-04' });
    CFG.deletedCustom = keepDel;

    // ground: own_program (uses isCustomDay)
    ST.history = [bSessDay('2026-03-01', 'push', [bEx('Barbell bench press', 60, 5)])]; recomputeBadges();
    check('badges: own_program locked for built-in day', ST.badges.own_program, undefined);
    ST.history.push(bSessDay('2026-03-03', 'cd_1', [bEx('Barbell bench press', 60, 5)])); recomputeBadges();
    check('badges: own_program earned for custom day', ST.badges.own_program, { dk: '2026-03-03' });

    // out-of-order history yields the exact same badge result as sorted history
    const sortedHist = [
      bSessDay('2026-01-01', 'push', [bEx('Barbell squat', 60, 5), bEx('Barbell bench press', 50, 5)]),
      bSessDay('2026-03-01', 'cd_1', [bEx('Barbell deadlift', 80, 5)]),
      bSessDay('2026-07-10', 'pull', [bEx('Barbell bent over row', 60, 5)])
    ];
    ST.history = sortedHist.slice(); recomputeBadges();
    const sortedBadges = JSON.stringify(ST.badges);
    ST.history = [sortedHist[2], sortedHist[0], sortedHist[1]]; recomputeBadges();
    check('badges: out-of-order history gives the same result', JSON.stringify(ST.badges), sortedBadges);

    // CFG.badgeRoster one-time line in renderBadges()
    const keepIntro = [CFG.badgesIntroSeen, CFG.badgeRoster, ST.bdgIntroMsg, ST.bdgGrp];
    ST.history = [bSessDay('2026-03-01', 'cd_1', [bEx('Barbell bench press', 60, 5)])]; recomputeBadges();
    CFG.badgesIntroSeen = true; CFG.badgeRoster = 0; ST.bdgIntroMsg = null;
    renderBadges();
    check('badges: existing user with 1 new badge sees badges_new_1 and updates badgeRoster',
      [gid('bdg-intro').style.display, gid('bdg-intro').textContent, CFG.badgeRoster],
      ['block', t('badges_new_1'), 40]);
    openBadgeGrp('work');
    check('badges: one-time line stays visible while switching groups', gid('bdg-intro').style.display, 'block');
    stab('wk');
    check('badges: one-time line clears after leaving the tab', ST.bdgIntroMsg, null);
    ST.history = [bSessDay('2026-03-01', 'cd_1', [bEx('Barbell bench press', 60, 500)])]; recomputeBadges();
    CFG.badgesIntroSeen = true; CFG.badgeRoster = 0; ST.bdgIntroMsg = null;
    renderBadges();
    check('badges: existing user with >1 new badges sees badges_new count',
      [gid('bdg-intro').textContent, CFG.badgeRoster],
      [t('badges_new').replace('{n}', NEW_BADGES_40.filter(id => !!ST.badges[id]).length), 40]);
    CFG.badgesIntroSeen = false; CFG.badgeRoster = 0; ST.bdgIntroMsg = null;
    renderBadges();
    check('badges: first-ever intro sets both badgesIntroSeen and badgeRoster',
      [CFG.badgesIntroSeen, CFG.badgeRoster, gid('bdg-intro').textContent.includes(String(badgeCount()))],
      [true, 40, true]);
    [CFG.badgesIntroSeen, CFG.badgeRoster, ST.bdgIntroMsg, ST.bdgGrp] = keepIntro;
    CFG.unit = 'kg'; CFG.freq = 5; CFG.restDays = []; CFG.restWeeks = []; ST.bw = [];

    // streakEndingAt is the shared definition — asking it about the current
    // week must agree with streak() itself.
    ST.history = [bSess('2026-03-02', [bEx('Barbell bent over row', 50, 5)])];
    check('streakEndingAt agrees with streak() for the current week',
      streakEndingAt(weekDayMap(ST.history), dkey(startOfWeek(new Date())), true), streak());

    // Showing the home screen must always render it. Boot only calls
    // refreshHome() when restoreInProgress() returns false, so a user who
    // relaunched into a restored day-edit and then tapped a bottom-nav tab
    // landed on a home screen nothing had ever filled in — an empty Train tab
    // that survived relaunches, since gp_wip kept sending boot down the
    // restore path. ss() owns the invariant now, so every route to home
    // (bnav, closeDayEdit, cancelProgram, boot) is covered by construction.
    const homeBlank = () => { gid('dbtn-list').innerHTML = ''; gid('h-gr').textContent = ''; };
    const homeRendered = () => gid('dbtn-list').children.length > 0 && gid('h-gr').textContent !== '';
    homeBlank();
    ss('home');
    check('ss("home") renders the home screen it shows', homeRendered(), true);
    homeBlank();
    bnav('wk');
    check('bnav("wk") renders the Train tab it opens', homeRendered(), true);

    // addWorkSet / delSet — mid-workout set count changes must never rewrite
    // logged work (the PR cache is derived from it) and must always leave at
    // least one work set for the lift to be loggable at all.
    startDay('push');
    ST.exi = ST.sd.findIndex(it => equipRank(it.ex) === 0);
    const cur = () => ST.sd[ST.exi].sets;
    const workN = () => cur().filter(s => s.t !== 'w').length;
    const wuN = () => cur().filter(s => s.t === 'w').length;
    ss('wo'); renderEx();

    // Switching tabs mid-workout must leave the workout running — the only
    // way off s-wo used to be goHome(), which explicitly ends the workout.
    // bnav() to another tab must not touch ST.day/gp_wip, and bnav('wk')
    // must route back into the live workout rather than the dashboard.
    bnav('cal');
    check('bnav("cal") mid-workout leaves the workout running', ST.day, 'push');
    bnav('wk');
    check('bnav("wk") mid-workout returns to the workout screen, not home',
      gid('s-wo').classList.contains('active'), true);
    check('bnav("wk") mid-workout re-highlights the Train tab',
      gid('bn-wk').classList.contains('on'), true);

    const beforeAdd = cur().length;
    const lastWork = cur().filter(s => s.t !== 'w').slice(-1)[0];
    const clonedFrom = { w: lastWork.w, r: lastWork.r };
    addWorkSet();
    check('addWorkSet appends one set', cur().length, beforeAdd + 1);
    check('addWorkSet clones the last work set weight/reps',
      { w: cur().slice(-1)[0].w, r: cur().slice(-1)[0].r }, clonedFrom);
    check('addWorkSet adds a work set, not a warm-up', cur().slice(-1)[0].t, 'x');

    // A logged set is not removable — delSet must refuse it outright.
    const firstWork = cur().findIndex(s => s.t !== 'w');
    cur()[firstWork].done = true;
    const nBefore = cur().length;
    delSet(firstWork);
    check('delSet refuses to remove a logged set', cur().length, nBefore);
    cur()[firstWork].done = false;

    // Warm-ups are removable while un-logged.
    const wuBefore = wuN();
    delSet(cur().findIndex(s => s.t === 'w'));
    check('delSet removes an un-logged warm-up set', wuN(), wuBefore - 1);

    // Deleting work sets must stop at one, not empty the exercise.
    for (let g = 0; g < 20 && workN() > 0; g++) {
      const before = cur().length;
      delSet(cur().findIndex(s => s.t !== 'w'));
      if (cur().length === before) break;
    }
    check('delSet always leaves at least one work set', workN(), 1);

    // ── Pre-start day edit: what you change on a day's screen must be what the
    // workout starts with. Two separate defects made this fail, both only for a
    // user who already had history for the exercise:
    //   1. buildSets() ranked getSavedReps() above ex.plannedR, so last
    //      session's reps overwrote the rep target just typed;
    //   2. every field committed on change (= on blur) called renderDayEdit(),
    //      which rebuilt #de-list — tearing out the input the user was tapping
    //      into, so the second field edited on a row was silently discarded.
    const pullNames = getDayExercises('pull', 'male').map(e => e.name);
    ST.day = null;
    ST.history = [{
      day: 'pull', dayName: 'Pull', date: '2026-08-26', dur: '50m', sets: 3, mk: '2026-08', dk: '2026-08-26',
      exercises: pullNames.map(n => ({ name: n, exFeel: 'hard', sets: [{ done: true, t: 'x', w: 40, r: 9 }] }))
    }];
    CFG.prefReps = 10; CFG.prefSets = 3;

    openDayEdit('pull');
    check('day edit shows the reps the workout will actually use, not the default',
      plannedFor(ST.editList[0]).r, 9);

    // The regression itself: committing one field must leave the row's other
    // inputs — the very element the next tap is landing on — alive in the DOM.
    toggleDEExpand(0);
    const deInputs = () => document.querySelectorAll('#de-list .de-detail .de-detail-field input');
    const weightBefore = deInputs()[2];
    updPlannedEx(0, 'r', '5');
    check('committing one day-edit field does not destroy the row\'s other inputs',
      deInputs()[2] === weightBefore && document.contains(weightBefore), true);
    updPlannedEx(0, 'w', '60');
    check('both fields edited on one row are recorded',
      { r: ST.editList[0].plannedR, w: ST.editList[0].plannedW }, { r: 5, w: 60 });
    // Derived text must still track the edit even though nothing re-rendered.
    updPlannedEx(0, 'sets', '4');
    check('the row summary still follows a changed set count without a re-render',
      gid('de-sub-0').textContent.indexOf('4 sets') >= 0, true);

    commitDayEdit();
    const planned = ST.sd[0].sets.filter(s => s.t !== 'w');
    check('starting the workout uses the reps typed before Start, not last session\'s',
      planned.map(s => s.r), [5, 5, 5, 5]);
    check('starting the workout uses the weight typed before Start',
      planned.map(s => s.w), [60, 60, 60, 60]);
    check('the planned set count is honoured too', planned.length, 4);
    // An exercise the user did not touch still inherits last session's reps.
    check('an untouched exercise still carries last session\'s reps forward',
      ST.sd[1].sets.filter(s => s.t !== 'w').map(s => s.r), [9, 9, 9]);

    // saveMW() rebuilds a machine exercise's sets once its base weight is
    // known — it must not discard a weight planned before the workout started.
    ST.day = null; ST.history = []; ST.mw = {};
    CFG.customDays = { legs: ['Machine hack squat', 'Barbell squat'] }; // the default legs day no longer has a machine lift
    openDayEdit('legs');
    const hackIdx = ST.editList.findIndex(e => e.name === 'Machine hack squat');
    updPlannedEx(hackIdx, 'w', '120');
    commitDayEdit();
    ST.mwCurrent = 'Machine hack squat'; gid('mw-inp').value = '0'; saveMW(true);
    check('the machine base-weight prompt keeps the weight planned before Start',
      ST.sd.find(it => it.ex.name === 'Machine hack squat').sets.filter(s => s.t !== 'w').map(s => s.w),
      [120, 120, 120]);
    CFG.customDays = {};

    // ── A Settings rep-target change must immediately apply to exercises
    // that already have history, not just brand-new ones. Before the fix,
    // buildSets() ranked getSavedReps() (last actual logged reps) above
    // CFG.prefReps unconditionally, so changing e.g. 8→6 in Settings had no
    // visible effect on anything you'd already done — only future first-time
    // exercises picked it up.
    ST.history = [{
      day: 'push', dayName: 'Push', date: '2026-08-20', dur: '40m', sets: 3, mk: '2026-08', dk: '2026-08-20',
      exercises: [{ name: 'Bench press', exFeel: 'right', sets: [{ done: true, t: 'x', w: 60, r: 8 }] }]
    }];
    CFG.prefReps = 8; CFG.prefRepsChangedAt = null;
    check('unchanged: an exercise with history still carries its logged reps forward',
      getSavedReps('Bench press'), 8);
    CFG.prefRepsChangedAt = '2026-09-01'; // simulate setSettingReps(6) run on this date
    CFG.prefReps = 6;
    check('a Settings rep change overrides even an exercise already logged before the change',
      getSavedReps('Bench press'), undefined);
    check('...so buildSets() falls through to the new preference',
      buildSets({ name: 'Bench press', mg: 'chest', baseW: 60 }, 60).map(s => s.r), [6, 6, 6]);
    // Logging a session AFTER the Settings change resumes normal carry-over.
    ST.history.push({
      day: 'push', dayName: 'Push', date: '2026-09-05', dur: '40m', sets: 3, mk: '2026-09', dk: '2026-09-05',
      exercises: [{ name: 'Bench press', exFeel: 'right', sets: [{ done: true, t: 'x', w: 65, r: 10 }] }]
    });
    check('a session logged after the Settings change resumes normal carry-over',
      getSavedReps('Bench press'), 10);
    // setSettingReps/commitRepsCustom must actually stamp the date.
    ST.history = []; CFG.prefRepsChangedAt = null;
    setSettingReps(12);
    check('setSettingReps stamps prefRepsChangedAt', typeof CFG.prefRepsChangedAt, 'string');
    CFG.prefRepsChangedAt = null;
    openRepsCustom('sreps'); gid('sreps-custom-inp').value = '9'; commitRepsCustom('sreps');
    check('commitRepsCustom stamps prefRepsChangedAt too', typeof CFG.prefRepsChangedAt, 'string');

    // ── Preferred reps: five presets plus a free-typed custom number, in
    // Settings ('sreps' → CFG.prefReps; onboarding stopped asking in v2.9.0). "Custom" is derived from the stored number alone, so it
    // has to come back correctly after a reload with nothing extra persisted.
    check('the rep presets are 6/8/10/12/15', REP_PRESETS, [6, 8, 10, 12, 15]);
    check('Settings offers every rep preset plus Custom',
      REP_PRESETS.every(v => !!gid('sreps-' + v)) && !!gid('sreps-custom'), true);
    const srepsState = () => ({
      v: CFG.prefReps,
      on: REP_PRESETS.filter(x => gid('sreps-' + x).classList.contains('on')),
      custom: gid('sreps-custom').classList.contains('on')
    });
    setSettingReps(6);
    check('settings: picking 6 stores it and lights only that chip',
      srepsState(), { v: 6, on: [6], custom: false });
    setSettingReps(15);
    check('settings: picking 15 stores it and lights only that chip',
      srepsState(), { v: 15, on: [15], custom: false });
    openRepsCustom('sreps'); gid('sreps-custom-inp').value = '21'; commitRepsCustom('sreps');
    check('settings: a typed custom value is stored and lights Custom, no preset',
      srepsState(), { v: 21, on: [], custom: true });
    // The reload path: openSettings() re-derives everything from CFG.prefReps.
    openSettings();
    check('settings: a custom value comes back after reopening, derived from CFG alone',
      { v: gid('sreps-custom-inp').value, custom: gid('sreps-custom').classList.contains('on'), shown: gid('sreps-custom-wrap').style.display },
      { v: '21', custom: true, shown: 'block' });
    gid('sreps-custom-inp').value = '12'; commitRepsCustom('sreps');
    check('settings: typing a preset number into Custom selects that preset chip instead',
      srepsState(), { v: 12, on: [12], custom: false });
    // First run (v2.9.0) is three steps and only asks what changes the plan
    // or a proposed weight; everything else keeps its default. Picking a day
    // count suggests a split; going Back to step 2 and forward again must keep
    // a split the user picked by hand.
    check('first run is three steps', OB_STEPS, 3);
    check('first run no longer asks for reps, height or gear',
      ['reps-6', 'ob-ht', 'ob-bf', 'ob-lname', 'ob-plate-inv', 'ob-summary'].filter(id => gid(id)), []);
    OB.exp = 'intermediate'; setFreq(3);
    const s3 = OB.split;
    OB.exp = 'beginner'; setFreq(5);
    check('split suggestion follows days/week, and beginners on 5 days get the bro split (2-3 days: see F5)',
      [s3, OB.split], [SPLIT_FREQ[3], 'bro']);
    setFreq(3);
    OB.split = 'fb'; gid('ob-bw').value = '70'; OB.exp = 'advanced';
    ['ob-1', 'ob-3'].forEach(id => gid(id).classList.remove('active')); gid('ob-2').classList.add('active');
    obNext(2);
    check('Back then Continue keeps the split the user picked', OB.split, 'fb');
    check('the Custom chip and its placeholder are translated in every language',
      ['en', 'ja', 'ko'].map(l => !!(STRINGS[l] && STRINGS[l].pref_reps_custom && STRINGS[l].ph_custom_reps)),
      [true, true, true]);
    // A custom rep target has to reach the workout like any preset does.
    CFG.prefReps = 21; ST.history = [];
    check('a custom preferred-reps value is what a fresh exercise is built with',
      buildSets({ name: 'Barbell bent over row', mg: 'back', baseW: 40 }, 40).map(s => s.r), [21, 21, 21]);

    // ── Day-edit weight/rep/set overrides must survive backing out without
    // starting the workout ("save it for the day"), not just an immediate
    // Start. Before the fix, closeDayEdit()'s non-mid branch only persisted
    // exercise selection/order to CFG.customDays — plannedW/plannedR/
    // plannedSets lived solely on the throwaway ST.editList and vanished the
    // moment clearEditState() ran, so the numbers reverted to defaults even
    // seconds later.
    ST.day = null; ST.history = []; CFG.customDays = {}; CFG.dayLinks = {}; CFG.dayPlan = {};
    openDayEdit('push');
    const pushFirst = ST.editList[0].name;
    updPlannedEx(0, 'w', '77'); updPlannedEx(0, 'r', '7'); updPlannedEx(0, 'sets', '5');
    closeDayEdit(); // back/close, NOT "Start workout"
    openDayEdit('push'); // simulating the user returning later
    const remembered = plannedFor(ST.editList[0]);
    check('weight/rep/set overrides survive closing the day-edit screen without starting',
      { name: ST.editList[0].name, w: remembered.w, r: remembered.r, sets: remembered.sets },
      { name: pushFirst, w: 77, r: 7, sets: 5 });
    // The remembered plan must also apply when actually starting that day.
    commitDayEdit();
    check('the remembered plan is what the workout actually starts with',
      ST.sd[0].sets.filter(s => s.t !== 'w').map(s => ({ w: s.w, r: s.r })),
      Array(5).fill({ w: 77, r: 7 }));
    // Resetting the day must clear the remembered plan, not just the order.
    ST.day = null; openDayEdit('push'); resetDayEdit(); commitDayEdit();
    check('resetting the day edit screen clears a previously remembered plan',
      CFG.dayPlan.push, undefined);

    {
      const keepHistory = ST.history;
      ST.day = null; openDayEdit('push');
      const keepFirst = ST.editList[0];
      const target = poolEx('Barbell bench press');
      const loggedPress = 'Machine chest press', loggedFly = 'Dumbbell chest fly';
      const chest = EXPOOL_BY_MG.chest.map(ex => ex.name);
      ST.editList[0] = target;
      ST.history = [{ exercises: [loggedPress, loggedFly].map(name => ({ name, sets: [set(20, 8)] })) }];
      const parts = () => [...gid('sw-parts').querySelectorAll('.opt-btn')].map(btn => btn.textContent);
      const rows = () => [...gid('sw-parts').querySelectorAll('.day-btn')].map(btn => btn.firstElementChild.firstChild.textContent);
      const groups = Object.keys(EXPOOL_BY_MG).sort();
      const others = chest.filter(name => name !== target.name && !/\bpress\b/i.test(name));
      const expected = [loggedPress, ...chest.filter(name => /\bpress\b/i.test(name) && name !== target.name && name !== loggedPress),
        loggedFly, ...others.filter(name => name !== loggedFly)];
      openSwap(0);
      check('swap opens the matching group first, then ranks by movement, history and equipment',
        [parts()[0], ST.swapPart, rows()], [humanizeMG('chest'), 'chest', expected]);
      check('swap labels the logged alternatives',
        [...gid('sw-parts').querySelectorAll('.day-btn small')].map(label => label.textContent), [t('de_done_before'), t('de_done_before')]);
      pickSwapPart('chest'); renderSwapParts();
      check('swap group stays collapsed on rerender', [ST.swapPart, rows()], [null, []]);
      closeSwap(); openSwap(0);
      check('reopening swap expands the matching group again', rows(), expected);
      closeSwap();
      ST.editList[0] = { name: 'Unknown press', mg: 'chest' };
      openSwap(0);
      check('swap with unknown metadata opens the ordinary picker',
        [parts(), ST.swapPart, rows()], [groups.filter(g => g !== 'mobility').map(humanizeMG), null, []]);
      pickSwapPart('chest');
      check('unknown swap keeps equipment order', rows(), chest);
      ST.editList[0] = keepFirst; ST.history = keepHistory;
      closeSwap(); closeDayEdit();
    }

    // ── Mid-workout edits are session-only. The organized day (set before
    // pressing Start) must survive "go back and do another exercise first":
    // openMidWorkoutEdit() -> doExNow()/delete used to run the same
    // customDays/dayLinks/dayPlan persistence as the pre-start screen, so a
    // one-off reorder permanently replaced the day the user had arranged.
    ST.day = null; ST.history = []; CFG.customDays = {}; CFG.dayLinks = {}; CFG.dayPlan = {};
    openDayEdit('push');
    ST.editList.reverse(); // the organized day
    const organizedNames = ST.editList.map(e => e.name);
    updPlannedEx(0, 'w', '77');
    commitDayEdit(); // Start workout
    const cfgDayState = () => JSON.stringify({ c: CFG.customDays, l: CFG.dayLinks, p: CFG.dayPlan });
    const storedDayState = () => { const c = JSON.parse(localStorage.getItem('gp_cfg')); return JSON.stringify({ c: c.customDays, l: c.dayLinks, p: c.dayPlan }); };
    const organizedState = cfgDayState();
    check('pre-start organizing still persists the day', organizedState.indexOf(organizedNames[0]) >= 0, true);

    openMidWorkoutEdit();
    openExNowSheet(ST.editList.length - 1); doExNow(); // "do this one first"
    check('mid-workout do-now reorders the running session',
      ST.sd[0].ex.name, organizedNames[organizedNames.length - 1]);
    check('mid-workout do-now does not overwrite the organized day in CFG',
      cfgDayState(), organizedState);
    check('mid-workout do-now does not overwrite the organized day in localStorage',
      storedDayState(), organizedState);
    check('the session order is what a relaunch would restore',
      JSON.parse(localStorage.getItem('gp_wip')).sd.map(it => it.ex.name), ST.sd.map(it => it.ex.name));
    check('reopening the day still shows the organized order',
      getEffectiveDayExercises('push').map(e => e.name), organizedNames);

    // The closeDayEdit() mid path (leaving the screen without "Save & continue").
    const sessionLen = ST.sd.length;
    openMidWorkoutEdit(); deleteExFromEdit(0); closeDayEdit();
    check('mid-workout delete shortens the running session', ST.sd.length, sessionLen - 1);
    check('mid-workout delete does not overwrite the organized day',
      cfgDayState(), organizedState);
    check('reopening the day still shows every organized exercise',
      getEffectiveDayExercises('push').map(e => e.name), organizedNames);
    doCancelWorkout();

    // ── Settings must autosave on every change, not only when the user taps
    // the sub-screen's back arrow. An iOS PWA backgrounded or killed between
    // changing a preference and tapping back (routine: swipe home, phone
    // call, app switch) reverted the change on relaunch, because only
    // closeSettingsSection() -> collectSettingsFields() called saveCFG().
    const savedPrefReps = () => JSON.parse(localStorage.getItem('gp_cfg')).prefReps;
    setSettingReps(12);
    check('picking a Settings rep preset saves immediately, not on back-arrow tap',
      savedPrefReps(), 12);
    openRepsCustom('sreps'); gid('sreps-custom-inp').value = '17'; commitRepsCustom('sreps');
    check('a typed custom Settings value saves immediately too',
      savedPrefReps(), 17);
    const savedGymPlates = () => JSON.parse(localStorage.getItem('gp_cfg')).gymPlates;
    CFG.gymPlates = {}; renderGymSettings();
    toggleSettingPlate(20);
    check('tapping a "my gym" plate chip saves immediately (feeds roundToGymWeight)',
      savedGymPlates(), { 20: 1 });
    toggleSettingPlate(20);
    check('tapping an on plate chip again removes it and saves immediately',
      savedGymPlates(), {});

    // ── Rest-timer audio must survive backgrounding. Browsers auto-suspend
    // the Web Audio AudioContext when the tab/PWA is hidden; returning to
    // a rest that already finished must resume it (ensureAudio()) before
    // firing the missed-rest alert, not just play blindly into a suspended
    // context. See rest-timer-sound-fix-plan.txt for the original report.
    ST.restEnd = Date.now() - 5000; ST.rt = setInterval(() => {}, 1000);
    const restCallOrder = [];
    const origEnsureAudio = ensureAudio, origFinalRestAlert = finalRestAlert, origEndRest = endRest;
    window.ensureAudio = (...a) => { restCallOrder.push('ensureAudio'); return origEnsureAudio(...a); };
    window.finalRestAlert = (...a) => { restCallOrder.push('finalRestAlert'); };
    window.endRest = (...a) => { restCallOrder.push('endRest'); };
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    window.ensureAudio = origEnsureAudio; window.finalRestAlert = origFinalRestAlert; window.endRest = origEndRest;
    check('returning to a finished rest resumes audio before the alert fires',
      restCallOrder, ['ensureAudio', 'finalRestAlert', 'endRest']);

    // armRestAudioKick/disarmRestAudioKick: belt-and-suspenders for browsers
    // that only honor AudioContext.resume() inside a direct user gesture —
    // the very next tap after a rest starts must also resume audio, in case
    // the visibilitychange catch-up above was itself blocked. One-shot, and
    // must not still be armed once the rest that armed it has ended.
    armRestAudioKick();
    let kickCalls = 0;
    window.ensureAudio = () => { kickCalls++; };
    document.dispatchEvent(new Event('pointerdown'));
    check('the next tap after rest starts also resumes audio', kickCalls, 1);
    document.dispatchEvent(new Event('touchstart'));
    check('the one-shot listener does not fire a second time', kickCalls, 1);

    armRestAudioKick(); disarmRestAudioKick();
    kickCalls = 0;
    document.dispatchEvent(new Event('pointerdown'));
    check('disarming on rest end removes the listener before it can fire', kickCalls, 0);
    window.ensureAudio = origEnsureAudio;

    // Plate calculator bar/frame weight: must follow the exercise being
    // calculated, not whatever a previous exercise left in the input. A
    // machine with a saved base weight (Hack squat, 38.5kg) must not inherit
    // the 20kg Olympic-bar default from an earlier barbell exercise.
    const plateBarFor = (ex, w) => {
      ST.sd = [{ ex, sets: [{ w, r: 10, t: 'n', done: false }] }];
      ST.exi = 0;
      openPlateCalc(0);
      const v = gid('plate-bar-inp').value;
      closePlateCalc();
      return v;
    };
    ST.mw = { 'Hack squat': 38.5 };
    check('plate calc: barbell exercise defaults to the 20kg bar',
      plateBarFor({ name: 'Barbell bench press' }, 80), '20');
    check('plate calc: machine after a barbell uses its saved base weight, not 20',
      plateBarFor({ name: 'Machine hack squat', machine: true }, 111), '38.5');
    check('plate calc: barbell after a machine goes back to the 20kg bar',
      plateBarFor({ name: 'Barbell bench press' }, 80), '20');

    // Exercises on the same physical machine share one saved base weight.
    check('mwKey: Smith machine exercises share one key',
      [mwKey('Smith machine squat'), mwKey('Smith machine bench press'), mwKey('Smith machine Romanian deadlift')],
      ['Smith machine', 'Smith machine', 'Smith machine']);
    check('mwKey: Machine hack squat and Hack squat calf raise share one key (still saved as "Hack squat")',
      [mwKey('Machine hack squat'), mwKey('Hack squat calf raise'), mwKey('Hack squat')], ['Hack squat', 'Hack squat', 'Hack squat']);
    check('mwKey: other machines stay per-exercise',
      [mwKey('Machine leg extension'), mwKey('Machine hip thrust'), mwKey('Machine plate-loaded calf raise')],
      ['Machine leg extension', 'Machine hip thrust', 'Machine plate-loaded calf raise']);
    ST.mw = { 'Smith machine squat': 20, 'Smith machine shrug': 15, 'Hack squat calf raise': 38.5, 'Machine leg extension': 5 };
    migrateMW();
    check('migrateMW folds per-exercise entries into the shared key (first value wins), leaves others',
      Object.fromEntries(Object.entries(ST.mw).sort()), { 'Hack squat': 38.5, 'Machine leg extension': 5, 'Smith machine': 20 });
    ST.mw = { 'Smith machine': 22, 'Smith machine squat': 20 };
    migrateMW();
    check('migrateMW never overwrites an existing shared value', ST.mw, { 'Smith machine': 22 });
    ST.mw = {};

    // Progress chart: the picker offers only lifts with a plottable working
    // set, most-logged first; charts open on the last month, and the range
    // only applies (chips shown) once data reaches back further than that.
    const savedHist = ST.history, savedRange = ST.chRange;
    const lg = (name, sets) => ({ name, sets });
    ST.history = [
      { dk: '2026-01-01', exercises: [lg('B', [{ w: 50, r: 5, done: true }]), lg('Warm only', [{ w: 20, r: 10, done: true, t: 'w' }])] },
      { dk: '2026-01-03', exercises: [lg('B', [{ w: 52, r: 5, done: true }]), lg('A', [{ w: 10, r: 8, done: true }]), lg('Bodyweight', [{ w: 0, r: 12, done: true }])] },
      { dk: '2026-01-05', exercises: [lg('A', [{ w: 12, r: 8, done: true }]), lg('Undone', [{ w: 40, r: 5, done: false }])] },
      { dk: '2026-01-07', exercises: [lg('A', [{ w: 12, r: 9, done: true }])] },
    ];
    check('chLifts: plottable lifts only, most-logged first', chLifts(), ['A', 'B']);
    ST.history = [];
    check('chLifts: empty history offers nothing', chLifts(), []);
    ST.history = savedHist;
    const today = dkDay(dkey(new Date()));
    ST.chRange = '1m';
    check('chWindow: a month or less of data shows everything, no chips', chWindow([today - 20, today - 2]), { long: false, from: null, to: today });
    check('chWindow: older data defaults to the last 30 days', chWindow([today - 90, today - 2]), { long: true, from: today - 30, to: today });
    ST.chRange = 'all';
    check('chWindow: All removes the lower bound', chWindow([today - 90, today - 2]).from, null);
    ST.chRange = savedRange;

    // ── Related-lift sync (v2.8.0). A first-time lift is estimated from the
    // strongest related free-weight lift, in estimated-1RM space; an
    // exercise's own history still always sets its next weight, and a
    // related lift only ever raises (never lowers) via an Apply/Dismiss chip.
    CFG.unit = 'kg'; CFG.gymDumbbells = []; CFG.gymPlates = {}; CFG.prefReps = 10;
    CFG.setStyle = 'straight'; CFG.keyLifts = {}; CFG.exp = 'intermediate'; CFG.syncDismiss = {};
    const tdk = dkey(new Date());
    const sess = (...exs) => ({ dk: tdk, date: 'd', exercises: exs });
    const lift = (name, w, r, exFeel) => ({ name, exFeel, sets: [{ done: true, t: 'x', w, r }] });
    const dbPress = EXPOOL['Dumbbell bench press'], incDb = EXPOOL['Dumbbell incline bench press'];
    const machPress = EXPOOL['Machine chest press'], dbOhp = EXPOOL['Dumbbell seated overhead press'];

    ST.history = [];
    check('lift sync: no related history → unchanged baseW×experience fallback',
      getAIEstimatedWeight(dbPress), 15);
    ST.history = [sess(lift('Barbell bench press', 80, 8, 'hard'))];
    const flatEst = getAIEstimatedWeight(dbPress), incEst = getAIEstimatedWeight(incDb);
    check('lift sync: 80kg×8 barbell bench → first DB press is 20–30kg per hand, not 10',
      flatEst >= 20 && flatEst <= 30, true);
    check('lift sync: incline DB estimate is below flat DB estimate', incEst < flatEst && incEst >= 15, true);
    check('lift sync: only Machine chest press is converted from the bench (Simpson 1997)',
      getAIEstimatedWeight(machPress), 70);
    const crossEst = liftEstimate(dbOhp, 10);
    check('lift sync: no pressing-overhead history → cross-pattern estimate from bench, flagged as cross',
      !!crossEst && crossEst.cross === true && getAIEstimatedWeight(dbOhp) >= 10 && getAIEstimatedWeight(dbOhp) <= 20, true);

    ST.history = [sess(lift('Barbell bench press', 80, 8, 'hard')), sess(lift('Dumbbell bench press', 10, 10, 'good'))];
    check('lift sync: own history still sets the planned weight (never silently overwritten)',
      plannedFor(dbPress).w, 10);
    const sync = syncSuggest(dbPress, 10, 10);
    check('lift sync: DB press logged at 10kg with 3–4 reps left → sync chip proposes ≥20kg from the bench',
      !!sync && sync.newW >= 20 && sync.src === 'Barbell bench press', true);
    CFG.syncDismiss = { 'Dumbbell bench press': sync ? sync.newW : 0 };
    check('lift sync: a dismissed sync suggestion stays dismissed at the same estimate', syncSuggest(dbPress, 10, 10), null);
    CFG.syncDismiss = {};
    ST.history = [sess(lift('Barbell bench press', 80, 8, 'hard')), sess(lift('Dumbbell bench press', 10, 10, 'hard'))];
    check('lift sync: rated 1–2 reps left → the user\'s own rating wins, no chip', syncSuggest(dbPress, 10, 10), null);
    ST.history = [sess(lift('Barbell bench press', 40, 8, 'hard')), sess(lift('Dumbbell bench press', 30, 8, 'good'))];
    check('lift sync: a weaker related lift never pulls a stronger one down', syncSuggest(dbPress, 30, 8), null);

    ST.history = [];
    CFG.keyLifts = { chest: { w: 80, r: 8 } };
    const seedEst = getAIEstimatedWeight(dbPress);
    check('lift sync: onboarding baseline seeds the estimate when nothing is logged', seedEst >= 17.5 && seedEst < flatEst, true);
    CFG.keyLifts = { chest: { w: 200, r: 1 } };
    ST.history = [sess(lift('Barbell bench press', 60, 8, 'max'))];
    check('lift sync: logged lifts supersede the onboarding baseline', getAIEstimatedWeight(dbPress) < seedEst, true);
    CFG.keyLifts = {};

    // Cables: estimated from free weights and other cables (lower
    // confidence, stacks differ between stations), but a cable number never
    // feeds a free-weight estimate, and cable lifts never get a sync chip.
    const cableCurl = EXPOOL['Cable bar curl'], cableRow = EXPOOL['Machine seated cable row'], dbRow = EXPOOL['Dumbbell single-arm row'];
    ST.history = [];
    const cableCurlFallback = getAIEstimatedWeight(cableCurl), dbRowFallback = getAIEstimatedWeight(dbRow);
    ST.history = [sess(lift('Barbell curl', 40, 8, 'hard'))];
    const cc = getAIEstimatedWeight(cableCurl);
    check('cable sync: 40kg×8 barbell curl → first cable curl estimated from it (20–35kg)', cc >= 20 && cc <= 35 && liftEstimate(cableCurl, 10).src === 'Barbell curl', true);
    ST.history = [sess(lift('Machine pulldown', 60, 10, 'good'))];
    check('cable sync: lat pulldown estimates a first seated cable row', liftEstimate(cableRow, 10) && liftEstimate(cableRow, 10).src, 'Machine pulldown');
    check('cable sync: a cable number never feeds a free-weight estimate', getAIEstimatedWeight(dbRow), dbRowFallback);
    // A lift that hasn't been done for 4+ weeks (while its body part kept being
    // trained, so no break chip) gets the catch-up chip at a smaller gap: its
    // own strength below 85% of what related lifts imply, instead of 75%.
    const dbBench = EXPOOL['Dumbbell bench press'], dAgo = d => dkey(new Date(Date.now() - d * 864e5));
    const old = (d, ...exs) => ({ dk: dAgo(d), date: 'd', exercises: exs });
    CFG.gymDumbbells = []; CFG.syncDismiss = {};
    const staleChip = (d, w) => { ST.history = [old(d, lift('Dumbbell bench press', w, 10, 'good')), sess(lift('Barbell bench press', 100, 5, 'good'))]; return syncSuggest(dbBench, w, 10); };
    check('stale sync: own strength at ~78% of the estimate, done this week → no chip (75% line)', staleChip(0, 22.5), null);
    check('stale sync: the same lift last done 3 weeks ago → still no chip', staleChip(21, 22.5), null);
    check('stale sync: the same lift last done 5 weeks ago → catch-up chip from the bench press (85% line)',
      (c => !!c && c.newW > 22.5 && c.newW <= 32.5 && c.src)(staleChip(35, 22.5)), 'Barbell bench press');
    check('stale sync: 5 weeks ago but own strength at ~89% of the estimate → no chip', staleChip(35, 26), null);
    check('stale sync: far behind (below 75%) still gets the chip whether stale or not', [!!staleChip(0, 15), !!staleChip(35, 15)], [true, true]);
    ST.history = [old(35, lift('Dumbbell bench press', 22.5, 10, 'hard')), sess(lift('Barbell bench press', 100, 5, 'good'))];
    check('stale sync: a last session rated 1–2 reps left still blocks the chip', syncSuggest(dbBench, 22.5, 10), null);

    // Kettlebells: two-way, like dumbbells. A plain kettlebell lift ('k') is
    // estimated from and feeds barbell, dumbbell and other kettlebell lifts,
    // lands on a real kettlebell size and gets a sync chip. A lift limited by
    // grip or balance, or several lifts in one ('K'), is a target only.
    const kbGoblet = EXPOOL['Kettlebell goblet squat'], kbRack = EXPOOL['Kettlebell front rack squat'], dbGoblet = EXPOOL['Dumbbell goblet squat'], kbCossack = EXPOOL['Kettlebell cossack squat'];
    ST.history = []; CFG.gymKettlebells = [];
    const dbGobletFallback = getAIEstimatedWeight(dbGoblet);
    ST.history = [sess(lift('Barbell squat', 100, 5, 'good'))];
    const kg1 = getAIEstimatedWeight(kbGoblet);
    check('kettlebell sync: 100kg×5 squat → first goblet squat estimated from it, on a standard kettlebell size (16–28kg)',
      [kg1 >= 16 && kg1 <= 28, KETTLEBELLS_STD.kg.includes(kg1), liftEstimate(kbGoblet, 10).src], [true, true, 'Barbell squat']);
    ST.history = [sess(lift('Kettlebell goblet squat', 32, 10, 'good'))];
    check('kettlebell sync: a kettlebell lift estimates another kettlebell lift', liftEstimate(kbRack, 10) && liftEstimate(kbRack, 10).src, 'Kettlebell goblet squat');
    const fromKb = getAIEstimatedWeight(dbGoblet), sq = liftEstimate(EXPOOL['Barbell squat'], 5);
    check('kettlebell sync: a 32kg×10 goblet squat feeds the dumbbell goblet squat (25–32.5kg) and the barbell squat (90–125kg)',
      [fromKb >= 25 && fromKb <= 32.5, liftEstimate(dbGoblet, 10).src, sq && sq.src, sq && sq.w >= 90 && sq.w <= 125], [true, 'Kettlebell goblet squat', 'Kettlebell goblet squat', true]);
    ST.history = [sess(lift('Kettlebell cossack squat', 24, 10, 'good'))];
    check('kettlebell sync: a balance-limited kettlebell lift (cossack squat) never feeds another lift',
      [getAIEstimatedWeight(dbGoblet), liftEstimate(EXPOOL['Barbell squat'], 5), liftEstimate(kbGoblet, 10)], [dbGobletFallback, null, null]);
    ST.history = [sess(lift('Kettlebell goblet squat', 8, 10, 'good'), lift('Kettlebell cossack squat', 4, 10, 'good')), sess(lift('Barbell squat', 140, 5, 'good'))];
    const chip = syncSuggest(kbGoblet, 8, 10);
    check('kettlebell sync: a plain kettlebell lift gets the sync chip, a target-only one does not',
      [!!chip && chip.newW > 8 && chip.src, syncSuggest(kbCossack, 4, 10)], ['Barbell squat', null]);
    check('kettlebell sync: target-only lifts are the unstable or combined ones',
      [Object.keys(LIFT_REL).filter(n => LIFT_REL[n][2] === 'K').length, Object.keys(LIFT_REL).filter(n => LIFT_REL[n][2] === 'k').length, LIFT_REL['Kettlebell bottoms-up overhead press'][2], LIFT_REL['Kettlebell bench press'][2]], [53, 83, 'K', 'k']);
    // Dumbbell lifts added with the MuscleWiki catalogue: plain ones are type
    // 'd' like the existing dumbbell lifts; unstable or combined ones ('D')
    // get a starting weight but never feed another lift and get no sync chip.
    const dbZ = EXPOOL['Dumbbell alternating Z press'], dbAltOhp = EXPOOL['Dumbbell alternating overhead press'], dbSeated = EXPOOL['Dumbbell seated overhead press'];
    ST.history = [sess(lift('Barbell overhead press', 60, 5, 'good'))];
    check('dumbbell target-only: a Z press is estimated from the barbell overhead press', liftEstimate(dbZ, 10) && liftEstimate(dbZ, 10).src, 'Barbell overhead press');
    ST.history = [sess(lift('Dumbbell alternating Z press', 30, 10, 'good'))];
    check('dumbbell target-only: a Z press never feeds another lift', [liftEstimate(dbSeated, 10), liftEstimate(EXPOOL['Barbell overhead press'], 5)], [null, null]);
    ST.history = [sess(lift('Dumbbell alternating overhead press', 20, 10, 'good'))];
    check('dumbbell target-only: a plain new dumbbell lift does feed others', liftEstimate(dbSeated, 10) && liftEstimate(dbSeated, 10).src, 'Dumbbell alternating overhead press');
    ST.history = [sess(lift('Dumbbell alternating Z press', 4, 10, 'good'), lift('Dumbbell alternating overhead press', 4, 10, 'good')), sess(lift('Barbell overhead press', 80, 5, 'good'))];
    check('dumbbell target-only: no sync chip for the Z press, a chip for the plain press',
      [syncSuggest(dbZ, 4, 10), !!syncSuggest(dbAltOhp, 4, 10)], [null, true]);
    // Barbell lifts added with the MuscleWiki catalogue: plain ones are type
    // 'b'; the ones limited by balance, mobility or technique ('B') get a
    // starting weight but never feed another lift and get no sync chip.
    const bbZer = EXPOOL['Barbell Zercher squat'], bbLow = EXPOOL['Barbell low-bar squat'], bbSquat = EXPOOL['Barbell squat'];
    ST.history = [sess(lift('Barbell squat', 100, 5, 'good'))];
    check('barbell target-only: a Zercher squat is estimated from the barbell squat, below it',
      [liftEstimate(bbZer, 5) && liftEstimate(bbZer, 5).src, liftEstimate(bbZer, 5).w < liftEstimate(bbLow, 5).w], ['Barbell squat', true]);
    ST.history = [sess(lift('Barbell Zercher squat', 80, 5, 'good'))];
    check('barbell target-only: a Zercher squat never feeds another lift', [liftEstimate(bbSquat, 5), liftEstimate(bbLow, 5)], [null, null]);
    ST.history = [sess(lift('Barbell low-bar squat', 100, 5, 'good'))];
    check('barbell target-only: a plain new barbell lift does feed others', liftEstimate(bbSquat, 5) && liftEstimate(bbSquat, 5).src, 'Barbell low-bar squat');
    ST.history = [sess(lift('Barbell Zercher squat', 20, 5, 'good'), lift('Barbell low-bar squat', 20, 5, 'good')), sess(lift('Barbell squat', 140, 5, 'good'))];
    check('barbell target-only: no sync chip for the Zercher squat, a chip for the low-bar squat',
      [syncSuggest(bbZer, 20, 5), !!syncSuggest(bbLow, 20, 5)], [null, true]);
    // Built-ins that had PNG art before the WebP conversion (v2.11.3) and no tips yet: exempt until written.
    const NO_TIPS_YET = new Set(["Barbell calf raises", "Barbell decline bench press", "Barbell drag curl", "Barbell floor press", "Barbell glute bridge", "Barbell high pull", "Barbell high-bar good morning", "Barbell pronated Pendlay row", "Barbell pullover", "Barbell rack pull", "Barbell reverse curl", "Barbell seated shoulder press", "Barbell step-up", "Barbell stiff-leg deadlifts", "Barbell sumo deadlift", "Barbell walking lunge", "Dumbbell Zottman curl", "Dumbbell close-grip floor press", "Dumbbell decline chest fly", "Dumbbell finger curl", "Dumbbell floor press", "Dumbbell front rack squat", "Dumbbell heels-up goblet squat", "Dumbbell high pull", "Dumbbell incline chest fly", "Dumbbell laying incline row", "Dumbbell neutral bench press", "Dumbbell reverse lunge", "Dumbbell scaption raise", "Dumbbell seated calf raise", "Dumbbell seated rear delt fly", "Dumbbell side bend", "Dumbbell single-leg calf raise", "Dumbbell single-leg hip thrust", "Dumbbell single-leg stiff-leg deadlift", "Dumbbell spider curl", "Dumbbell sumo deadlift"]);
    check('new barbell exercises: every one with a webp image has tips and instructions in en/ja/ko',
      Object.values(EXPOOL).filter(e => /^Barbell /.test(e.name) && e.webp && !NO_TIPS_YET.has(e.name) && !(EX_TIPS[e.name] && EX_TIPS_JA[e.name] && EX_TIPS_KO[e.name] && EX_INSTRUCTIONS[e.name] && EX_INSTRUCTIONS_JA[e.name] && EX_INSTRUCTIONS_KO[e.name] && EX_NAMES_JA[e.name] && EX_NAMES_KO[e.name])).map(e => e.name), []);
    check('new dumbbell exercises: every one with a webp image has tips and instructions in en/ja/ko',
      Object.values(EXPOOL).filter(e => /^Dumbbell /.test(e.name) && e.webp && !NO_TIPS_YET.has(e.name) && !(EX_TIPS[e.name] && EX_TIPS_JA[e.name] && EX_TIPS_KO[e.name] && EX_INSTRUCTIONS[e.name] && EX_INSTRUCTIONS_JA[e.name] && EX_INSTRUCTIONS_KO[e.name] && EX_NAMES_JA[e.name] && EX_NAMES_KO[e.name])).map(e => e.name), []);
    // Approved split-day lists: every day resolves, names exist, compound first, one list for every sex.
    {
      const days = ['push', 'pull', 'legs', 'legs-a', 'legs-b', 'upper', 'lower', 'lower-a', 'lower-b', 'chest', 'back', 'shoulders', 'arms', 'fullbody'];
      const keepS = [CFG.sex, CFG.split, CFG.customDays];
      CFG.customDays = {}; CFG.sex = 'male'; CFG.split = 'pplul';
      const m = days.map((d) => getDayExercises(d).map((e) => e.name));
      CFG.sex = 'female';
      const f = days.map((d) => getDayExercises(d).map((e) => e.name));
      check('split days: every day has 5-9 exercises, all in the library, and men and women get the same list', [m.every((l) => l.length >= 5 && l.length <= 9 && l.every((n) => EXPOOL[n])), JSON.stringify(m) === JSON.stringify(f)], [true, true]);
      check('split days: the lower-body days start with a barbell squat or leg press, push/legs with a barbell lift', [getDayExercises('legs')[0].name, getDayExercises('lower-a')[0].name, getDayExercises('lower-b')[0].name, getDayExercises('push')[0].name], ['Barbell squat', 'Barbell squat', 'Machine leg press', 'Barbell bench press']);
      CFG.split = 'bro';
      check('groups: Barbell deadlift is under Back, Romanian deadlift under Hamstrings', [EXPOOL_BY_MG.back, EXPOOL_BY_MG.hamstrings].map((l) => ['Barbell deadlift', 'Barbell Romanian deadlift'].map((n) => l.some((e) => e.name === n))), [[true, false], [false, true]]);
      check('split days: the Bro legs day keeps its own list', getDayExercises('legs').map((e) => e.name).slice(0, 2), ['Barbell squat', 'Barbell Romanian deadlift']);
      [CFG.sex, CFG.split, CFG.customDays] = keepS;
    }
    // F20: the weekly target can be changed without rewriting past weeks, streaks or badges.
    {
      const keep = [CFG.freq, CFG.freqLog, ST.history, ST.badges, CFG.restDays];
      const mkS = (dk, i) => ({ day: 'push', dayName: 'Push', date: dk, dk, mk: dk.slice(0, 7), dur: '40m', sets: 3, feel: 'good', exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 60, r: 8 }] }], cid: i });
      // four past weeks (Mondays 2026-09-07 .. 2026-09-28), three sessions each = a full week at a target of 3
      const wks = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'];
      ST.history = wks.flatMap((w, i) => [0, 2, 4].map((d, j) => mkS(dkey(new Date(new Date(w + 'T00:00:00').getTime() + d * 864e5)), i * 3 + j)));
      CFG.restDays = []; CFG.freq = 3; CFG.freqLog = undefined;
      recomputeBadges();
      const before = { perfect: !!ST.badges.perfect_week, t: wks.map(weekTarget) };
      setSettingFreq(5);
      const thisWk = weekStartDk(dkey(new Date()));
      check('F20: a new target applies from this week; past weeks keep theirs', [wks.map(weekTarget), weekTarget(thisWk), CFG.freq], [[3, 3, 3, 3], 5, 5]);
      recomputeBadges();
      check('F20: raising the target does not take away a perfect-week badge already earned', [before.perfect, !!ST.badges.perfect_week], [true, true]);
      check('F20: the change is logged once for this week, with the old target kept as the earlier entry', [CFG.freqLog.length, CFG.freqLog[0].freq, CFG.freqLog[1].dk === thisWk && CFG.freqLog[1].freq === 5], [2, 3, true]);
      setSettingFreq(4); setSettingFreq(6);
      check('F20: changing again the same week replaces that week\'s entry', [CFG.freqLog.length, weekTarget(thisWk), wks.map(weekTarget)], [2, 6, [3, 3, 3, 3]]);
      check('F20: the saved config carries freq and freqLog', [JSON.parse(localStorage.getItem('gp_cfg')).freq, JSON.parse(localStorage.getItem('gp_cfg')).freqLog.length], [6, 2]);
      let rej = [];
      [{ freqLog: 'x' }, { freqLog: [1] }, { freqLog: [{ dk: 5, freq: 3 }] }, { freqLog: [{ dk: '2026-01-05', freq: 'a' }] }].forEach((c) => { try { validateBackup({ cfg: c, history: [] }); rej.push(false); } catch (e) { rej.push(true); } });
      let okLog = true; try { validateBackup({ cfg: { freqLog: [{ dk: '1970-01-01', freq: 3 }, { dk: '2026-10-05', freq: 5 }] }, history: [] }); } catch (e) { okLog = false; }
      check('F20: validateBackup accepts a good freqLog and rejects malformed ones', [rej, okLog], [[true, true, true, true], true]);
      [CFG.freq, CFG.freqLog, ST.history, ST.badges, CFG.restDays] = keep;
    }
    // F5: a beginner's suggested split follows the days they pick (2-3 Full Body, 4 Upper/Lower, 5+ unchanged).
    {
      const keep = [OB.exp, OB.freq, OB.split];
      const pick = (exp) => { OB.exp = exp; return [2, 3, 4, 5, 6, 7].map((v) => { setFreq(v); return OB.split; }); };
      check('F5: a beginner gets Full Body on 2-3 days, Upper/Lower on 4, the Bro split on 5+', pick('beginner'), ['fb', 'fb', 'ul', 'bro', 'bro', 'bro']);
      check('F5: other experience levels keep the days-per-week suggestion', pick('intermediate').slice(0, 5), ['ul', 'fb', 'ul', 'pplul', 'bro']);
      OB.exp = 'beginner'; setFreq(3);
      check('F5: the beginner suggestion text names the split and the twice-a-week reason', /Full Body/.test(gid('ob-split-suggest').textContent) && /twice a week/.test(gid('ob-split-suggest').textContent), true);
      const ppl = SPLITS.find((x) => x.id === 'ppl');
      check('F5: a Push / Pull / Legs split exists, with every day resolving to exercises', !!ppl && JSON.stringify(ppl.days) === '["push","pull","legs"]' && ppl.days.every((d) => getEffectiveDayExercises(d).length > 0), true);
      [OB.exp, OB.freq, OB.split] = keep;
    }
    // F15: the app is dark-only, so Settings must not advertise a dark mode in any language.
    check('F15: menu_prefs_sub never mentions dark mode', ['en', 'ja', 'ko'].map(l => /dark mode|ダークモード|다크 모드/i.test(STRINGS[l].menu_prefs_sub)), [false, false, false]);
    // F7: Home's "Last:" is the newest session by dk, shown with fmtDk(), not the last array entry.
    {
      const keepH = ST.history, keepSetup = CFG.setup, keepLang = CFG.lang;
      ST.history = [{ day: 'push', dayName: 'Push', dk: '2026-10-10', date: '10/10/2026', exercises: [{ name: 'Barbell bench press', sets: [] }] }, { day: 'push', dayName: 'Push', dk: '2026-09-01', date: '9/1/2026', exercises: [{ name: 'Barbell bench press', sets: [] }] }];
      CFG.setup = true; CFG.lang = 'en';
      check('F7: the newest session by dk wins when history is out of order', [lastSession('push').dk, lastSession().dk, lastSession('pull')], ['2026-10-10', '2026-10-10', null]);
      refreshHome();
      const homeText = document.getElementById('s-home').textContent;
      check('F7: Home "Last:" shows the newest date, formatted with fmtDk()', [homeText.includes('Last: ' + fmtDk('2026-10-10')), homeText.includes(fmtDk('2026-09-01')), homeText.includes('10/10/2026')], [true, false, false]);
      CFG.lang = 'ja'; refreshHome();
      check('F7: in Japanese the date is not the stored en-PH string', !document.getElementById('s-home').textContent.includes('10/10/2026') && document.getElementById('s-home').textContent.includes(fmtDk('2026-10-10')), true);
      ST.history = keepH; CFG.setup = keepSetup; CFG.lang = keepLang;
    }
    check('kettlebell exercises: every one has an image flag, tips and instructions in en/ja/ko',
      Object.values(EXPOOL).filter(e => /^Kettlebell /.test(e.name) && !(e.webp && EX_TIPS[e.name] && EX_TIPS_JA[e.name] && EX_TIPS_KO[e.name] && EX_INSTRUCTIONS[e.name] && EX_INSTRUCTIONS_JA[e.name] && EX_INSTRUCTIONS_KO[e.name] && EX_NAMES_JA[e.name] && EX_NAMES_KO[e.name])).map(e => e.name), []);
    ST.history = [];
    CFG.keyLifts = { lat: { w: 60, r: 8 } };
    check('cable sync: onboarding lat pulldown seeds cable pulls only',
      [getAIEstimatedWeight(cableRow) >= 40, getAIEstimatedWeight(dbRow)], [true, dbRowFallback]);
    CFG.keyLifts = {};
    ST.history = [sess(lift('Barbell curl', 60, 8, 'hard')), sess(lift('Cable bar curl', 10, 10, 'good'))];
    check('cable sync: cable lifts never get a sync chip (ballpark only)', syncSuggest(cableCurl, 10, 10), null);
    check('cable sync: fallback still used with no related data', cableCurlFallback > 0, true);

    // Upper-body bodyweight moves count as sources: load = share of body
    // weight (at that session's date) + added weight, or − assistance.
    const pulldown = EXPOOL['Machine pulldown'], goblet = EXPOOL['Dumbbell goblet squat'];
    ST.history = [];
    ST.bw = [{ dk: '2026-01-01', w: 80 }]; CFG.bw = 80;
    const gobletFallback = getAIEstimatedWeight(goblet);
    ST.history = [sess(lift('Push-up', 0, 15, 'good'))];
    const pu80 = getAIEstimatedWeight(dbPress);
    check('bodyweight sync: 15 push-ups at 80kg body weight → first DB press 15–25kg, from Push-ups',
      pu80 >= 15 && pu80 <= 25 && liftEstimate(dbPress, 10).src === 'Push-up', true);
    ST.bw = [{ dk: '2026-01-01', w: 110 }];
    check('bodyweight sync: a heavier lifter doing the same push-ups gets a heavier estimate', getAIEstimatedWeight(dbPress) > pu80, true);
    ST.bw = [{ dk: '2026-01-01', w: 80 }];
    ST.history = [sess(lift('Pull-ups', 0, 8, 'hard'))];
    const pull = getAIEstimatedWeight(pulldown);
    check('bodyweight sync: 8 pull-ups at 80kg → lat pulldown estimated from them (40–50kg)', pull >= 40 && pull <= 50 && liftEstimate(pulldown, 10).src === 'Pull-ups', true);
    ST.history = [sess(lift('Pull-ups', 10, 8, 'hard'))];
    check('bodyweight sync: added weight on pull-ups raises the estimate', getAIEstimatedWeight(pulldown) > pull, true);
    ST.history = [sess(lift('Machine assisted pull-up', 30, 8, 'hard'))];
    check('bodyweight sync: assisted pull-ups subtract the assistance', getAIEstimatedWeight(pulldown) < pull, true);
    ST.history = [{ dk: '2026-03-01', date: 'd', exercises: [lift('Push-up', 0, 15, 'good')] }];
    ST.bw = [{ dk: '2026-01-01', w: 60 }, { dk: '2026-06-01', w: 110 }];
    const atDate = liftStrength('Push-up').e;
    ST.bw = [{ dk: '2026-01-01', w: 60 }];
    check('bodyweight sync: uses the weigh-in at the session date, not today\'s', Math.abs(liftStrength('Push-up').e - atDate) < 1e-9, true);
    ST.bw = [{ dk: '2026-01-01', w: 80 }];
    ST.history = [sess(lift('Bodyweight squat', 0, 20, 'easy'))];
    check('bodyweight sync: lower-body bodyweight moves don\'t feed barbell/dumbbell estimates', getAIEstimatedWeight(goblet), gobletFallback);

    // ── Smith machine: one shared bar, so Smith lifts convert between each
    // other with high confidence and to/from free weights with medium.
    ST.bw = []; CFG.bw = 75;
    const smithInc = EXPOOL['Smith machine incline bench press'];
    ST.history = [sess(lift('Barbell bench press', 80, 8, 'hard'))];
    const smFromBar = liftEstimate(smithInc, 10);
    check('smith sync: barbell bench estimates a first Smith incline press', !!smFromBar && smFromBar.src === 'Barbell bench press' && getAIEstimatedWeight(smithInc) >= 40, true);
    ST.history = [sess(lift('Smith machine bench press', 80, 8, 'hard'))];
    check('smith sync: Smith bench → Smith incline is more confident than barbell → Smith incline', liftEstimate(smithInc, 10).e > smFromBar.e, true);

    // ── Default weights scale with body weight when nothing related is logged
    // (strength ∝ body mass^0.67, clamped to 0.75–1.25×).
    ST.history = [];
    CFG.bw = 75; const fb75 = getAIEstimatedWeight(dbPress);
    CFG.bw = 100; const fb100 = getAIEstimatedWeight(dbPress);
    CFG.bw = 55; const fb55 = getAIEstimatedWeight(dbPress);
    CFG.bw = 250; const fb250 = getAIEstimatedWeight(dbPress);
    check('bw scaling: heavier → higher default, lighter → lower, reference weight unchanged', [fb75, fb100 > fb75, fb55 < fb75], [15, true, true]);
    check('bw scaling: clamped at 1.25× for outlier body weights (20, not the unclamped ~29)', fb250, 20);
    CFG.bw = 75;

    // ── Sex-appropriate defaults for exercises swapped in from the pool.
    CFG.sex = 'female';
    check('pool: women get the women\'s program default for a swapped-in lift', poolEx('Dumbbell bench press').baseW, 10);
    check('pool: the shared EXPOOL entry is not mutated', EXPOOL['Dumbbell bench press'].baseW, 25);
    ST.editDay = 'push'; ST.editList = []; ST.swapIdx = null; pickSwapEx('Dumbbell bench press');
    check('pool: pickSwapEx uses the sex-appropriate default', ST.editList[0].baseW, 10);
    clearEditState(); CFG.sex = 'male';
    check('pool: men keep the men\'s default', poolEx('Dumbbell bench press').baseW, 25);

    // ── Rep-target change re-targets the carried weight via e1RM.
    const rowFull = EXPOOL['Barbell bent over row'];
    ST.history = [sess(lift('Barbell bent over row', 60, 10, 'hard'))];
    CFG.prefReps = 10; CFG.prefRepsChangedAt = null;
    check('rep carry: same reps → same weight', plannedFor(rowFull).w, 60);
    CFG.prefReps = 5; CFG.prefRepsChangedAt = tdk;
    const rc = plannedFor(rowFull);
    check('rep carry: 60kg×10 then a 5-rep target → ~68.5kg×5', [rc.r, rc.w >= 67 && rc.w <= 70], [5, true]);
    CFG.prefReps = 15;
    check('rep carry: a higher rep target lowers the weight', plannedFor(rowFull).w < 60, true);
    CFG.prefReps = 10; CFG.prefRepsChangedAt = null;

    // ── Long break → ease-back-in chip, never an automatic change.
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return dkey(x); };
    const oldSess = (d) => [{ dk: ago(d), date: 'd', exercises: [lift('Barbell bent over row', 100, 5, 'good')] }];
    ST.history = oldSess(14);
    check('break: 2 weeks off → no chip', breakSuggest(rowFull, 100), null);
    ST.history = oldSess(42);
    check('break: 6 weeks off → 10% lighter', breakSuggest(rowFull, 100), { newW: 90, weeks: 6 });
    ST.history = oldSess(70);
    check('break: 10 weeks off → 15% lighter', breakSuggest(rowFull, 100), { newW: 85, weeks: 10 });
    check('break: own history still sets the planned weight', plannedFor(rowFull).w, 100);
    // The break is for the body part, not the one lift: rows 6 weeks ago but
    // pulldowns (also back) last week means the back was never detrained.
    const backSess = (d, name) => ({ dk: ago(d), date: 'd', exercises: [lift(name, 50, 10, 'good')] });
    ST.history = [...oldSess(42), backSess(7, 'Machine pulldown')];
    check('break: same body part trained last week → no chip', breakSuggest(rowFull, 100), null);
    ST.history = [...oldSess(70), backSess(35, 'Machine pulldown')];
    check('break: weeks count from the body part\'s last session', breakSuggest(rowFull, 100), { newW: 90, weeks: 5 });
    ST.history = [...oldSess(42), backSess(7, 'Barbell bench press')];
    check('break: another body part trained recently doesn\'t count', breakSuggest(rowFull, 100), { newW: 90, weeks: 6 });
    ST.history = [...oldSess(42), { dk: ago(7), date: 'd', exercises: [{ name: 'Machine pulldown', exFeel: null, sets: [{ done: true, t: 'w', w: 20, r: 10 }, { done: false, t: 'x', w: 50, r: 10 }] }] }];
    check('break: warm-ups or unlogged sets on the body part don\'t count', breakSuggest(rowFull, 100), { newW: 90, weeks: 6 });

    // ── Unit switch converts every stored weight (it used to just relabel).
    CFG.unit = 'kg';
    ST.history = [sess(lift('Barbell bent over row', 100, 5, 'good'))]; recomputePRs();
    ST.bw = [{ dk: '2026-01-01', w: 80 }]; CFG.bw = 80; ST.mw = { 'Machine hack squat': 40 };
    CFG.gymDumbbells = [10, 20]; CFG.gymPlates = { 20: 1, 1.25: 1 }; CFG.keyLifts = { chest: { w: 100, r: 5 } };
    CFG.dayPlan = { push: { 'Barbell bent over row': { w: 50, r: 8 } } };
    openSettings(); setSettingUnit('lbs');
    check('units kg→lbs: history, PRs, weigh-ins, profile, machine base',
      [ST.history[0].exercises[0].sets[0].w, ST.prs['Barbell bent over row'].w, ST.bw[0].w, CFG.bw, ST.mw['Machine hack squat'], CFG.unit],
      [220.5, 220.5, 176.4, 176.4, 88.2, 'lbs']);
    check('units kg→lbs: gear maps to real sizes, baseline and day plan convert',
      [CFG.gymDumbbells, Object.keys(CFG.gymPlates).map(Number).sort((a, b) => a - b), CFG.keyLifts.chest.w, CFG.dayPlan.push['Barbell bent over row'].w],
      [[20, 45], [2.5, 45], 220.5, 110.2]);
    check('units kg→lbs: Settings body-weight field shows the converted value', gid('set-bw').value, '176.4');
    collectSettingsFields();
    check('units: leaving Settings after a switch does not log a bogus weigh-in', ST.bw.length, 1);
    setSettingUnit('kg');
    check('units lbs→kg: round-trips back', [ST.history[0].exercises[0].sets[0].w, ST.bw[0].w, CFG.unit], [100, 80, 'kg']);
    CFG.gymDumbbells = []; CFG.gymPlates = {}; CFG.keyLifts = {}; CFG.dayPlan = {}; ST.mw = {};

    // ── Body weight: one source of truth — the latest weigh-in by date.
    ST.bw = []; CFG.bw = 75;
    check('curBW: no weigh-ins → profile value', curBW(), 75);
    setWeighIn('2026-09-20', 72);
    check('curBW: a weigh-in updates the profile body weight', [curBW(), CFG.bw], [72, 72]);
    setWeighIn('2026-01-01', 90);
    check('curBW: an older backdated weigh-in does not override the latest', [curBW(), CFG.bw], [72, 72]);
    ST.bw = ST.bw.filter(e => e.dk !== '2026-09-20'); syncBW();
    check('curBW: deleting the latest weigh-in falls back to the previous one', CFG.bw, 90);
    openSettings();
    check('Settings shows the latest weigh-in, not the onboarding value', gid('set-bw').value, '90');
    gid('set-bw').value = '70'; collectSettingsFields();
    check('Settings body-weight edit logs today\'s weigh-in', [CFG.bw, ST.bw[ST.bw.length - 1].dk, ST.bw[ST.bw.length - 1].w], [70, tdk, 70]);

    // ══ GAINPATH MATH section: edge cases (Phase 2 safety net) ══
    // Every formula in the section, driven through the real functions with
    // controlled ST/CFG. `known(...)` records a bug found while writing these
    // (reported every run, doesn't fail it until the fix lands; see the
    // KNOWN BUGS list printed at the end).
    const known = (id, name, actual, expected) => {
      out.push({ name: `[${id}] ${name}`, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected, known: id });
    };
    {
      const hold = Object.values(EXPOOL).find(e => e.holdSecs).name, oldDel = CFG.deletedCustom;
      CFG.deletedCustom = [{ name: 'My old hold', holdSecs: true, custom: true }];
      const vol = (...names) => sessionVolume({ exercises: names.map(name => ({ name, sets: [{ done: true, t: 'x', w: 20, r: 60 }] })) });
      check('B12: a weighted hold adds no volume; a lift and an unknown name still do', [vol(hold), vol('My old hold'), vol('Barbell bench press'), vol('No such lift'), vol(hold, 'Barbell bench press')], [0, 0, 1200, 1200, 1200]);
      CFG.deletedCustom = oldDel;
    }
    {
      const h0 = ST.history, sel = gid('ch-sel'), met = gid('ch-metric'), m0 = met.value, hold = Object.values(EXPOOL).find(e => e.holdSecs).name;
      const draw = (name, metric, r) => {
        ST.history = [{ dk: tdk, exercises: [{ name, sets: [{ done: true, t: 'x', w: 20, r }] }] }];
        sel.innerHTML = '<option></option>'; sel.options[0].value = name; sel.value = name; met.value = metric;
        gid('ch-one').textContent = ''; try { drawChart(); } catch (e) { return String(e); }
        return gid('ch-one').textContent === t('ch_no_pts');
      };
      check('Climb chart: nothing to plot for this measure shows a message, not an error', [draw('Barbell bench press', 'e', 20), draw(hold, 'v', 60), draw('Barbell bench press', 'v', 8)], [true, true, false]);
      ST.history = h0; met.value = m0;
    }
    // F16 (open, needs approval): Epley overstates a single and is unreliable at high reps. Proposal only:
    // r===1 -> w, and mark or ignore r>12 in charts and PRs (see docs/audits/2026-10-27/F16-e1rm-proposal.md).
    check('F16: e1rm of a single is the weight lifted', [e1rm(100, 1), e1rm(102.5, 1)], [100, 102.5]);
    check('F16: sets of 12 reps or fewer keep the Epley estimate; above 12 there is none', [e1rm(80, 8), e1rm(100, 12), e1rm(100, 13), e1rm(60, 20)], [101.5, 140, 0, 0]);
    const M = {
      dbPress: EXPOOL['Dumbbell bench press'], bench: EXPOOL['Barbell bench press'], row: EXPOOL['Barbell bent over row'],
      plank: EXPOOL['Forearm plank'], pushups: EXPOOL['Push-up'], pullups: EXPOOL['Pull-ups'], farmers: EXPOOL['Dumbbell farmer walk'], latpd: EXPOOL['Machine pulldown']
    };
    const reset = () => {
      CFG.unit = 'kg'; CFG.sex = 'male'; CFG.bw = 75; CFG.exp = 'intermediate'; CFG.prefReps = 10; CFG.prefRepsChangedAt = null;
      CFG.setStyle = 'straight'; CFG.keyLifts = {}; CFG.gymDumbbells = []; CFG.gymPlates = {}; CFG.syncDismiss = {};
      CFG.dayPlan = {}; CFG.customExercises = []; CFG.dumbbellMax = null; ST.history = []; ST.bw = []; ST.mw = {};
    };
    const one = (name, w, r, exFeel, dk) => ({ dk: dk || tdk, date: 'd', exercises: [{ name, exFeel, sets: [{ done: true, t: 'x', w, r }] }] });

    // ── Zero / missing history: every formula degrades to "no opinion".
    reset();
    check('math/no history: getSavedWeight & getSavedReps are undefined', [getSavedWeight('Barbell bent over row'), getSavedReps('Barbell bent over row')], [undefined, undefined]);
    check('math/no history: carriedWeight is undefined (caller falls back to the estimate)', carriedWeight(M.row), undefined);
    check('math/no history: suggestWeight, breakSuggest, syncSuggest all null', [suggestWeight(M.row, 60), breakSuggest(M.row, 60), syncSuggest(M.dbPress, 20, 10)], [null, null, null]);
    check('math/no history: liftStrength and liftEstimate null', [liftStrength('Barbell bent over row'), liftEstimate(M.dbPress, 10)], [null, null]);
    check('math/no history: estimate = baseW × intermediate 0.6 × bwScale 1', getAIEstimatedWeight(M.row), 30);
    ST.history = [{ date: 'd', exercises: [{ name: 'Barbell bent over row', exFeel: 'good', sets: [{ done: true, t: 'x', w: 100, r: 5 }] }] }];
    check('math/legacy session without dk: breakSuggest stays silent instead of guessing', breakSuggest(M.row, 100), null);
    ST.history = [{ dk: tdk, date: 'd', exercises: [{ name: 'Barbell bent over row', exFeel: 'good', sets: [{ done: false, t: 'x', w: 100, r: 5 }, { done: true, t: 'w', w: 50, r: 10 }] }] }];
    check('math/only warm-ups or unfinished sets logged: counts as no history', [getSavedWeight('Barbell bent over row'), suggestWeight(M.row, 60), liftStrength('Barbell bent over row')], [undefined, null, null]);

    // ── Missing / bad profile values never produce NaN.
    reset();
    for (const bw of [0, undefined, null, NaN, -5]) {
      CFG.bw = bw;
      check(`math/body weight ${String(bw)}: bwScale is neutral and the estimate is a number`, [bwScale(), getAIEstimatedWeight(M.dbPress)], [1, 15]);
    }
    reset(); CFG.exp = 'unknown-level';
    check('math/unknown experience level → intermediate multiplier', getAIEstimatedWeight(M.row), 30);
    CFG.exp = 'beginner'; const begRow = getAIEstimatedWeight(M.row); CFG.exp = 'advanced';
    check('math/experience ordering: beginner < intermediate < advanced', [begRow, 30, getAIEstimatedWeight(M.row)], [20, 30, 40]);

    // ── Very light and very heavy lifters.
    reset();
    ST.history = [one('Barbell bench press', 20, 5, 'max')];
    const lightEst = getAIEstimatedWeight(M.dbPress);
    ST.history = [one('Barbell bench press', 220, 5, 'easy')];
    const heavyEst = getAIEstimatedWeight(M.dbPress);
    check('math/light lifter (20kg×5 bench to failure) → small but non-zero DB press, on a 2.5 step', [lightEst > 0 && lightEst <= 10, lightEst % 2.5], [true, 0]);
    check('math/heavy lifter (220kg×5 bench) → DB press 50–75kg per hand', heavyEst >= 50 && heavyEst <= 75, true);
    check('math/stabCurve: dumbbell share shrinks as strength rises', stabCurve(300, 'b', 'd') < stabCurve(60, 'b', 'd'), true);
    check('math/stabCurve: same equipment or cable → no correction', [stabCurve(100, 'b', 'b'), stabCurve(100, 'b', 'c')], [1, 1]);
    CFG.bw = 40; const bwLight = bwScale(); CFG.bw = 200; const bwHeavy = bwScale();
    check('math/bwScale clamps to 0.75–1.25× for extreme body weights', [bwLight, bwHeavy], [0.75, 1.25]);
    reset();
    ST.history = [one('Barbell bent over row', 60, 30, 'good')]; CFG.prefReps = 1; CFG.prefRepsChangedAt = tdk;
    check('math/rep re-target caps logged reps at 15 (60×30 → 1-rep target is 87, not 116)', carriedWeight(M.row), 87);

    // ── Women's defaults.
    reset(); CFG.sex = 'female'; CFG.bw = 60;
    check('math/women: pool default 10kg, estimate = 10 × 0.6 at the 60kg reference', [poolEx('Dumbbell bench press').baseW, getAIEstimatedWeight(poolEx('Dumbbell bench press'))], [10, 6]);
    CFG.bw = 75;
    check('math/women: bwScale uses exponent 0.5 against a 60kg reference', Math.round(bwScale() * 1000) / 1000, Math.round(Math.pow(75 / 60, 0.5) * 1000) / 1000);
    CFG.sex = 'male';
    check('math/men: bwScale uses exponent 0.55 against a 75kg reference', bwScale(), 1);

    // ── Bodyweight-only users.
    reset();
    ST.history = [{ dk: tdk, date: 'd', exercises: [
      { name: 'Push-up', exFeel: 'good', sets: [{ done: true, t: 'x', w: 0, r: 20 }] },
      { name: 'Forearm plank', exFeel: 'good', sets: [{ done: true, t: 'x', w: 0, r: 60 }] }] }];
    check('math/bodyweight-only: push-ups plan 0kg and get no weight suggestion', [plannedFor(M.pushups).w, suggestWeight(M.pushups, 0), breakSuggest(M.pushups, 0)], [0, null, null]);
    check('math/bodyweight-only: timed holds plan 0kg and are never snapped to gear', [plannedFor(M.plank).w, roundToGymWeight(M.plank, 7, 'up')], [0, 7]);
    check('math/bodyweight-only: push-ups still seed a first DB press', liftEstimate(M.dbPress, 10).src, 'Push-up');
    check('math/bodyweight moves are sources only (never estimated themselves)', liftEstimate(M.pullups, 10), null);

    // ── RIR progression in lbs.
    reset(); CFG.unit = 'lbs';
    ST.history = [one('Barbell bent over row', 135, 8, 'easy')];
    check('math/lbs: 5+ reps left on a back lift → +10 lb', suggestWeight(M.row, 135), { feel: 'easy', delta: 10, newW: 145 });
    ST.history = [one('Barbell bent over row', 135, 8, 'good')];
    check('math/lbs: 3–4 reps left → +5 lb', suggestWeight(M.row, 135), { feel: 'good', delta: 5, newW: 140 });
    check('math/lbs: estimates snap to a 5 lb step when no gear is set', snapEstimate(M.dbPress, 33), 35);
    CFG.bw = 165.3465;
    check('math/lbs: bwScale reference is 75kg expressed in lb', Math.round(bwScale() * 1e6) / 1e6, 1);
    ST.history = [one('Barbell bent over row', 225, 5, 'good', ago(42))];
    check('math/lbs: 6 weeks off → 10% lighter, snapped to 0.5', breakSuggest(M.row, 225), { newW: 202.5, weeks: 6 });

    // ── Gear snapping with an inventory.
    reset(); CFG.gymPlates = { 20: 1, 10: 1, 5: 1, 2.5: 1 };
    check('math/plates: 61kg barbell rounds up to the next loadable total (65)', roundToGymWeight(M.bench, 61, 'up'), 65);
    check('math/plates: 61kg rounds down to 60', roundToGymWeight(M.bench, 61, 'down'), 60);
    check('math/plates: below the bar weight is returned unchanged', roundToGymWeight(M.bench, 15, 'up'), 15);
    check('math/calcPlates: 32.5 per side with 20/10/2.5 plates', calcPlates(32.5), { counts: [{ d: 20, n: 1 }, { d: 10, n: 1 }, { d: 2.5, n: 1 }], remaining: 0 });

    // ── kg ↔ lbs round trips. Rounding rule today: every converted weight is
    // rounded to 0.1 in the new unit; owned plates/dumbbells map to the
    // nearest real size in the new unit.
    const seedUnits = (unit, w, bw, gear) => {
      reset(); CFG.unit = unit;
      ST.history = [{ dk: '2026-01-01', date: 'd', exercises: [{ name: 'Barbell bent over row', plannedW: w, sets: [{ done: true, t: 'x', w, r: 5 }] }] }];
      ST.bw = [{ dk: '2026-01-01', w: bw }]; CFG.bw = bw; ST.mw = { 'Machine hack squat': w };
      CFG.keyLifts = { chest: { w, r: 5 } }; CFG.dayPlan = { push: { 'Barbell bent over row': { w, r: 8 } } };
      CFG.customExercises = [{ name: 'Custom', baseW: w }]; CFG.syncDismiss = { 'Barbell bent over row': w }; CFG.dumbbellMax = w;
      CFG.gymDumbbells = gear.db.slice(); CFG.gymPlates = {}; gear.pl.forEach(p => { CFG.gymPlates[p] = 1; });
    };
    const unitSnap = () => ({
      history: ST.history[0].exercises[0].sets[0].w, plannedW: ST.history[0].exercises[0].plannedW, weighIn: ST.bw[0].w, profileBw: CFG.bw,
      machineBase: ST.mw['Machine hack squat'], keyLift: CFG.keyLifts.chest.w, dayPlan: CFG.dayPlan.push['Barbell bent over row'].w,
      customBaseW: CFG.customExercises[0].baseW, syncDismiss: CFG.syncDismiss['Barbell bent over row'], dumbbellMax: CFG.dumbbellMax
    });
    const gearSnap = () => ({ dumbbells: CFG.gymDumbbells.slice(), plates: Object.keys(CFG.gymPlates).map(Number).sort((a, b) => a - b) });
    const roundTrip = (u, v, n) => { for (let i = 0; i < (n || 1); i++) { convertUnitData(u, v); convertUnitData(v, u); } };
    const noGear = { db: [], pl: [] };
    for (const w of [100, 62.5, 57.5, 77.3, 140, 250]) {
      seedUnits('kg', w, 80, noGear); const a = unitSnap(); roundTrip('kg', 'lbs');
      check(`math/units: kg ${w} → lbs → kg returns every stored weight exactly`, unitSnap(), a);
    }
    seedUnits('kg', 100, 80, noGear); convertUnitData('kg', 'lbs');
    check('math/units: kg→lbs converts at 2.20462, rounded to 0.1', [unitSnap().history, unitSnap().weighIn], [220.5, 176.4]);
    check('math/units: converting to the same unit is a no-op', [convertUnitData('lbs', 'lbs'), CFG.unit], [false, 'lbs']);
    seedUnits('kg', 100, 80, noGear); roundTrip('kg', 'lbs'); const once = unitSnap(); roundTrip('kg', 'lbs', 10);
    check('math/units: after one round trip, ten more change nothing (no cumulative drift)', unitSnap(), once);
    seedUnits('lbs', 225, 165, noGear); roundTrip('lbs', 'kg'); const onceL = unitSnap(); roundTrip('lbs', 'kg', 10);
    check('math/units: lbs values settle after one round trip (no cumulative drift)', unitSnap(), onceL);

    for (const w of [225, 135, 70, 137.5]) {
      seedUnits('lbs', w, 165, noGear); const a = unitSnap(); roundTrip('lbs', 'kg');
      check(`math/units: lbs ${w} → kg → lbs returns every stored weight exactly`, unitSnap(), a);
    }
    seedUnits('kg', 1.25, 80, noGear); const a125 = unitSnap(); convertUnitData('kg', 'lbs');
    check('math/units: 1.25kg shows as 2.8 lb after a switch', unitSnap().history, 2.8);
    convertUnitData('lbs', 'kg');
    check('math/units: a 2-decimal kg value (1.25) survives kg → lbs → kg', unitSnap(), a125);
    seedUnits('kg', 100, 80, { db: DUMBBELLS.kg, pl: PLATES.kg }); const gk = gearSnap(); roundTrip('kg', 'lbs', 5);
    check('math/units: a full kg dumbbell rack + plate set survives five kg ↔ lbs round trips', gearSnap(), gk);
    seedUnits('lbs', 225, 165, { db: DUMBBELLS.lbs, pl: PLATES.lbs }); const gl = gearSnap(); roundTrip('lbs', 'kg', 5);
    check('math/units: a full lbs rack survives five lbs ↔ kg round trips', gearSnap(), gl);
    seedUnits('lbs', 225, 165, noGear); convertUnitData('lbs', 'kg');
    ST.history[0].exercises[0].sets[0].w = 105; convertUnitData('kg', 'lbs');
    check('math/units: a weight edited after the switch converts fresh; untouched ones restore', [unitSnap().history, unitSnap().weighIn, unitSnap().keyLift], [231.5, 165, 225]);
    seedUnits('lbs', 225, 165, { db: [20, 25], pl: [] }); convertUnitData('lbs', 'kg');
    CFG.gymDumbbells.push(20); CFG.gymDumbbells = [...new Set(CFG.gymDumbbells)].sort((a, b) => a - b); convertUnitData('kg', 'lbs');
    check('math/units: gear added after the switch converts fresh; original sizes restore', gearSnap().dumbbells, [20, 25, 45]);
    seedUnits('lbs', 225, 165, noGear); ST.history[0].exercises[0].sets.push({ done: true, t: 'x', w: 225.1, r: 3 });
    convertUnitData('lbs', 'kg');
    check('math/units: two originals sharing one converted value (225, 225.1 → 102.1) are not memoised',
      [ST.history[0].exercises[0].sets.map(x => x.w), CFG.unitMemo.w['102.1']], [[102.1, 102.1], null]);
    convertUnitData('kg', 'lbs');
    check('math/units: … so both convert fresh on the way back (no wrong restore)', ST.history[0].exercises[0].sets.map(x => x.w), [225.1, 225.1]);
    seedUnits('kg', 100, 80, noGear); convertUnitData('kg', 'lbs');
    check('math/units: the memo records the direction of the last switch', [CFG.unitMemo.from, CFG.unitMemo.to, CFG.unitMemo.w['220.5']], ['kg', 'lbs', 100]);

    // ── lbs users: built-in defaults are kg numbers, converted on use.
    reset(); CFG.unit = 'lbs'; CFG.bw = 165;
    check('math/lbs defaults: built-in 60kg bench default → 130 lb; 25kg DB press → 55 lb', [defaultW(M.bench), defaultW(M.dbPress)], [130, 55]);
    check('math/lbs defaults: first-time bench estimate is ~36kg in lb (80), not 36', getAIEstimatedWeight(M.bench), 80);
    check('math/lbs defaults: first-time DB press estimate lands on a real lb dumbbell', getAIEstimatedWeight(M.dbPress), 35);
    CFG.startingWeights = 'default';
    check('math/lbs defaults: "program defaults" setting also converts', plannedFor(M.bench).w, 130);
    CFG.startingWeights = 'ai';
    check('math/lbs defaults: custom exercises keep their own (already lb) default', defaultW({ name: 'Mine', baseW: 60, custom: true }), 60);
    CFG.unit = 'kg';
    check('math/kg defaults: unchanged for kg users', [defaultW(M.bench), defaultW(M.dbPress)], [60, 25]);

    // ── Deload floor and fallback snapping.
    reset();
    ST.history = [one('Barbell bent over row', 2.5, 8, 'max'), one('Barbell bent over row', 2.5, 8, 'max')];
    check('math/deload: two failures at the lightest weight → hold, never a 0kg proposal', suggestWeight(M.row, 2.5), null);
    ST.history = [one('Barbell bent over row', 50, 8, 'max'), one('Barbell bent over row', 50, 8, 'max')];
    check('math/deload: two failures at 50kg still deload normally', suggestWeight(M.row, 50), { feel: 'max', delta: -5, newW: 45 });
    reset();
    check('math/fallback: farmers carry lands on a real dumbbell (15), bench on a 2.5 step (35)', [getAIEstimatedWeight(M.farmers), getAIEstimatedWeight(M.bench)], [15, 35]);
    CFG.sex = 'female'; CFG.bw = 60;
    check('math/fallback: small dumbbells keep 1kg resolution (women DB press 6kg)', getAIEstimatedWeight(poolEx('Dumbbell bench press')), 6);
    reset();

    // ── Deload sessions, pyramid carry, dumbbell steps (fixed 2026-10-01).
    // A deload session is tagged deload:true per exercise when logged
    // and skipped by carry-over, progression and the stall check.
    const dl = (w, exFeel) => { const s = one('Barbell bent over row', w, 5, exFeel); s.exercises[0].deload = true; return s; };
    ST.sd = [{ ex: M.row, deload: true, exFeel: 'easy', sets: [{ done: true, t: 'x', w: 70, r: 5 }] }, { ex: M.latpd, exFeel: 'good', sets: [{ done: true, t: 'x', w: 50, r: 10 }] }];
    ST.day = 'pull'; ST.es = 0;
    const rec = buildRec();
    check('deload: the logged session tags deloaded exercises only', [rec.exercises[0].deload, rec.exercises[1].deload], [true, undefined]);
    ST.sd = []; ST.day = null;
    ST.history = [one('Barbell bent over row', 100, 5, 'good'), dl(70, 'easy')];
    check('deload: the next session starts back at the pre-deload weight', plannedFor(M.row).w, 100);
    check('deload: the easy deload rating doesn\'t drive the next suggestion', suggestWeight(M.row, 100), { feel: 'good', delta: 2.5, newW: 102.5 });
    ST.history = [dl(70, 'easy')];
    check('deload: only a deload logged → it is still the carried weight', plannedFor(M.row).w, 70);
    CFG.deloadActive = false; CFG.deloadDismissedAtLen = 0;
    ST.history = [one('Barbell bent over row', 100, 5, 'good'), dl(70, 'easy'), one('Barbell bent over row', 100, 5, 'good')];
    check('deload: a deload session isn\'t counted as a strength stall', checkDeload(), false);
    ST.history = [one('Barbell bent over row', 100, 5, 'hard'), one('Barbell bent over row', 100, 5, 'hard'), one('Barbell bent over row', 100, 5, 'hard')];
    check('stall: holding the same weight (as the 1–2 RIR rule says) isn\'t a stall', checkDeload(), false);
    ST.history = [one('Barbell bent over row', 100, 5, 'hard'), one('Barbell bent over row', 100, 5, 'hard'), one('Barbell bent over row', 97.5, 5, 'hard')];
    check('stall: a drop below the first of three sessions still is', checkDeload(), true);
    // Pyramid climbs one increment per set; the base set is what carries over.
    CFG.setStyle = 'pyramid';
    ST.history = [{ dk: tdk, date: 'd', exercises: [{ name: 'Barbell bent over row', exFeel: 'hard', sets: [100, 105, 110].map((w, i) => ({ done: true, t: 'x', w, r: 12 - 2 * i })) }] }];
    check('pyramid: next session starts at the same base (100), not last top set', plannedFor(M.row).w, 100);
    reset();
    ST.history = [one('Dumbbell forward lunge', 20, 10, 'easy')];
    check('steps: dumbbell lunge 5+ reps left → +2.5kg a hand like other dumbbell lifts', suggestWeight(EXPOOL['Dumbbell forward lunge'], 20), { feel: 'easy', delta: 2.5, newW: 22.5 });
    ST.history = [one('Barbell bent over row', 100, 5, 'easy')];
    check('steps: barbell back lifts keep the 5kg step', suggestWeight(M.row, 100), { feel: 'easy', delta: 5, newW: 105 });
    reset();

    ST.history = savedHist;

    return out;
  });

  // ── Entered sets, deload, custom days, parked sessions, skipped exercises (2.16.0).
  // Anything the user typed or logged must survive a mid-workout edit and the machine
  // prompt; a requested deload is used up only by a saved session.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), exercises });
    const lift = (name, w, r = 10, exFeel = 'good') => ({ name, exFeel, sets: [{ done: true, t: 'x', w, r }] });
    const reset = () => {
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.history = []; ST.prs = {}; ST.mw = {}; ST.bw = [];
      Object.assign(CFG, { unit: 'kg', warmup: false, prefReps: 10, setStyle: 'straight', deloadActive: false, deloadDk: null, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, keyLifts: {}, gymPlates: {}, gymDumbbells: [], customExercises: [] });
      clearInProgress(); localStorage.removeItem('gp_done');
    };
    const db = EXPOOL['Dumbbell bench press'], fly = EXPOOL['Dumbbell chest fly'], mach = EXPOOL['Machine chest press'];
    const weights = () => ST.sd.map((i) => i.sets.map((s) => s.w));
    const history = () => { ST.history = [sess(2, lift(db.name, 20), lift(fly.name, 10))]; };
    const asNumbers = (a) => a.map((x) => x[0]);

    for (const [label, leave] of [['Save', commitDayEdit], ['Back', closeDayEdit]]) {
      reset(); history(); startDay('push', [db, fly]); updSet(0, 27.5); openMidWorkoutEdit(); leave();
      check(`mid-workout edit (${label}): a typed, unlogged weight is kept`, asNumbers(weights()), [27.5, 10]);
    }
    reset(); history(); startDay('push', [db, fly]); ST.sd[0].sets[1].done = true; ST.sd[0].sets[1].w = 25; openMidWorkoutEdit(); commitDayEdit();
    check('mid-workout edit: a set logged out of order stays logged', [ST.sd[0].sets[1].done, ST.sd[0].sets[1].w], [true, 25]);
    reset(); history(); startDay('push', [db, fly]); stepWeight(0, 2.5); const stepped = ST.sd[0].sets[0].w; openMidWorkoutEdit(); commitDayEdit();
    check('mid-workout edit: a stepped weight is kept', ST.sd[0].sets[0].w, stepped);
    reset(); history(); startDay('push', [db, fly]); applySuggest(30); openMidWorkoutEdit(); commitDayEdit();
    check('mid-workout edit: an applied suggestion is kept', ST.sd[0].sets[0].w, 30);
    reset(); history(); startDay('push', [db, db]); ST.exi = 1; updSet(0, 32.5); ST.exi = 0; updSet(0, 27.5); openMidWorkoutEdit(); commitDayEdit();
    check('mid-workout edit: the same exercise twice keeps each one\'s weight', asNumbers(weights()), [27.5, 32.5]);
    reset(); history(); startDay('push', [db, fly]); openMidWorkoutEdit(); updPlannedEx(1, 'w', 12.5); commitDayEdit();
    check('mid-workout edit: a new planned weight still applies to an untouched exercise', ST.sd[1].sets[0].w, 12.5);

    reset(); history(); CFG.deloadActive = true; startDay('push', [db, fly]); openMidWorkoutEdit(); commitDayEdit();
    check('deload: survives a mid-workout edit', [ST.sd[0].sets[0].w, ST.sd[0].deload], [17.5, true]);
    reset(); ST.history = [sess(2, lift(db.name, 20), lift(fly.name, 10))]; CFG.deloadActive = true; startDay('push', [db]); openMidWorkoutEdit(); ST.editList.push(fly); commitDayEdit();
    check('deload: an exercise added during a deload session is lightened too', [ST.sd[1].sets[0].w, ST.sd[1].deload], [9, true]);
    reset(); ST.history = [sess(2, lift(mach.name, 60))]; CFG.deloadActive = true; startDay('push', [mach]); gid('mw-inp').value = '10'; saveMW(false);
    check('deload: survives the machine base-weight prompt', [ST.sd[0].sets[0].w, ST.sd[0].deload], [52.5, true]);
    reset(); history(); CFG.deloadActive = true; startDay('push', [db]); doCancelWorkout();
    check('deload: cancelling the workout does not use it up', !!CFG.deloadActive, true);
    reset(); history(); CFG.deloadActive = true; startDay('push', [db]); dset(0); skip(); finishWo(); submitFeel('good');
    check('deload: a saved session dates it to today', CFG.deloadDk, dkey(new Date()));

    reset(); const own = { name: 'My own press', mg: 'chest', custom: true, equip: 'other', baseW: 20 };
    CFG.customExercises = [own]; mergeCustomExercises(); CFG.customDays = { push: [db.name, own.name] };
    const realConfirm = window.confirm; window.confirm = () => true; deleteCustomExercise(own.name); window.confirm = realConfirm;
    check('custom: deleting an exercise keeps the rest of the customised day', getEffectiveDayExercises('push').map((e) => e.name), [db.name]);
    openDayEdit('push'); closeDayEdit();
    check('custom: opening and closing the day editor afterwards keeps it too', [CFG.customDays.push && getEffectiveDayExercises('push').map((e) => e.name), ST.editDay], [[db.name], null]);
    CFG.customDays = { push: [db.name, 'Gone exercise', fly.name] }; CFG.dayLinks = { push: [false, false, false] };
    openDayEdit('push'); closeDayEdit();
    check('custom: a missing name never brings back the default day', getEffectiveDayExercises('push').map((e) => e.name), [db.name, fly.name]);

    reset(); ST.history = [sess(7, lift(db.name, 20))]; startDay('push', [db]); dset(0); skip(); finishWo();
    check('units: the pending record says which unit it was logged in', ST.pendingRec.unit, 'kg');
    submitFeel('good');
    check('units: the unit tag never enters history', ST.history.some((h) => 'unit' in h), false);
    reset(); ST.history = [sess(7, lift(db.name, 20))]; const parked = Object.assign(sess(1, lift(db.name, 80)), { cid: 4242, sets: 1, feel: 'good', dur: '1:00', mk: 'x', dayName: 'Push', unit: 'kg' });
    convertUnits('kg', 'lbs'); localStorage.setItem('gp_done', JSON.stringify(parked)); settlePendingDone();
    check('units: a workout parked before a unit switch is converted when it merges', [ST.history[1] && ST.history[1].exercises[0].sets[0].w, ST.history.some((h) => 'unit' in h)], [176.4, false]);

    reset(); ST.history = [sess(20, lift(db.name, 20)), sess(2, { name: db.name, sets: [{ done: false, t: 'x', w: 20, r: 10 }] })];
    check('skipped: a session with the exercise skipped does not hide its history', plannedFor(db).w, 20);

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); localStorage.removeItem('gp_done'); ss('home');
    return out;
  }));

  // ── Derived values refreshed on every event (2.16.0): PRs, badges, counters, order,
  // custom exercises, restore and warm-ups.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw, b: ST.badges || {} });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), feel: 'good', exercises });
    const lift = (name, w, r = 8, exFeel = 'good') => ({ name, exFeel, sets: [{ done: true, t: 'x', w, r }] });
    const bench = EXPOOL['Barbell bench press'];
    const reset = () => {
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.history = []; ST.prs = {}; ST.mw = {}; ST.bw = []; ST.badges = {};
      Object.assign(CFG, { unit: 'kg', warmup: false, prefReps: 10, setStyle: 'straight', deloadActive: false, deloadDk: null, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, customExercises: [], deletedCustom: [], restDays: [], restWeeks: [], freqLog: [], split: 'pplul' });
      clearInProgress(); localStorage.removeItem('gp_done');
    };
    const base = () => { reset(); ST.history = [sess(7, lift(bench.name, 80))]; recomputePRs(); recomputeBadges(); saveData(); };

    base(); startDay('push', [bench]); updSet(0, 200); dset(0); skip(); dset(0);
    check('PR: an unticked set leaves no PR behind', ST.prs[bench.name].w, 80);
    base(); startDay('push', [bench]); updSet(0, 200); dset(0); skip(); doCancelWorkout();
    check('PR: a cancelled workout leaves no PR behind', [ST.prs[bench.name].w, JSON.parse(localStorage.getItem('gp_p'))[bench.name].w], [80, 80]);
    base(); startDay('push', [bench]); updSet(0, 90); dset(0);
    check('PR: a new best is still announced during the workout', !!document.querySelector('#prt-w .pr-stamp'), true);
    skip(); finishWo(); submitFeel('good');
    check('PR: the summary lists the new PR and saves it', [ST.lastSummary.newPRs.map((p) => p.w), ST.prs[bench.name].w], [[90], 90]);
    reset(); const asst = EXPOOL['Hanging leg raise']; startDay('push', [asst]); ST.sd[0].sets[0].w = -20; dset(0);
    check('PR: a first assisted bodyweight set counts live, as the rebuild does', !!document.querySelector('#prt-w .pr-stamp'), true);
    base(); localStorage.setItem('gp_done', JSON.stringify(Object.assign(sess(1, lift(bench.name, 120, 5)), { cid: 777, sets: 1, dur: '1:00', mk: 'x', dayName: 'Push' }))); settlePendingDone();
    check('PR: a parked session updates PRs when it merges', ST.prs[bench.name].w, 120);

    reset(); CFG.freq = 2; const first = sess(8, lift(bench.name, 80)); ST.history = [first]; recomputeBadges();
    const monday = startOfWeek(ago(8)); const other = dkey(monday) === first.dk ? dkey(new Date(monday.getTime() + 864e5)) : dkey(monday);
    addRestDay(other); const added = !!ST.badges.perfect_week; removeRestDay(other);
    check('badges: adding and removing a rest day recompute them', [added, !!ST.badges.perfect_week], [true, false]);

    base(); ST.history = [1, 2, 3, 4, 5].map((i) => sess(30 - i, lift(bench.name, 80, 8, 'hard'))).map((h) => Object.assign(h, { feel: 'hard' }));
    CFG.exportedAtHistoryLen = 6; CFG.backupNudgeDismissedAtLen = 6; CFG.deloadDismissedAtLen = 6;
    const realConfirm = window.confirm; window.confirm = () => true; openSession(4); deleteSession(); window.confirm = realConfirm;
    check('counters: deleting a session never leaves them past the history length', [CFG.exportedAtHistoryLen, CFG.backupNudgeDismissedAtLen, CFG.deloadDismissedAtLen], [4, 4, 4]);

    reset(); ST.history = [Object.assign(sess(1, lift(bench.name, 80)), { day: 'pull' }), Object.assign(sess(30, lift(bench.name, 80)), { day: 'push' })];
    const days = getSplitDays();
    check('order: the next day follows the latest session by date', suggested(), days[(days.indexOf('pull') + 1) % days.length]);
    let started = null; const realStart = window.startDay; window.startDay = (d) => { started = d; }; repeatLastWorkout(); window.startDay = realStart;
    check('order: repeat last uses the latest session by date', started, 'pull');
    reset(); ST.history = [Object.assign(sess(1, lift(bench.name, 80)), { feel: 'good' }), ...[10, 11, 12].map((d) => Object.assign(sess(d, lift(bench.name, 80)), { feel: 'hard' }))]; CFG.deloadDismissedAtLen = 0;
    check('order: the deload check reads the latest sessions by date', checkDeload(), false);

    base(); CFG.warmup = true; CFG.wuSteps = 1; ST.history = [sess(7, lift(bench.name, 80, 10, 'easy'))]; startDay('push', [Object.assign({}, bench, { doWU: true })]); applySuggest(100);
    check('warm-up: Apply rebuilds the unticked warm-up from the new weight', ST.sd[0].sets.map((s) => s.t + s.w), ['w50', 'x100', 'x100', 'x100']);

    base(); ST.history = [sess(7, lift(bench.name, 80, 10, 'easy'))]; startDay('push', [bench]); ST.sd[0].sets.forEach((s) => { s.m = true; }); applySuggest(100);
    check('apply: an explicit tap still moves unticked working sets that were typed', ST.sd[0].sets.map((s) => s.w), [100, 100, 100]);

    reset(); CFG.customExercises = [{ name: bench.name, mg: 'core', custom: true, equip: 'other', baseW: 0 }];
    check('custom: a same-named custom definition never overrides the built-in', exerciseMeta(bench.name).mg, 'chest');
    reset(); CFG.deletedCustom = [{ name: 'My own press', mg: 'chest', custom: true, equip: 'other', baseW: 20 }]; ST.history = [sess(60, lift(bench.name, 80)), sess(3, lift('My own press', 20))];
    check('custom: a deleted exercise still counts as training its body part', breakSuggest(bench, 80), null);

    reset(); CFG.deletedCustom = [{ name: 'My hang', mg: 'core', custom: true, equip: 'other', baseW: 0, holdSecs: true }]; ST.history = [sess(2, lift('My hang', 0, 60))]; recomputePRs(); recomputeBadges();
    openCustomEx(); gid('cex-name').value = 'My hang'; gid('cex-basew').value = '0'; ST.cexHold = false; saveCustomEx();
    check('custom: recreating a deleted name re-derives its records from the new definition', ST.prs['My hang'], undefined);
    delete EXPOOL['My hang']; CFG.customExercises = []; mergeCustomExercises();

    reset(); const pooled = () => Object.values(EXPOOL_BY_MG).flat().map((e) => e.name).sort(); const builtIns = pooled();
    CFG.customExercises = [{ name: 'Pool probe', mg: 'chest', custom: true, equip: 'other', baseW: 20 }]; mergeCustomExercises(); mergeCustomExercises();
    check('custom: rebuilding the pool adds each exercise once and keeps every built-in', pooled(), builtIns.concat('Pool probe').sort());
    CFG.customExercises = []; mergeCustomExercises();

    reset(); const plank = Object.values(EXPOOL).find((e) => e.holdSecs); startDay('push', [plank]); ST.sd[0].sets[0].w = 0; dset(0); skip(); finishWo(); submitFeel('good');
    check('PR: the summary words a hold as held time', gid('su-pr').textContent.includes(t('wk_held').replace('{t}', fmt(ST.prs[plank.name].r))), true);

    const own = { name: 'My own press', mg: 'chest', custom: true, equip: 'other', baseW: 20 };
    reset(); CFG.customExercises = [{ ...own }]; mergeCustomExercises(); ST.history = [sess(0, lift(own.name, 30))];
    const wk = dkey(startOfWeek(new Date()));
    check('custom: the history picker lists a logged custom exercise', allExNames().includes(own.name), true);
    window.confirm = () => true; deleteCustomExercise(own.name); window.confirm = realConfirm;
    check('custom: a deleted exercise still counts in muscle volume', weeklyMGVolume(wk), { chest: 1 });
    check('custom: a deleted exercise is not offered in pickers', (EXPOOL_BY_MG.chest || []).some((e) => e.name === own.name), false);

    reset(); CFG.customExercises = [{ ...own }]; mergeCustomExercises();
    applyBackup({ cfg: { customExercises: [{ ...own, baseW: 40, mg: 'quads' }] }, history: [] }, false);
    check('restore: a changed custom definition takes effect at once', [EXPOOL[own.name].baseW, EXPOOL[own.name].mg], [40, 'quads']);
    applyBackup({ cfg: { customExercises: [] }, history: [] }, false);
    check('restore: a removed custom exercise is gone at once', !!EXPOOL[own.name], false);
    reset(); CFG.dayPlan = { push: { [bench.name]: { w: 40 } } }; CFG.syncDismiss = { x: 40 }; CFG.deloadActive = true; CFG.deletedCustom = [{ ...own }];
    applyBackup({ cfg: { name: 'old' }, history: [] }, false);
    check('restore: a file without them does not keep this phone\'s plans, dismissals, deload or deleted list', [CFG.dayPlan, CFG.syncDismiss, !!CFG.deloadActive, CFG.deletedCustom], [{}, {}, false, []]);

    // A deleted custom exercise named like an old built-in must not have its history renamed.
    reset(); CFG.customExercises = [{ name: 'Lat pulldown', mg: 'back', custom: true, equip: 'other', baseW: 20 }]; mergeCustomExercises(); ST.history = [sess(1, lift('Lat pulldown', 30))];
    window.confirm = () => true; deleteCustomExercise('Lat pulldown'); window.confirm = realConfirm; migrateExNames();
    check('rename: a deleted custom exercise keeps its own name in history', ST.history[0].exercises[0].name, 'Lat pulldown');

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); localStorage.removeItem('gp_done'); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Day-plan weights last until the exercise is next logged (2.16.0).
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, b: ST.badges || {} });
    const bench = 'Barbell bench press', at = Date.now() - 3600e3, ex = { name: bench, plannedW: 40, plannedWAt: at };
    const rec = (over, set = {}) => Object.assign({ dk: dkey(new Date()), day: 'push', fin: at + 1000, exercises: [{ name: bench, sets: [Object.assign({ done: true, t: 'x', w: 80, r: 8 }, set)] }] }, over);
    const planned = (h) => { ST.history = h; const w = plannedWeight(ex); return w === undefined ? 'expired' : w; };
    check('plan: applies with nothing logged since', planned([]), 40);
    check('plan: expires once the exercise is logged after the edit', planned([rec({})]), 'expired');
    check('plan: a session finished before the edit leaves it', planned([rec({ fin: at - 1000 })]), 40);
    check('plan: an old record without fin on the edit day leaves it', planned([rec({ fin: undefined, dk: dkey(new Date(at)) })]), 40);
    check('plan: an old record without fin from a later day expires it', planned([rec({ fin: undefined, dk: dkey(new Date(at + 2 * 864e5)) })]), 'expired');
    check('plan: warm-ups and unticked sets do not expire it', planned([rec({}, { t: 'w' }), rec({}, { done: false })]), 40);
    Object.assign(CFG, { unit: 'kg', warmup: false, deloadActive: false, customDays: {}, dayLinks: {}, split: 'pplul', dayPlan: { push: { [bench]: { w: 40, wAt: at, r: 5 } } } });
    ST.history = [rec({})]; ST.mw = {}; clearInProgress();
    const eff = getEffectiveDayExercises('push').find((e) => e.name === bench);
    check('plan: an expired weight gives way to history, reps still apply', [plannedFor(eff).w === carriedWeight(eff) && plannedFor(eff).w >= 80, plannedFor(eff).r, CFG.dayPlan.push[bench].w], [true, 5, 40]);
    saveDayPlan('push', getEffectiveDayExercises('push'));
    check('plan: saving the editor untouched keeps the weight and its time', [CFG.dayPlan.push[bench].w, CFG.dayPlan.push[bench].wAt], [40, at]);
    startDay('push', [EXPOOL[bench]]); dset(0); skip(); finishWo(); const fin = ST.pendingRec.fin; submitFeel('good');
    check('plan: a finished session records when it finished', [typeof fin, ST.history[ST.history.length - 1].fin === fin], ['number', true]);
    applyBackup({ cfg: { dayPlan: { push: { [bench]: { w: 40 } } } }, history: [] }, false);
    const restored = CFG.dayPlan.push[bench], stamped = restored.wAt > 0;
    ST.history = [rec({ fin: Date.now() + 1000 })];
    check('plan: a restored plan is stamped at once, so the next log expires it', [stamped, plannedWeight({ name: bench, plannedW: restored.w, plannedWAt: restored.wAt }) === undefined], [true, true]);
    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Weight rules 4a: deloads and strength, the onboarding seed, dismissed sync chips.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw, b: ST.badges || {} });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), feel: 'good', exercises });
    const lift = (name, w, extra = {}) => ({ name, exFeel: 'good', sets: [{ done: true, t: 'x', w, r: 8 }], ...extra });
    const bench = EXPOOL['Barbell bench press'], db = EXPOOL['Dumbbell bench press'];
    const reset = () => {
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.history = []; ST.prs = {}; ST.mw = {}; ST.bw = []; ST.badges = {};
      Object.assign(CFG, { unit: 'kg', warmup: false, prefReps: 10, setStyle: 'straight', deloadActive: false, deloadDk: null, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, keyLifts: {}, gymDumbbells: [], gymPlates: {}, split: 'pplul' });
      clearInProgress(); localStorage.removeItem('gp_done');
    };

    reset(); ST.history = [sess(5, lift(bench.name, 100))]; const normal = liftStrength(bench.name).e;
    ST.history = [sess(5, lift(bench.name, 100)), ...[4, 3, 2].map((d) => sess(d, lift(bench.name, 60, { deload: true })))];
    check('strength: deload sessions do not push normal ones out', liftStrength(bench.name) && liftStrength(bench.name).e, normal);
    ST.history = [sess(2, lift(bench.name, 60, { deload: true }))];
    check('strength: a deload alone is no strength evidence', liftStrength(bench.name), null);

    const pick = (test) => Object.keys(LIFT_REL).find((n) => LIFT_REL[n][0] === 'press_h' && n !== db.name && test(LIFT_REL[n][2]));
    for (const [label, name] of [['cable', pick((q) => q === 'c')], ['target-only', pick((q) => /[KDB]/.test(q))]]) {
      reset(); CFG.keyLifts = { chest: { w: 60, r: 5 } }; ST.history = [sess(3, lift(name, 20))];
      const est = liftEstimate(db, 10);
      check(`seed: ${label}-only history still uses the lift entered at setup`, [!!name, !!est && est.src], [true, null]);
    }
    reset(); CFG.keyLifts = { chest: { w: 60, r: 5 } }; ST.history = [sess(3, lift(bench.name, 80))];
    check('seed: a usable logged lift still replaces the setup lift', liftEstimate(db, 10).src, bench.name);

    reset(); CFG.syncDismiss = { [bench.name]: 50, [db.name]: 20 };
    startDay('push', [bench]); dset(0); skip(); doCancelWorkout();
    check('dismissed chip: a cancelled workout keeps it', CFG.syncDismiss[bench.name], 50);
    startDay('push', [bench, db]); dset(0); skip(); finishWo(); submitFeel('good');
    check('dismissed chip: cleared once that exercise is logged, others kept', [CFG.syncDismiss[bench.name], CFG.syncDismiss[db.name], JSON.parse(localStorage.getItem('gp_cfg')).syncDismiss[bench.name]], [undefined, 20, undefined]);
    reset(); CFG.syncDismiss = { [bench.name]: 50 };
    localStorage.setItem('gp_done', JSON.stringify({ ...sess(0, lift(bench.name, 80)), unit: 'kg' })); settlePendingDone();
    check('dismissed chip: a parked workout clears it when merged', [ST.history.length, CFG.syncDismiss[bench.name]], [1, undefined]);

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); localStorage.removeItem('gp_done'); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Weight rules 4b: first-time Machine chest press (Simpson 1997) and first-time labels.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw, b: ST.badges || {} });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), feel: 'good', exercises });
    const lift = (name, w) => ({ name, exFeel: 'max', sets: [{ done: true, t: 'x', w, r: 8 }] });
    const bench = EXPOOL['Barbell bench press'], mach = EXPOOL['Machine chest press'], other = Object.values(EXPOOL).find((e) => e.mg === 'chest' && e.machine && !LIFT_REL[e.name] && e.name !== mach.name);
    const reset = (benchW, cfg = {}) => {
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.prs = {}; ST.mw = { [mwKey(mach.name)]: 0 }; ST.badges = {};
      ST.history = benchW ? [sess(3, lift(bench.name, benchW))] : [];
      Object.assign(CFG, { unit: 'kg', sex: 'male', bw: 75, exp: 'intermediate', startingWeights: 'ai', warmup: false, prefReps: 10, setStyle: 'straight', deloadActive: false, deloadDk: null, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, keyLifts: {}, gymDumbbells: [], gymPlates: {}, split: 'pplul' }, cfg);
      ST.bw = []; clearInProgress(); localStorage.removeItem('gp_done');
    };
    const none = () => { reset(0); return getAIEstimatedWeight(mach); };
    const plain = none();

    reset(80); check('simpson: men, 80kg x 8 bench -> 67.5kg to start (3 in reserve)', [getAIEstimatedWeight(mach), plannedFor(mach).w, firstTimeSource(mach)], [67.5, 67.5, 'bench']);
    startDay('push', [mach]);
    check('simpson: the workout starts at the number the day editor shows', ST.sd[0].sets[0].w, 67.5);
    const area = () => gid('ex-area').textContent;
    check('label: the bench-based start says so', area().includes(t('first_bench_note')), true);
    updSet(0, 90); renderEx();
    check('label: gone once the weight is edited', area().includes(t('first_bench_note')), false);
    reset(176, { unit: 'lbs', bw: 165 }); check('simpson: lbs in and out', getAIEstimatedWeight(mach), 145);
    reset(30, { sex: 'female', bw: 60 }); check('simpson: women use body weight', getAIEstimatedWeight(mach), 27.5);
    reset(30); check('simpson: a bench below the studied range is not used', [getAIEstimatedWeight(mach) === plain, firstTimeSource(mach)], [true, 'none']);
    reset(140); check('simpson: a bench above the studied range is not used', [getAIEstimatedWeight(mach) === plain, firstTimeSource(mach)], [true, 'none']);
    reset(80); ST.history.push(sess(1, lift(mach.name, 40)));
    check('simpson: own history wins after the first log', [plannedFor(mach).w, firstTimeSource(mach)], [40, null]);
    reset(80); check('simpson: only Machine chest press', [!!other, other && firstTimeSource(other)], [true, 'none']);
    reset(80, { startingWeights: 'defaults' }); check('simpson: program-defaults mode keeps the default', [plannedFor(mach).w, firstTimeSource(mach)], [defaultW(mach), 'none']);
    reset(80); check('label: an estimate from a related logged lift has none', firstTimeSource(EXPOOL['Dumbbell bench press']), null);
    reset(0, { keyLifts: { chest: { w: 60, r: 5 } } }); check('label: an estimate from the setup lift has none', firstTimeSource(EXPOOL['Dumbbell bench press']), null);
    reset(0); check('label: a linked lift with nothing to go on is labelled', firstTimeSource(EXPOOL['Dumbbell bench press']), 'none');
    reset(0); check('label: bodyweight and typed day-plan weights are not labelled', [firstTimeSource(EXPOOL['Push-up']), firstTimeSource({ ...mach, plannedW: 40, plannedWAt: Date.now() })], [null, null]);
    reset(0); startDay('push', [mach]);
    check('label: an unlinked first-time number says so', area().includes(t('first_unlinked_note')), true);

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Weight rules 4c: a lift not done for 4+ weeks is pre-filled upward from a fresh related lift.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw, b: ST.badges || {} });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), feel: 'good', exercises });
    const lift = (name, w, r = 8, exFeel = 'good', extra = {}) => ({ name, exFeel, sets: [{ done: true, t: 'x', w, r }], ...extra });
    const bench = 'Barbell bench press', db = EXPOOL['Dumbbell bench press'];
    const reset = (history = [], cfg = {}) => {
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.prs = {}; ST.mw = {}; ST.bw = []; ST.badges = {}; ST.history = history;
      Object.assign(CFG, { unit: 'kg', sex: 'male', bw: 75, startingWeights: 'ai', warmup: false, prefReps: 10, setStyle: 'straight', deloadActive: false, deloadDk: null, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, keyLifts: {}, gymDumbbells: [], gymPlates: {}, split: 'pplul' }, cfg);
      clearInProgress(); localStorage.removeItem('gp_done');
    };
    const old = (d = 40, w = 10, feel = 'good', src = 3) => [sess(d, lift(db.name, w, 8, feel)), sess(src, lift(bench, 100, 5))];
    const start = (ex = db) => sessionStartWeight(ex, false);

    reset(old()); const est = liftEstimate(db, 10), want = snapEstimate(db, est.w), carried = carriedWeight(db), r = start();
    check('prefill: a rarely done lift starts from the fresh related lift', [r.w, r.prefill && r.prefill.from, r.prefill && r.prefill.src, r.prefill && r.prefill.weeks], [want, carried, bench, 5]);
    check('prefill: the day editor shows the same number', plannedFor(db).w, want);
    reset(old(27)); check('prefill: not at 27 days', start().prefill, undefined);
    reset(old(28)); check('prefill: at 28 days', !!start().prefill, true);
    reset(old(40, 10, 'good', 28)); check('prefill: a source older than 4 weeks is not used', start().prefill, undefined);
    reset([...old(40, 10, 'good', 3), sess(60, lift(bench, 200, 5))]); check('prefill: the source number comes from the last 4 weeks only', start().w, want);
    for (const feel of ['hard', 'max']) { reset(old(40, 10, feel)); check(`prefill: last rated ${feel} holds the weight`, [start().w, start().prefill], [carriedWeight(db), undefined]); }
    reset(old(40, 60)); check('prefill: never lowers', [start().w, start().prefill], [carriedWeight(db), undefined]);
    const atRatio = (q) => { const decay = Math.max(.85, 1 - Math.max(0, 40 / 7 - 4) * .01); return q * est.e / ((1 + 11.5 / 30) * decay); };
    reset(old(40, atRatio(.9))); check('prefill: a gap under 15% is left alone', start().prefill, undefined);
    reset(old(40, atRatio(.8))); check('prefill: a gap over 15% is filled', !!start().prefill, true);
    reset(old()); check('prefill: not on a deload session', sessionStartWeight(db, true).prefill, undefined);
    reset(old()); check('prefill: a typed day-plan weight wins', [start({ ...db, plannedW: 12, plannedWAt: Date.now() }).w, start({ ...db, plannedW: 12, plannedWAt: Date.now() }).prefill], [12, undefined]);
    reset([sess(3, lift(bench, 100, 5))]); check('prefill: never-done lifts are unaffected', start().prefill, undefined);
    reset([sess(40, lift(db.name, 10))], { keyLifts: { chest: { w: 100, r: 5 } } }); check('prefill: a setup lift is not a source', start().prefill, undefined);
    const cable = EXPOOL['Cable curl'] || Object.values(EXPOOL).find((e) => LIFT_REL[e.name] && LIFT_REL[e.name][0] === 'curl' && LIFT_REL[e.name][2] === 'c');
    reset([sess(40, lift(cable.name, 5)), sess(3, lift('Barbell curl', 50, 5))]); check('prefill: cable lifts are included', !!start(cable).prefill, true);

    reset(old(), { warmup: true }); const saved = JSON.stringify(ST.history), ex = { ...db, doWU: true };
    startDay('push', [ex]); const item = () => ST.sd[0], works = () => item().sets.filter((x) => x.t !== 'w').map((x) => x.w), area = () => gid('ex-area');
    const note = t('prefill_note').replace('{src}', exDisplayName(bench)).replace('{n}', 5);
    check('prefill: the workout starts there, with one note and Undo', [works()[0], area().textContent.includes(note), area().querySelectorAll('.sug-chip').length, !!area().querySelector('[data-act="undo-prefill"]')], [want, true, 1, true]);
    check('prefill: it survives a reload and stores nothing', [!!JSON.parse(localStorage.getItem('gp_wip')).sd[0].prefill, JSON.stringify(ST.history) === saved], [true, true]);
    const oldWarm = buildSets(ex, carried).filter((x) => x.t === 'w').map((x) => x.w);
    area().querySelector('[data-act="undo-prefill"]').click();
    check('prefill: Undo restores weight and warm-ups, and no other chip appears', [works().every((w) => w === carried), item().sets.filter((x) => x.t === 'w').map((x) => x.w), item().prefill, area().querySelectorAll('.sug-chip').length, enteredWorkoutItem(item())], [true, oldWarm, undefined, 0, true]);
    clearInProgress(); reset(old()); startDay('push', [db]); dset(0); skip(); renderEx();
    check('prefill: no Undo once a set is logged', !!area().querySelector('[data-act="undo-prefill"]'), false);
    const parked = [{ ex: { name: db.name }, sets: [], prefill: { from: 10, src: bench, weeks: 5 } }]; convertUnfinishedWeights(parked, 'kg', 'lbs');
    check('prefill: the Undo weight follows a unit change', parked[0].prefill.from, 22);

    reset(old(), { deloadActive: true }); check('prefill: a pending deload leaves the day editor at the normal weight', plannedFor(db).w, carriedWeight(db));
    reset([sess(3, lift(db.name, 20))], { deloadActive: true }); check('deload: the day editor never shows (or re-plans) the reduced number', plannedFor(db).w, 20);
    reset([sess(3, lift(db.name, 20, 8, 'easy'))]); startDay('push', [db]); updSet(0, 22); renderEx();
    check('chips: editing a weight does not hide the suggestion', gid('ex-area').querySelectorAll('.sug-chip').length, 1);
    const mach = EXPOOL['Machine chest press'];
    reset([sess(3, lift(bench, 80))], { startingWeights: 'defaults' }); startDay('push', [mach]); gid('mw-inp').value = ''; saveMW(true);
    check('machine setup: program-defaults mode still starts at the default', ST.sd[0].sets[0].w, defaultW(mach));
    reset([], { keyLifts: { chest: { w: 80, r: 8 } } }); const seeded = getAIEstimatedWeight(db);
    reset([sess(3, lift(bench, 40, 8, 'good', { deload: true }))], { keyLifts: { chest: { w: 80, r: 8 } } });
    check('seed: a deload-only history keeps the setup lift', getAIEstimatedWeight(db), seeded);

    reset(old()); openDayEdit('push'); const rows = ST.editList.length; ST.editList = [{ ...db }]; saveDayPlan('push', ST.editList);
    check('prefill: saving the day editor untouched stores no weight', [rows > 0, CFG.dayPlan.push && CFG.dayPlan.push[db.name] && CFG.dayPlan.push[db.name].w], [true, undefined]);
    ST.editDay = null; ST.editList = []; startDay('push', [{ ...db }]);
    check('prefill: Undo is still offered after that', !!gid('ex-area').querySelector('[data-act="undo-prefill"]'), true);
    clearInProgress(); ST.day = null; ST.sd = [];

    reset([sess(40, lift(db.name, 10, 12)), sess(3, lift(bench, 100, 5))], { prefReps: 5 }); startDay('push', [{ ...db }]);
    check('prefill: the weight is worked out for the reps the sets will show', [ST.sd[0].sets[0].r, ST.sd[0].sets[0].w], [12, snapEstimate(db, liftEstimate(db, 12, 28).w)]);
    clearInProgress(); ST.day = null; ST.sd = [];

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null;
    clearInProgress(); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Deload (2.17): about 10% lighter rounded down to owned gear, about a third fewer
  // sets, for one session or day. Everything added during it follows it too.
  results.push(...await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const keep = JSON.stringify({ CFG, h: ST.history, p: ST.prs, mw: ST.mw, bw: ST.bw, b: ST.badges });
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return x; };
    const sess = (d, ...exercises) => ({ dk: dkey(ago(d)), date: ago(d).toDateString(), day: 'push', cid: ago(d).getTime(), fin: ago(d).getTime(), feel: 'good', exercises });
    const lift = (name, w, exFeel = 'hard', x = {}) => ({ name, exFeel, sets: [{ done: true, t: 'x', w, r: 10 }], ...x });
    const bench = EXPOOL['Barbell bench press'], db = EXPOOL['Dumbbell bench press'], fly = EXPOOL['Dumbbell chest fly'], cab = EXPOOL['Cable bar pushdown'], mach = EXPOOL['Machine chest press'], kb = EXPOOL['Kettlebell goblet squat'], push = EXPOOL['Push-up'];
    const GEAR = { gymPlates: { 20: 1, 10: 1, 5: 1 }, gymDumbbells: [5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25] };
    const reset = (h = [sess(2, lift(bench.name, 85), lift(db.name, 22.5), lift(fly.name, 12.5), lift(cab.name, 35))], cfg = {}) => {
      clearInProgress(); localStorage.removeItem('gp_done');
      ST.day = null; ST.sd = []; ST.pendingRec = null; ST.editDay = null; ST.editList = []; ST.editMid = false; ST.history = h; ST.prs = {}; ST.mw = {}; ST.bw = [];
      Object.assign(CFG, { unit: 'kg', sex: 'male', bw: 75, exp: 'intermediate', startingWeights: 'ai', warmup: false, prefReps: 10, prefSets: 3, setStyle: 'straight', deloadActive: true, deloadDk: null, deloadDismissedAtLen: 0, customDays: {}, dayLinks: {}, dayPlan: {}, syncDismiss: {}, keyLifts: {}, gymKettlebells: [], customExercises: [], split: 'pplul' }, GEAR, cfg);
    };
    const w = () => ST.sd.map((i) => i.sets.map((s) => s.w));
    const chips = () => gid('ex-area').querySelectorAll('.sug-chip button').length;
    const finish = (feel = 'good') => { finishWo(); submitFeel(feel); };

    reset(); startDay('push', [bench, db, fly, cab]);
    check('deload: owned plates and dumbbells, two sets of three', w(), [[70, 70], [20, 20], [10, 10], [30, 30]]);
    check('deload: every exercise is tagged', ST.sd.map((i) => i.deload), [true, true, true, true]);
    reset(undefined, { gymPlates: {}, gymDumbbells: [] }); startDay('push', [bench, db, fly, cab]);
    check('deload: with no gear ticked, real sizes only', w().map((x) => x[0]), [75, 20, 10, 30]);
    reset([sess(2, lift(bench.name, 185), lift(db.name, 50))], { unit: 'lbs', gymPlates: { 45: 1, 25: 1, 10: 1, 5: 1 }, gymDumbbells: [30, 40, 45, 50] }); startDay('push', [bench, db]);
    check('deload: pounds', w().map((x) => x[0]), [165, 45]);
    reset();
    check('deloadWeight: the bar is the floor', [deloadWeight(bench, 20), deloadWeight(bench, 21)], [20, 20]);
    check('deloadWeight: never above the normal weight, never 0', [deloadWeight(db, 4), deloadWeight(cab, 2.5), deloadWeight(cab, 1), deloadWeight(db, 0), deloadWeight(push, -10)], [4, 2.5, 1, 0, -10]);
    check('deloadWeight: an exact size is kept as it is', [deloadWeight(cab, 25), deloadWeight(cab, 50), deloadWeight(cab, 100)], [22.5, 45, 90]);
    check('deloadWeight: kettlebells use the standard sizes', deloadWeight(kb, 24), 20);
    ST.mw[mwKey(mach.name)] = 10; check('deloadWeight: a plate-loaded machine counts its own base', deloadWeight(mach, 60), 50); ST.mw = {};
    check('deloadSets', [1, 2, 3, 4, 5, 6].map(deloadSets), [1, 1, 2, 3, 3, 4]);
    reset(undefined, { setStyle: 'pyramid' }); startDay('push', [bench, db]);
    check('deload: a pyramid is snapped set by set and loses its heaviest set', [w(), ST.sd[0].sets.map((s) => s.r)], [[[70, 80], [20, 22.5]], [12, 10]]);
    reset(undefined, { warmup: true }); startDay('push', [{ ...bench, doWU: true }]);
    check('deload: warm-ups follow the lighter weight', ST.sd[0].sets.map((s) => s.t + s.w), ['w30', 'x70', 'x70']);

    reset([sess(2, lift(bench.name, 45), lift(db.name, 10))], { warmup: true, gymDumbbells: [7.5, 10, 12.5] }); const wu = (ex) => { startDay('push', [ex]); return ST.sd[0].sets[0].t + ST.sd[0].sets[0].w; };
    check('deload: a light warm-up is still a real bar or dumbbell', [wu(bench), wu(db)], ['w20', 'w7.5']);

    // Added during the workout.
    reset(); startDay('push', [bench]); openMidWorkoutEdit(); openAddEx(); pickSwapEx(db.name);
    check('deload: the mid-workout editor explains its weights', gid('de-deload-note').textContent, t('de_deload_note'));
    commitDayEdit(); check('deload: an added exercise is lighter', [w()[1], ST.sd[1].deload], [[20, 20], true]);
    reset(undefined, { startingWeights: 'manual' }); const first = EXPOOL['Dumbbell hammer curl'], full = defaultW(first);
    startDay('push', [bench]); openMidWorkoutEdit(); openAddEx(); pickSwapEx(first.name); commitDayEdit(); ST.exi = 1; renderEx();
    check('deload: the first-time prompt offers the lighter weight', Number(gid('fsw-inp').value), deloadWeight(first, full));
    saveFSW(); check('deload: accepting it stays light', [w()[1], deloadWeight(first, full) < full], [[deloadWeight(first, full), deloadWeight(first, full)], true]);
    showFSW(first); gid('fsw-inp').value = '7.5'; saveFSW(); check('deload: a typed first weight is used exactly', w()[1], [7.5, 7.5]);
    reset([sess(2, lift(push.name, 10))]); startDay('push', [push]);
    check('deload: added weight on a bodyweight move is lighter', [w()[0], ST.sd[0].deload], [[7.5, 7.5], true]);
    reset([sess(2, lift(push.name, -20))]); startDay('push', [push]); check('deload: assistance is kept', w()[0], [-20, -20]);
    reset(); startDay('push', [bench]); addWorkSet(); delSet(0); addWorkSet(); check('deload: added sets stay light', w()[0], [70, 70, 70]);
    reset(); startDay('push', [mach]); gid('mw-inp').value = '10'; saveMW(false); check('deload: survives the machine prompt', [ST.sd[0].deload, ST.sd[0].sets.length], [true, 2]);

    // Normal drop sets and pyramid steps follow the owned gear too (fixed 2026-12-28).
    const NORMAL = { deloadActive: false }, drop = (ex) => { startDay('push', [ex]); addDropSet(0); return ST.sd[0].sets[1].w; };
    reset(undefined, NORMAL); check('drop set: lands on owned gear, always lighter', [drop(db), drop(bench), drop(cab)], [15, 50, 22.5]);
    reset([sess(2, lift(bench.name, 25), lift(db.name, 5))], NORMAL); check('drop set: never under the bar or the lightest dumbbell', [drop(bench), drop(db)], [20, 5]);
    reset([sess(2, lift(bench.name, 85), lift(db.name, 22.5))], { ...NORMAL, gymPlates: {}, gymDumbbells: [] }); check('drop set: real sizes with no gear ticked', [drop(bench), drop(db)], [57.5, 15]);
    reset([sess(2, lift(bench.name, 185))], { ...NORMAL, unit: 'lbs', gymPlates: { 45: 1, 25: 1, 10: 1 }, gymDumbbells: [] }); check('drop set: pounds', drop(bench), 115);
    const PYR = { ...NORMAL, setStyle: 'pyramid' }, pyr = (ex) => { startDay('push', [ex]); return ST.sd[0].sets.map((s) => s.w); };
    reset([sess(2, lift(bench.name, 80), lift(db.name, 20), lift(cab.name, 35))], { ...PYR, prefSets: 5 });
    check('pyramid: each step is the nearest owned weight, the lower one on a tie', [pyr(bench), pyr(db)], [[80, 80, 80, 90, 90], [20, 22.5, 25, 25, 25]]);
    check('pyramid: a cable is not limited by the plates', pyr(cab), [35, 37.5, 40, 42.5, 45]);
    reset([sess(2, lift(bench.name, 80), lift(db.name, 20))], { ...PYR, gymDumbbells: [10, 20, 30] }); check('pyramid: a step never goes under the first set', pyr(db), [20, 20, 20]);
    reset([sess(2, lift(bench.name, 80))], { ...PYR, gymPlates: {} }); check('pyramid: unchanged with no gear ticked', pyr(bench), [80, 82.5, 85]);
    reset([sess(2, lift(bench.name, 80), lift(db.name, 20))], PYR); startDay('push', [bench]); updSet(0, 60); const typed = w()[0]; applySuggest(70);
    check('pyramid: a typed first weight and a suggestion use the same steps', [typed, w()[0]], [[60, 60, 60], [70, 70, 70]]);

    reset([sess(2, lift(cab.name, 35), lift(db.name, 20))], PYR); startDay('push', [cab, db]); addWorkSet(); ST.exi = 1; renderEx(); addWorkSet();
    check('pyramid: an added set continues the same steps', w(), [[35, 37.5, 40, 42.5], [20, 22.5, 25, 25]]);

    // Found by the Antigravity review of 2026-12-28.
    const added = (ex, edit) => { startDay('push', [ex]); if (edit) edit(ST.sd[0].sets); addWorkSet(); return w()[0]; };
    reset([sess(2, lift(bench.name, 80))], PYR); check('pyramid: an added set moves on when earlier steps repeat a weight', added(bench), [80, 80, 80, 90]);
    check('pyramid: an added set follows a last set changed by hand, up or down', [added(bench, (x) => { x[2].w = 110; }), added(bench, (x) => { x[2].w = 60; })], [[80, 80, 110, 110], [80, 80, 60, 60]]);
    check('pyramid: an added set after a drop set goes on from the work sets', added(bench, () => addDropSet(2)), [80, 80, 80, 50, 90]);
    reset([sess(2, lift(bench.name, 135))], { ...PYR, unit: 'lbs', gymPlates: { 45: 1, 25: 1, 10: 1 }, gymDumbbells: [] }); check('pyramid: pounds', added(bench), [135, 135, 135, 155]);
    reset(undefined, NORMAL); check('drop set and deload: a weight under the bar still gets a real step', [dropWeight(bench, 15), dropWeight(bench, 17.5), deloadWeight(bench, 15)], [10, 10, 12.5]);
    ST.mw = { [mwKey(mach.name)]: 10.2 }; check('pyramid: a machine base like 10.2 kg is kept exactly', [0, 1, 2, 3].map((i) => pyramidWeight(mach, 50.2, i)), [50.2, 50.2, 50.2, 60.2]);
    for (const b of [undefined, 0]) { ST.mw = b === undefined ? {} : { [mwKey(mach.name)]: b }; check(`pyramid and drop set: a machine with base ${b} is not limited by plates`, [pyramidWeight(mach, 40, 1), dropWeight(mach, 40)], [42.5, 27.5]); }
    ST.mw = {}; check('pyramid and drop set: kettlebells', [pyramidWeight(kb, 16, 1), pyramidWeight(kb, 16, 2), dropWeight(kb, 24)], [18, 20, 16]);

    // No chip argues with the deload.
    reset([sess(2, lift(bench.name, 85, 'easy'))]); startDay('push', [bench]); check('deload: no progression chip', chips(), 0);
    reset([sess(2, lift(bench.name, 100, 'good'), lift(db.name, 20, 'good'))]); startDay('push', [db]); check('deload: no related-lift chip', chips(), 0);
    reset([sess(40, lift(bench.name, 85))]); startDay('push', [bench]); check('deload: no break chip', chips(), 0);
    const hold = [sess(5, lift(bench.name, 100, 'good'), lift(db.name, 20, 'hard'))];
    reset([...hold, sess(2, lift(db.name, 14, 'easy', { deload: true }))], { deloadActive: false }); check('sync: an easy deload does not cancel a hard rating', syncSuggest(db, 20, 10), null);
    const plan = { ...bench, plannedW: 90, plannedWAt: ago(3).getTime() };
    reset([sess(1, lift(bench.name, 80, 'easy', { deload: true }))]); check('plan: a deload does not use up a typed weight', plannedWeight(plan), 90);
    reset([sess(1, lift(bench.name, 80))]); check('plan: a normal session still does', plannedWeight(plan), undefined);

    // One session or day.
    reset(); startDay('push', [bench]); finish(); check('deload: a session with no set logged does not use it up', [deloadOn(), CFG.deloadDk], [true, null]);
    reset(); startDay('push', [bench]); dset(0); skip(); finish();
    check('deload: it lasts the rest of the day', [deloadOn(), CFG.deloadDk], [true, dkey(new Date())]);
    startDay('push', [bench]); check('deload: a second workout that day is light, from the normal weight', w()[0], [70, 70]);
    doCancelWorkout(); CFG.deloadDk = dkey(ago(1)); startDay('push', [bench]); check('deload: over the next day', [deloadOn(), w()[0], ST.sd[0].deload], [false, [85, 85, 85], undefined]);
    reset(); startDay('push', [bench]); doCancelWorkout(); check('deload: cancelling does not use it up', [deloadOn(), CFG.deloadDk], [true, null]);
    applyDeload(); renderHomeBanners(); check('deload: Home shows it with a way out', [gid('s-home').textContent.includes(t('dl_on_text')), gid('s-home').textContent.includes(t('dl_end_btn'))], [true, true]);
    endDeload(); check('deload: End deload', [deloadOn(), gid('s-home').textContent.includes(t('dl_on_text'))], [false, false]);

    reset(); completeDeload({ deload: true, dk: dkey(new Date()), exercises: [lift(push.name, 0)] }); check('deload: one resumed from the old version is used up by any logged set', CFG.deloadDk, dkey(new Date()));

    reset(); renderHomeBanners(); const wasOn = !!document.querySelector('#prt-h [onclick="endDeload()"]'); CFG.deloadDk = '2020-01-01'; document.dispatchEvent(new Event('visibilitychange'));
    check('deload: the Home banner ends when the app is reopened the next day', [wasOn, !!document.querySelector('#prt-h [onclick="endDeload()"]')], [true, false]);

    // First-time prompt on the first exercise. Before the fix it was skipped at the start, came up
    // after the first set was logged, and accepting it rebuilt the sets without that set.
    const ASK = { deloadActive: false, startingWeights: 'manual' }, asking = () => !!document.querySelector('#s-fsw.active');
    reset(undefined, ASK); startDay('push', [fly]); check('first weight: not asked when the lift has history', asking(), false);
    reset([], ASK); startDay('push', [db, fly]); const atStart = asking(); gid('fsw-inp').value = '15'; saveFSW();
    check('first weight: asked on the first exercise', [atStart, asking(), w()[0]], [true, false, [15, 15, 15]]);
    dset(0); skip(); renderEx(); check('first weight: a logged set stays logged', [asking(), ST.sd[0].sets[0].done], [false, true]);
    reset([], ASK); startDay('push', [mach]); gid('mw-inp').value = '10'; saveMW(false); check('first weight: asked after the machine prompt', asking(), true);
    reset([], ASK); startDay('push', [db]); ST.sd[0].sets[0].done = true; ss('wo'); renderEx();
    check('first weight: a workout under way during the update is not asked and keeps its sets', [asking(), ST.sd[0].sets[0].done], [false, true]);
    reset([], ASK); startDay('push', [{ ...db, ss: 1 }, { ...fly, ss: 1 }]); saveFSW(); goToExercise(1); const second = asking(); saveFSW(); goToExercise(0);
    check('first weight: asked once for each exercise, going back and forth', [second, asking()], [true, false]);
    const zero = EXPOOL['Bodyweight Russian twist']; reset([], ASK); startDay('push', [zero]); saveFSW();
    check('first weight: a lift that starts at 0 does not trap you', [defaultW(zero), asking(), w()[0]], [0, false, [0, 0, 0]]);
    reset([], ASK); startDay('push', [db]); gid('fsw-inp').value = ''; saveFSW(); check('first weight: a blank box asks again', asking(), true);

    // The offer does not come straight back.
    const stall = [[9, 90], [6, 85], [3, 80]].map(([d, x]) => sess(d, lift(bench.name, x)));
    reset(stall, { deloadActive: false }); check('deload offer: a falling lift', checkDeload(), true);
    applyDeload(); startDay('push', [bench]); dset(0); skip(); finish('hard'); CFG.deloadDk = dkey(ago(1));
    check('deload offer: not again right after one', checkDeload(), false);
    reset([9, 6, 3].map((d) => ({ ...sess(d, lift(bench.name, 85)), feel: 'hard' })), { deloadActive: true, deloadDk: dkey(ago(1)) }); check('deload offer: an old deload does not block a new one', checkDeload(), true);
    applyDeload(); check('deload offer: accepting arms a fresh one', [deloadOn(), CFG.deloadDk], [true, null]);

    // The banner stays.
    reset(); startDay('push', [bench]); saveInProgress(); gid('prt-w').innerHTML = ''; ST.day = null; restoreInProgress();
    check('deload: the workout banner is back after a reload', gid('prt-w').textContent.includes(t('wk_deload_banner')), true);
    ST.deload = false; woBanner(); check('no deload, no banner', gid('prt-w').textContent.trim(), '');
    // A workout started on the old version keeps its sets.
    reset(); startDay('push', [bench]); ST.sd[0].sets.forEach((s) => { s.w = 59.5; }); saveInProgress(); ST.day = null; ST.sd = []; restoreInProgress();
    check('deload: a workout in progress is never re-lightened', w()[0], [59.5, 59.5]);

    // Every exercise, added during a deload: lighter or already at its lightest, and loadable.
    for (const mode of ['ai', 'manual', 'defaults']) for (const hist of [true, false]) {
      const bad = [];
      Object.keys(EXPOOL).filter((n) => n !== bench.name && EXPOOL[n].mg !== 'mobility').forEach((n) => {
        const ex = poolEx(n), isBW = ex.note === 'bodyweight';
        reset([sess(2, lift(bench.name, 80), ...(hist ? [lift(n, 30)] : []))], { startingWeights: mode });
        const normal = sessionStartWeight(ex, false).w; ST.day = 'push'; ST.deload = true; ST.sd = [newWorkoutItem(ex)]; ST.exi = 0;
        if (ST.sd[0].firstTime && mode === 'manual' && !isBW) { showFSW(ex); saveFSW(); }
        const got = ST.sd[0].sets.filter((s) => s.t !== 'w'), x = got[0].w;
        const gear = isHandWeight(ex) && !ex.holdSecs && !isBW ? handOwned(ex) : null, rack = gear && gear.length ? gear : null;
        const floor = rack ? x === rack[0] || normal <= rack[0] : equipRank(ex) === 0 ? x === 20 || normal < 20 : normal <= 2.5;
        if (got.length !== 2 || !ST.sd[0].deload || (normal > 0 && !(x < normal) && !floor) || (rack && normal >= rack[0] && !rack.includes(x)) || (equipRank(ex) === 0 && !ex.holdSecs && normal >= 20 && calcPlates((x - 20) / 2).remaining > 0.01)) bad.push(n + ' ' + normal + '->' + x + ' x' + got.length);
      });
      check(`deload sweep: ${mode}, ${hist ? 'with history' : 'first time'}`, bad.slice(0, 8), []);
    }

    const k = JSON.parse(keep); CFG = k.CFG; ST.history = k.h; ST.prs = k.p; ST.mw = k.mw; ST.bw = k.bw; ST.badges = k.b; ST.day = null; ST.sd = []; ST.pendingRec = null; ST.deload = false;
    clearInProgress(); saveCFG(); saveData(); document.getElementById('prt-w').innerHTML = ''; ss('home');
    return out;
  }));

  // ── Exercise picture URLs. A regenerated picture gets ?v=<rev> so a phone that already
  // cached the old file (cache-first, never renamed) fetches the new one once; every
  // other picture keeps its plain URL so it is not downloaded again.
  {
    const u = await page.evaluate(() => {
      const slugs = typeof EX_IMG_REV === 'object' ? Object.keys(EX_IMG_REV) : [];
      const own = new Set(Object.keys(EXPOOL).filter((n) => !EXPOOL[n].custom).map((n) => exSlug(EX_OLD_NAME[n] || n)));
      const is3d = (s) => typeof EX_3D === 'object' && !!EX_3D[s];
      const regenSlug = slugs.find((s) => EX_IMG_REV[s] === 1 && !is3d(s)) || 'barbell-reverse-curl';
      const plainSlug = [...own].find((s) => !EX_IMG_REV[s] && !is3d(s)) || 'barbell-back-squat';
      return {
        n: slugs.length,
        regen: typeof exImgSrc === 'function' ? exImgSrc(regenSlug, true) : null,
        regenWant: 'images/exercises/' + regenSlug + '.webp?v=1',
        plain: typeof exImgSrc === 'function' ? exImgSrc(plainSlug, true) : null,
        plainWant: 'images/exercises/' + plainSlug + '.webp',
        png: typeof exImgSrc === 'function' ? exImgSrc('zz-no-such-exercise', false) : null,
        orphans: slugs.filter((s) => !own.has(s)),
        ex3d: typeof EX_3D === 'object' ? EX_3D : {},
        builtInSlugs: [...own],
      };
    });
    const pic = (name, actual, expected) => results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    pic('picture urls: regenerated pictures are all listed (206)', u.n, 206);
    pic('picture urls: a regenerated picture carries ?v=<rev>', u.regen, u.regenWant);
    pic('picture urls: an untouched picture keeps its plain url', u.plain, u.plainWant);
    pic('picture urls: a non-webp picture is plain too', u.png, 'images/exercises/zz-no-such-exercise.png');
    pic('picture urls: every listed slug is a built-in exercise picture', u.orphans, []);

    // TalktoFit 3D checks (runs full asset verification once EX_3D is populated by scripts/anim/build_3d.mjs)
    const ex3dKeys = Object.keys(u.ex3d);
    const builtInSet = new Set(u.builtInSlugs);
    pic('ex3d: every EX_3D slug belongs to a built-in exercise', ex3dKeys.filter((s) => !builtInSet.has(s)), []);
    if (ex3dKeys.length > 0) {
      const exists = async (p) => { try { await access(p, constants.F_OK); return true; } catch { return false; } };
      const webpSize = (buf) => {
        if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
        const kind = buf.toString('ascii', 12, 16);
        if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
        if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
        if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
        return null;
      };
      const readClipHdr = (buf) => {
        if (buf.byteLength < 16 || buf.readUInt32BE(0) !== 0x54544631) return null;
        const start = buf.readUInt32LE(4);
        if (start < 16 || start % 16 !== 0 || start >= buf.byteLength) return null;
        return JSON.parse(buf.subarray(8, start).toString('utf8'));
      };
      const missImg = [], missModel = [], oldLeft = [], badSize = [];
      const checkedRigs = new Set(), checkedEq = new Set();
      for (const slug of ex3dKeys) {
        const [id] = u.ex3d[slug];
        const still = path.join(ROOT, 'images', 'exercises', '3d', `${slug}.webp`);
        const strip = path.join(ROOT, 'images', 'exercises', '3d', `${slug}-24.webp`);
        if (!(await exists(still))) missImg.push(`still:${slug}`);
        if (!(await exists(strip))) missImg.push(`strip:${slug}`);
        else {
          const sz = webpSize(await readFile(strip));
          if (!sz || sz.w !== 7104 || sz.h !== 444) badSize.push({ slug, sz });
        }
        if (await exists(path.join(ROOT, 'images', 'exercises', `${slug}.webp`))) oldLeft.push(`still:${slug}`);
        if (await exists(path.join(ROOT, 'images', 'exercises', 'anim', `${slug}.webp`))) oldLeft.push(`anim:${slug}`);
        const clipPath = path.join(ROOT, 'models', 'clips', `${id}-male.bin.gz`);
        if (!(await exists(clipPath))) { missModel.push(`clip:${id}`); continue; }
        let hdr = null;
        try { hdr = readClipHdr(gunzipSync(await readFile(clipPath))); } catch { missModel.push(`clip-corrupt:${id}`); continue; }
        if (!hdr) { missModel.push(`clip-header:${id}`); continue; }
        if (hdr.rig && !checkedRigs.has(hdr.rig)) {
          checkedRigs.add(hdr.rig);
          for (const ext of ['json', 'bin']) {
            if (!(await exists(path.join(ROOT, 'models', 'rigs', `${hdr.rig}.${ext}.gz`)))) missModel.push(`rig:${hdr.rig}.${ext}`);
          }
        }
        const eqNames = [];
        if (hdr.prop) eqNames.push(hdr.prop);
        if (hdr.stationary) eqNames.push(hdr.stationary);
        if (Array.isArray(hdr.pieces)) hdr.pieces.forEach((p) => { if (p && p[0]) eqNames.push(p[0]); });
        if (Array.isArray(hdr.rigid)) hdr.rigid.forEach((n) => { if (n) eqNames.push(n); });
        for (const eq of eqNames) {
          if (checkedEq.has(eq)) continue;
          checkedEq.add(eq);
          for (const ext of ['json', 'bin']) {
            if (!(await exists(path.join(ROOT, 'models', 'equipment', `${eq}.${ext}.gz`)))) missModel.push(`equipment:${eq}.${ext}`);
          }
        }
      }
      if (!(await exists(path.join(ROOT, 'models', 'skins', 'male.jpg')))) missModel.push('skins/male.jpg');
      pic('ex3d: every EX_3D still and 24-frame strip exists', missImg.slice(0, 20), []);
      pic('ex3d: every 24-frame strip is 7104x444', badSize.slice(0, 20), []);
      pic('ex3d: every EX_3D model file exists (clips, rigs, equipment, male skin)', missModel.slice(0, 20), []);
      pic('ex3d: no old drawn picture or 12-frame strip left for EX_3D slugs', oldLeft.slice(0, 20), []);
    }
  }

  // ── Picture loop. Approved sprites play 12 frames. The strip loops use p = 1-2-3,
  // c = 1-2-3-2, a = 1-2-1-3; uneven panels stay still.
  {
    const L = await page.evaluate(() => {
      const own = new Set(Object.keys(EXPOOL).filter((n) => !EXPOOL[n].custom).map((n) => exSlug(EX_OLD_NAME[n] || n)));
      const listed = typeof EX_LOOP === 'object' ? Object.keys(EX_LOOP) : [];
      const is3d = (s) => typeof EX_3D === 'object' && !!EX_3D[s];
      const ex = Object.values(EXPOOL).find((e) => e.webp && !e.custom && !is3d(exSlug(EX_OLD_NAME[e.name] || e.name)) && !EX_LOOP_OFF[exSlug(EX_OLD_NAME[e.name] || e.name)]) || EXPOOL['Barbell squat'];
      const slug = exSlug(EX_OLD_NAME[ex.name] || ex.name);
      const animEx = Object.values(EXPOOL).find((e) => e.webp && !e.custom && !is3d(exSlug(EX_OLD_NAME[e.name] || e.name)) && Number.isInteger(EX_ANIM[exSlug(EX_OLD_NAME[e.name] || e.name)])) || EXPOOL['Barbell bench press'];
      const animSlug = exSlug(EX_OLD_NAME[animEx.name] || animEx.name);
      const build = (lift = ex) => { ST.day = 'push'; ST.exi = 0; ST.sd = [{ ex: { ...lift }, sets: [{ w: 60, r: 8, t: 'x', done: false }], sugDone: true }]; showExInstructions(lift.name); };
      build();
      const box = document.querySelector('#exinfo-pic .ex-imgbox'), loop = box && box.querySelector('.ex-loop');
      const info = {
        fn: typeof exLoopSeq === 'function' ? [exLoopSeq('zz-none'), exLoopSeq(listed.find((k) => EX_LOOP[k] === 'a') || ''), exLoopSeq(listed.find((k) => EX_LOOP[k] === 'c') || '')] : null,
        n: listed.length, bad: listed.filter((k) => !own.has(k) || !/^[ca]$/.test(EX_LOOP[k])),
        hasLoop: !!loop, seq: loop && loop.getAttribute('data-seq'), want: typeof exLoopSeq === 'function' ? exLoopSeq(slug) : null,
        anim: loop ? getComputedStyle(loop).animationName : null,
        bg: loop ? loop.style.backgroundImage : null,
        bgSlug: slug,
        animSlug,
        toggles: box ? box.querySelectorAll('.ex-loop-toggle').length : 0,
        labelled: box ? [...box.querySelectorAll('.ex-loop-toggle')].every((b) => (b.getAttribute('aria-label') || '').trim().length > 3) : false,
      };
      const t = box && box.querySelector('.ex-loop-toggle'); if (t) { t.click(); info.afterToggle = document.querySelector('#exinfo-pic .ex-imgbox').classList.contains('ex-flat'); build(); info.persists = document.querySelector('#exinfo-pic .ex-imgbox').classList.contains('ex-flat'); document.querySelector('#exinfo-pic .ex-loop-toggle').click(); info.back = !document.querySelector('#exinfo-pic .ex-imgbox').classList.contains('ex-flat'); }
      const cust = { ...ex, name: 'My custom move', custom: true, webp: false }; ST.sd = [{ ex: cust, sets: [{ w: 1, r: 1, t: 'x', done: false }], sugDone: true }]; showExInstructions(cust.name);
      info.customHasLoop = !!document.querySelector('#exinfo-pic .ex-loop');
      const offEx = Object.values(EXPOOL).find((e) => { const s = exSlug(EX_OLD_NAME[e.name] || e.name); return e.webp && !e.custom && !is3d(s) && !Number.isInteger(EX_ANIM[s]) && EX_LOOP_OFF[s]; });
      info.offName = offEx ? offEx.name : ''; if (offEx) build(offEx);
      info.offHasLoop = !!document.querySelector('#exinfo-pic .ex-loop');
      build(animEx);
      return info;
    });
    const lp = (name, actual, expected) => results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    lp('loop: exLoopSeq gives p by default, a and c for listed slugs', L.fn, ['p', 'a', 'c']);
    lp('loop: only built-in picture slugs are listed, each as c or a', L.bad, []);
    lp('loop: the c and a lists are long enough to be real (>300)', L.n > 300, true);
    lp('loop: an expanded built-in picture has a loop panel with its sequence', [L.hasLoop, L.seq === L.want], [true, true]);
    lp('loop: the loop animates (animation-name set)', /^exl-[pca]$/.test(L.anim || ''), true);
    lp('loop: the loop panel draws the usual three-panel picture', (L.bg || '').includes(`images/exercises/${L.bgSlug}.webp`), true);
    lp('loop: one labelled toggle, switches to the strip, is remembered next render, and switches back', [L.toggles, L.labelled, L.afterToggle, L.persists, L.back], [1, true, true, true, true]);
    lp('loop: a custom exercise has no loop', L.customHasLoop, false);
    lp('loop: an uneven-panel exercise (EX_LOOP_OFF) has no loop', [!!L.offName, L.offHasLoop], [true, false]);
    const sprite = page.locator('#exinfo-pic .ex-loop[data-seq="n"]');
    const spriteStyle = await sprite.getAttribute('style', { timeout: 3000 }).catch(() => '');
    lp('loop: an animated drawn lift plays its approved 12-frame sprite', (spriteStyle || '').includes(`images/exercises/anim/${L.animSlug}.webp`), true);
    await page.evaluate(() => closeExInfo());
  }

  // ── Plate Stack pure engine ──
  const psRes = await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    let s = 42;
    const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };

    // Every piece turns and stays in bounds at both walls and on the floor;
    // verify return value, shape change for non-symmetric pieces, 4 turns restore shape, and wall kick happens.
    let boundsOK = true, turnRetOK = true, shapeChangedOK = true, fourTurnOK = true, kickOK = false;
    for (let p = 0; p < PS_BASE_PIECES.length; p++) {
      // Mid-board rotation check
      {
        const g = psNew(rng);
        g.cur = p; g.rot = 0; g.x = 2; g.y = 4;
        const startCells = JSON.stringify(psCells(g.cur, g.rot));
        const r1 = psTurn(g);
        if (r1 !== true) turnRetOK = false;
        const rot1Cells = JSON.stringify(psCells(g.cur, g.rot));
        if (p !== 3 && rot1Cells === startCells) shapeChangedOK = false;
        for (let t = 1; t < 4; t++) {
          if (psTurn(g) !== true) turnRetOK = false;
        }
        if (JSON.stringify(psCells(g.cur, g.rot)) !== startCells) fourTurnOK = false;
      }
      for (const wall of ['left', 'right', 'floor']) {
        const g = psNew(rng);
        g.cur = p; g.rot = 0;
        if (wall === 'left') { g.x = 0; g.y = 4; }
        else if (wall === 'right') { g.x = PS_COLS - psWidth(p, 0); g.y = 4; }
        else { g.x = 2; g.y = PS_ROWS - psHeight(p, 0); }
        for (let t = 0; t < 4; t++) {
          // a flat piece on the floor may be refused (only one row of lift is allowed)
          if (psTurn(g) !== true && wall !== 'floor') turnRetOK = false;
          for (const [dx, dy] of psCells(g.cur, g.rot)) {
            const cx = g.x + dx, cy = g.y + dy;
            if (cx < 0 || cx >= PS_COLS || cy < 0 || cy >= PS_ROWS) boundsOK = false;
          }
        }
      }
    }
    // Explicit wall kick check: vertical bar of 4 (piece 2, rot 1) at right wall (x=7) must shift left on turn
    {
      const g = psNew(rng);
      g.cur = 2; g.rot = 1; g.x = PS_COLS - 1; g.y = 4;
      const x0 = g.x;
      if (psTurn(g) === true && g.x < x0 && g.rot === 2) kickOK = true;
    }
    check('Plate Stack: every piece turns and stays in bounds at walls and floor', [boundsOK, turnRetOK, shapeChangedOK, fourTurnOK, kickOK], [true, true, true, true, true]);

    // Highest row helper
    {
      const g = psNew(rng);
      const h0 = psHighestRow(g);
      g.board[13][2] = 1;
      const h1 = psHighestRow(g);
      check('Plate Stack: psHighestRow reports 0 when empty and row height from bottom', [h0, h1], [0, 3]);
    }

    // Single and multiple row clears with right shift
    {
      const g = psNew(rng);
      g.board = psEmptyBoard();
      // Row 15 full, row 14 has a marker at col 0
      for (let x = 0; x < PS_COLS; x++) g.board[15][x] = 1;
      g.board[14][0] = 2;
      g.board[15][3] = 0; // leave hole filled by square/bar
      g.cur = 0; g.rot = 1; g.x = 3; g.y = 12; // vertical bar of 3 filling col 3 rows 12,13,14? wait: row 15 hole
      g.y = 13; // vertical bar of 3 fills (3,13),(3,14),(3,15)
      const r = psDrop(g, rng);
      check('Plate Stack: single row clear shifts upper rows down', [r.cleared, g.rows, g.board[15][0], g.board[15][3]], [1, 1, 2, 1]);
    }
    {
      const g = psNew(rng);
      g.board = psEmptyBoard();
      for (let y = 13; y <= 15; y++) { for (let x = 0; x < PS_COLS; x++) g.board[y][x] = 1; g.board[y][4] = 0; }
      g.board[12][2] = 5;
      g.cur = 0; g.rot = 1; g.x = 4; g.y = 0; // vertical bar of 3
      const r = psDrop(g, rng);
      check('Plate Stack: multiple row clear shifts upper rows down by cleared count', [r.cleared, g.rows, g.board[15][2], g.board[12][2]], [3, 3, 5, 0]);
    }

    // Speed curve and floor
    check('Plate Stack: speed curve and floor', [psSpeed(0), psSpeed(9), psSpeed(10), psSpeed(20), psSpeed(90), psSpeed(100), psSpeed(200)], [900, 900, 840, 780, 360, 350, 350]);

    // Game over when spawn is blocked
    {
      const g = psNew(rng);
      g.board = psEmptyBoard();
      for (let x = 0; x < PS_COLS; x++) g.board[0][x] = 1;
      g.board[0][0] = 0;
      g.cur = 3; g.rot = 0; g.x = 0; g.y = 1;
      const r = psDrop(g, rng);
      check('Plate Stack: game over when next piece cannot spawn', r.over && g.over, true);
    }

    // Bag gives each piece once per eight
    {
      const g = psNew(rng);
      const seen = [g.cur, g.next];
      for (let i = 0; i < 6; i++) seen.push(psDrawNext(g, rng));
      check('Plate Stack: bag gives each of the 8 pieces once per eight', seen.slice().sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
    }

    // Pack / unpack round trip
    {
      const g = psNew(rng);
      g.board[15][0] = 3; g.board[14][7] = 6; g.rows = 12;
      const packed = psPack(g);
      const unpacked = psUnpack(packed);
      check('Plate Stack: pack/unpack round trip preserves state', psPack(unpacked), packed);
    }

    // At least six malformed saves return null
    {
      const good = psPack(psNew(rng));
      const bads = [
        null,
        [],
        { ...good, b: '000' },                       // wrong board length
        { ...good, b: '9'.repeat(128) },             // cell out of range
        { ...good, c: 8 },                           // invalid piece index
        { ...good, r: 4 },                           // invalid rotation
        { ...good, x: -5 },                          // out-of-bounds current piece
        { ...good, q: [0, 0] },                      // duplicate in bag
        (() => { const b = good.b.split(''); b[good.y * PS_COLS + good.x + psCells(good.c, good.r)[0][0]] = '1'; return { ...good, b: b.join('') }; })() // overlapping current piece
      ];
      check('Plate Stack: malformed saves all return null', bads.map(x => psUnpack(x) === null).every(Boolean), true);
    }

    // Day rule: same day, yesterday 3 h ago, yesterday 5 h ago
    {
      const now = Date.UTC(2026, 11, 28, 1, 0, 0);
      const h3 = now - 3 * 3600 * 1000;
      const h5 = now - 5 * 3600 * 1000;
      check('Plate Stack: day rule keeps same day and <4h across midnight, resets >=4h',
        [psKeepBoard('2026-12-28', h5, '2026-12-28', now), psKeepBoard('2026-12-27', h3, '2026-12-28', now), psKeepBoard('2026-12-27', h5, '2026-12-28', now)],
        [true, true, false]);
    }
    // Day rule loaded in memory: across midnight <4h keeps board, resets best today via dayBase
    {
      const g = psNew(rng);
      g.board[15][0] = 2; g.rows = 10;
      PS.loaded = true; PS.disposed = true; PS.open = false;
      PS.g = g; PS.best = 10; PS.dayBase = 0;
      const t0 = Date.UTC(2026, 11, 27, 23, 0, 0);
      PS.dk = '2026-12-27'; PS.lastTs = t0;
      psCheckDay(t0 + 2 * 3600 * 1000, '2026-12-28');
      const keptRows = PS.g.rows, keptCell = PS.g.board[15][0], bestAfter = PS.best, baseAfter = PS.dayBase;
      PS.g.rows = 12; psUpdateBest();
      const bestNewDay = PS.best;
      psCheckDay(t0 + 6 * 3600 * 1000, '2026-12-29');
      check('Plate Stack: loaded day rule resets best today within 4h and empties board after 4h',
        [keptRows, keptCell, bestAfter, baseAfter, bestNewDay, PS.g.rows, PS.best, PS.dayBase],
        [10, 2, 0, 10, 2, 0, 0, 0]);
      PS.disposed = false; PS.loaded = false;
    }
    // Day rule cold load: yesterday <4h keeps board, resets best today via dayBase
    {
      const g = psNew(rng);
      g.board[15][1] = 3; g.rows = 7;
      const yest = new Date(Date.now() - 3600 * 1000);
      const ydk = dkey(yest);
      const fakeYesterday = ydk === dkey(new Date()) ? '1999-12-31' : ydk;
      const payload = { v: PS_SAVE_VER, dk: fakeYesterday, ts: Date.now() - 3600 * 1000, g: psPack(g), rows: 7, best: 7, dayBase: 0, auto: 0 };
      const orig = localStorage.getItem(PS_KEY);
      localStorage.setItem(PS_KEY, JSON.stringify(payload));
      PS.loaded = false;
      psEnsureLoaded();
      const coldRes = [PS.g.rows, PS.g.board[15][1], PS.best, PS.dayBase];
      if (orig === null) localStorage.removeItem(PS_KEY); else localStorage.setItem(PS_KEY, orig);
      PS.loaded = false;
      check('Plate Stack: cold load across midnight within 4h keeps board and resets best today', coldRes, [7, 3, 0, 7]);
    }
    return out;
  });
  results.push(...psRes);

  const f1Res = await page.evaluate(() => {
    const out = [];
    const check = (name, actual, expected) => out.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const origLang = CFG.lang, origUnit = CFG.unit;
    const origAlert = window.alert; let lastAlert = '';
    window.alert = (m) => { lastAlert = String(m); };
    try {
      // #4 & #13: restStatusLine numbers work sets ignoring warm-ups, names warm-ups, and drops "next exercise" on last set of last exercise
      CFG.lang = 'en';
      const wuSets = [{ t: 'w', w: 20, r: 10 }, { t: 'x', w: 60, r: 8 }, { t: 'x', w: 60, r: 8 }];
      check('restStatusLine: warm-up done names warm-up and next work set 1', restStatusLine(0, wuSets[0], wuSets[1], false, false, wuSets, true), 'Warm-up done — rest before set 1');
      check('restStatusLine: work set after warm-up is Set 1, not Set 2', restStatusLine(1, wuSets[1], wuSets[2], false, false, wuSets, true), 'Set 1 done — rest before set 2');
      check('restStatusLine: last set of last exercise omits next exercise', /next exercise/i.test(restStatusLine(2, wuSets[2], null, true, false, wuSets, false)), false);
      check('restStatusLine: last set before another exercise mentions next exercise', /next exercise/i.test(restStatusLine(2, wuSets[2], null, true, false, wuSets, true)), true);

      // #5: singular 1 set in Balance
      check('i18n: cl_balance_set_1 uses singular in English', t('cl_balance_set_1').replace('{n}', 1), '1 set');

      // #12 & F2 #8: every distinct exercise note has a display translation in en/ja/ko (including assist weight)
      const allNotes = [...new Set(Object.values(EXPOOL).map(e => e && e.note).filter(Boolean))].sort();
      const missingNotes = [];
      for (const note of allNotes) {
        CFG.lang = 'en';
        const enL = exNoteLabel(note);
        CFG.lang = 'ja';
        const jaL = exNoteLabel(note);
        CFG.lang = 'ko';
        const koL = exNoteLabel(note);
        if (!enL || !jaL || jaL === note || !koL || koL === note) missingNotes.push({ note, enL, jaL, koL });
      }
      CFG.lang = 'en';
      check('exNoteLabel: every distinct note in exercises.js translates in ja and ko', allNotes.includes('assist weight') && missingNotes.length === 0, true);

      // #14, #15, #23, #29: copy fixes
      check('i18n: ja wk_back_to does not read as Back button', STRINGS.ja.wk_back_to !== '戻る：', true);
      check('i18n: ko wk_back_to does not read as Back button', STRINGS.ko.wk_back_to !== '돌아가기:', true);
      check('i18n: ja split_ul_desc does not say lower body twice', (STRINGS.ja.split_ul_desc.match(/下半身/g) || []).length === 2 && !STRINGS.ja.split_ul_desc.includes('下半身B(下半身)'), true);
      const koEulReul = Object.keys(STRINGS.ko).filter(k => String(STRINGS.ko[k]).includes('을(를)'));
      check('i18n: no Korean 을(를) placeholders remain', koEulReul, []);
      check('i18n: a2hs non-iPhone banner does not mention Safari', ['en', 'ja', 'ko'].every(l => !/Safari/i.test(STRINGS[l].a2hs_body) && !/Safari/i.test(STRINGS[l].a2hs_steps)), true);
      check('i18n: rest choices localized in ja and ko', STRINGS.ja.rest_120s === '2分' && STRINGS.ko.rest_120s === '2분', true);

      // #11: superset & circuit strings in ja/ko
      check('i18n: superset & circuit headers/banners translated in ja/ko', ['de_superset_hdr', 'de_circuit_hdr', 'wk_superset_banner', 'wk_circuit_banner'].every(k => STRINGS.ja[k] !== STRINGS.en[k] && STRINGS.ko[k] !== STRINGS.en[k]), true);

      // #3: summary counts only exercises with a done set; session editor labels skipped sets
      ST.day = 'fullbody'; ST.t0 = Date.now() - 10000; ST.es = 10;
      ST.sd = [
        { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: true }] },
        { ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true }, sets: [{ w: 0, r: 45, t: 'x', done: false }] }
      ];
      ST.pendingRec = buildRec();
      submitFeel('good');
      check('summary: counts only exercises with a done set', gid('su-ex').textContent, '1');
      const idx = ST.history.length - 1;
      openSession(idx);
      const hasNotDone = !!document.querySelector('#se-list .sr.not-done .sr-skip-lbl');
      const srAria = document.querySelector('#se-list .sr.not-done input')?.getAttribute('aria-label') || '';
      check('session edit: undone set has visual and screen-reader not-done label', hasNotDone && srAria.includes('Not done'), true);
      ST.history.pop(); recomputePRs(); recomputeBadges();

      // #8 & #9: notes saved to gp_wip before rating / first set
      ST.day = 'fullbody'; ST.exi = 0; ST.t0 = Date.now();
      ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: false }] }];
      updExNote('seat 4', true);
      const wipExNote = JSON.parse(localStorage.getItem('gp_wip') || '{}').sd?.[0]?.userNote;
      check('exercise note: saved to gp_wip before first logged set', wipExNote, 'seat 4');
      ST.pendingRec = buildRec();
      updFeelNote('left knee sore', true);
      const wipFeelNote = JSON.parse(localStorage.getItem('gp_wip') || '{}').pendingRec?.note;
      check('session note: saved to gp_wip before rating is chosen', wipFeelNote, 'left knee sore');
      ST.pendingRec = null;

      // #20 & F2 #4: doExNow jumps immediately, keeps supersets intact, preserves Watch IDs/notes, remaps indexes
      ST.day = 'fullbody'; ST.exi = 0; ST.restEnd = Date.now() + 60000;
      ST.sd = [
        { ex: { name: 'Machine leg press', mg: 'quads', baseW: 0, equip: 'machine', sessionId: 0 }, sets: [{ w: 100, r: 10, t: 'x', done: true }, { w: 100, r: 10, t: 'x', done: false }] },
        { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', sessionId: 1 }, sets: [{ w: 60, r: 8, t: 'x', done: false }] },
        { ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true, sessionId: 2 }, sets: [{ w: 0, r: 45, t: 'x', done: false }] }
      ];
      openMidWorkoutEdit();
      ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Forearm plank');
      doExNow();
      check('doExNow: jumps immediately with logged sets & sets left and ends rest', ST.sd[ST.exi].ex.name === 'Forearm plank' && ST.restEnd === null, true);
      const lp = ST.sd.find(it => it.ex.name === 'Machine leg press');
      check('doExNow: keeps unfinished exercise reachable with logged set intact', !!lp && ST.sd.indexOf(lp) === ST.exi + 1 && lp.sets[0].done === true && lp.sets[1].done === false, true);

      // F2 #4: A-B superset case from review (choosing B leaves A-B intact and does not link A to C)
      ST.day = 'fullbody'; ST.exi = 0; ST.manualFeelId = null;
      ST.sd = [
        { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ w: 60, r: 8, t: 'x', done: true }, { w: 60, r: 8, t: 'x', done: false }] },
        { ex: { name: 'Barbell row', mg: 'back', baseW: 20, equip: 'barbell', linkNext: false }, sets: [{ w: 50, r: 8, t: 'x', done: false }] },
        { ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true, linkNext: false }, sets: [{ w: 0, r: 45, t: 'x', done: false }] }
      ];
      openMidWorkoutEdit();
      ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Barbell row');
      doExNow();
      check('doExNow superset A-B: keeps order and links intact, only moves exi to B', ST.sd.map(it => it.ex.name).join(',') === 'Barbell bench press,Barbell row,Forearm plank' && ST.exi === 1 && ST.sd[0].ex.linkNext === true && ST.sd[1].ex.linkNext === false, true);

      // F2 #4: moving a different superset [D, E] ahead of unfinished [A, B] keeps groups & preserves item IDs
      ST.day = 'fullbody'; ST.exi = 0; ST.manualFeelId = null;
      ST.sd = [
        { u: 'a', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true, doWU: true }, sets: [{ u: 'as1', w: 60, r: 8, t: 'x', done: true }, { u: 'as2', w: 60, r: 8, t: 'x', done: false }] },
        { u: 'b', ex: { name: 'Barbell row', mg: 'back', baseW: 20, equip: 'barbell', linkNext: false, doWU: true }, sets: [{ u: 'bs1', w: 50, r: 8, t: 'x', done: false }] },
        { u: 'c', ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true, linkNext: false, doWU: false }, sets: [{ u: 'cs1', w: 0, r: 45, t: 'x', done: false }] },
        { u: 'd', ex: { name: 'Overhead press', mg: 'shoulders', baseW: 20, equip: 'barbell', linkNext: true, doWU: true }, sets: [{ u: 'ds1', w: 40, r: 8, t: 'x', done: false }] },
        { u: 'e', ex: { name: 'Lateral raise', mg: 'shoulders', baseW: 0, equip: 'dumbbell', linkNext: false, doWU: false }, sets: [{ u: 'es1', w: 10, r: 12, t: 'x', done: false }] }
      ];
      ST.sd.forEach(it => { it.ex.doWU = undefined; });
      const withWU = addWarmupFlags(ST.sd.map(it => it.ex));
      ST.sd.forEach((it, idx) => { it.ex = withWU[idx]; });
      openMidWorkoutEdit();
      ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Lateral raise');
      doExNow();
      check('doExNow superset D-E: moves group together, sets exi to E, preserves links and item IDs', ST.sd.map(it => it.u).join(',') === 'd,e,a,b,c' && ST.exi === 1 && ST.sd[0].ex.linkNext === true && ST.sd[1].ex.linkNext === false && ST.sd[2].ex.linkNext === true && ST.sd[3].ex.linkNext === false && ST.manualFeelId === null, true);

      // F2 #4: same muscle group jump preserves item object, Watch IDs and userNote
      ST.day = 'fullbody'; ST.exi = 0;
      const chest2 = { u: 'watch-chest-2', userNote: 'keep elbows in', ex: { name: 'Dumbbell bench press', mg: 'chest', baseW: 0, equip: 'dumbbell', doWU: false }, sets: [{ u: 'set-c2-1', w: 20, r: 10, t: 'x', done: false }] };
      ST.sd = [
        { u: 'watch-chest-1', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', doWU: true }, sets: [{ u: 'set-c1-1', w: 60, r: 8, t: 'x', done: true }, { u: 'set-c1-2', w: 60, r: 8, t: 'x', done: false }] },
        chest2
      ];
      openMidWorkoutEdit();
      ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Dumbbell bench press');
      doExNow();
      check('doExNow same muscle group: preserves item u, set u and userNote', ST.sd[ST.exi] === chest2 && ST.sd[ST.exi].u === 'watch-chest-2' && ST.sd[ST.exi].sets[0].u === 'set-c2-1' && ST.sd[ST.exi].userNote === 'keep elbows in', true);

      // F2 #5: running hold stopped and elapsed seconds stored in original set (not logged) on jump and Done
      ST.day = 'fullbody'; ST.exi = 0;
      const plankItem = { ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true }, sets: [{ w: 0, r: 0, t: 'x', done: false }] };
      ST.sd = [
        plankItem,
        { ex: { name: 'Machine leg press', mg: 'quads', baseW: 0, equip: 'machine' }, sets: [{ w: 100, r: 10, t: 'x', done: false }] }
      ];
      HOLD_IDX = 0; HOLD_START = Date.now() - 12000;
      openMidWorkoutEdit();
      ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Machine leg press');
      doExNow();
      check('doExNow running hold: stops timer, saves elapsed seconds, leaves set unlogged', HOLD_IDX === null && plankItem.sets[0].r >= 11 && plankItem.sets[0].r <= 15 && plankItem.sets[0].done === false, true);
      ST.exi = 0; plankItem.sets[0].r = 0;
      ST.sd = [plankItem, { ex: { name: 'Machine leg press', mg: 'quads', baseW: 0, equip: 'machine' }, sets: [{ w: 100, r: 10, t: 'x', done: false }] }];
      HOLD_IDX = 0; HOLD_START = Date.now() - 9000;
      openMidWorkoutEdit();
      ST.editList.reverse();
      closeDayEdit();
      check('closeDayEdit running hold with changed order: stops timer, saves elapsed seconds, leaves set unlogged', HOLD_IDX === null && plankItem.sets[0].r >= 8 && plankItem.sets[0].r <= 12 && plankItem.sets[0].done === false, true);

      // #26 & #27: day editor clamping and weight upper limit (1000 kg / 2200 lbs)
      CFG.unit = 'kg';
      ST.editDay = 'fullbody'; ST.editMid = false;
      ST.editList = [{ name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', plannedSets: 3, plannedR: 10, plannedW: 60, plannedWAt: 1 }];
      updPlannedEx(0, 'sets', '999');
      updPlannedEx(0, 'w', '-50');
      check('day editor: clamps 999 sets to 8 and -50 kg to 0', ST.editList[0].plannedSets === 8 && ST.editList[0].plannedW === 0, true);
      ST.editList[0].plannedSets = 5;
      updPlannedEx(0, 'sets', '');
      check('day editor: empty sets restores previous value', ST.editList[0].plannedSets, 5);
      ST.editList[0].plannedW = 60; lastAlert = '';
      updPlannedEx(0, 'w', '1500');
      check('day editor: refuses weight > 1000 kg and keeps previous value', ST.editList[0].plannedW === 60 && lastAlert.includes('1000kg'), true);
      ST.day = 'fullbody'; ST.exi = 0;
      ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: false }] }];
      lastAlert = '';
      updSet(0, '999999');
      check('workout: refuses weight > 1000 kg and keeps previous value', ST.sd[0].sets[0].w === 60 && lastAlert.includes('1000kg'), true);
      CFG.unit = 'lbs'; lastAlert = '';
      updSet(0, '2500');
      check('workout: refuses weight > 2200 lbs in lbs mode', ST.sd[0].sets[0].w === 60 && lastAlert.includes('2200lbs'), true);
      CFG.unit = 'kg';
      // F2 #3: updBWMag refuses weight > 1000 kg without throwing
      ST.sd = [{ ex: { name: 'Pull-ups', mg: 'back', baseW: 0, equip: 'bodyweight', note: 'bodyweight' }, sets: [{ w: -10, r: 8, t: 'x', done: false }] }];
      lastAlert = '';
      updBWMag(0, '1500');
      check('workout: updBWMag refuses weight > 1000 kg and keeps previous value', ST.sd[0].sets[0].w === -10 && lastAlert.includes('1000kg'), true);

      // F2 #6: session edit preserves negative (assisted) weights for bodyweight exercises
      ST.editSessionData = { exercises: [{ name: 'Pull-ups', sets: [{ w: -20, r: 8, done: true }] }] };
      updSessionSet(0, 0, 'w', '-15');
      const bwKeptNeg = ST.editSessionData.exercises[0].sets[0].w;
      lastAlert = '';
      updSessionSet(0, 0, 'w', '-1500');
      const bwRefusedNeg = ST.editSessionData.exercises[0].sets[0].w;
      check('session edit: bodyweight keeps -20 to -15 and refuses -1500', bwKeptNeg === -15 && bwRefusedNeg === -15 && lastAlert.includes('1000kg'), true);
      ST.editSessionData = { exercises: [{ name: 'Barbell bench press', sets: [{ w: 80, r: 8, done: true }] }] };
      lastAlert = '';
      updSessionSet(0, 0, 'w', '5000');
      check('session edit: refuses weight > 1000 kg and keeps previous value', ST.editSessionData.exercises[0].sets[0].w === 80 && lastAlert.length > 0, true);
      updSessionSet(0, 0, 'w', '-10');
      check('session edit: non-bodyweight clamps negative weight to 0', ST.editSessionData.exercises[0].sets[0].w, 0);
      ST.editSessionData = null;

      // F2 #7: pending notes flushed on visibilitychange to hidden
      ST.day = 'fullbody'; ST.exi = 0; ST.t0 = Date.now();
      ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: false }] }];
      updExNote('flush on hide');
      ST.pendingRec = buildRec();
      updFeelNote('session flush on hide');
      const origVis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        if (origVis) Object.defineProperty(document, 'visibilityState', origVis);
        else delete document.visibilityState;
      }
      const flushedWip = JSON.parse(localStorage.getItem('gp_wip') || '{}');
      check('notes: visibilitychange to hidden flushes pending exercise and session notes', flushedWip.sd?.[0]?.userNote === 'flush on hide' && flushedWip.pendingRec?.note === 'session flush on hide', true);
      ST.pendingRec = null;

      // #28: onboarding body weight bounds
      OB.unit = 'kg'; OB.exp = 'beginner'; OB.step = 2;
      gid('ob-bw').value = '725';
      obNext(2);
      check('onboarding: refuses 725 kg body weight with inline message', OB.step === 2 && gid('ob-bw-err').style.display === 'block', true);

      // #31: exercise search (multi-word any order, full-width, hyphens, old name, ja/ko)
      CFG.lang = 'en';
      ST.swapSearch = 'press bench';
      renderSwapParts();
      const sOrder = gid('sw-parts').innerHTML.includes('Barbell bench press');
      ST.swapSearch = 'ＢＥＮＣＨ';
      renderSwapParts();
      const sFull = gid('sw-parts').innerHTML.includes('Barbell bench press');
      ST.swapSearch = 'push up';
      renderSwapParts();
      const sHyphen = gid('sw-parts').innerHTML.includes('Push-up');
      ST.swapSearch = 'Flat barbell bench press';
      renderSwapParts();
      const sOld = gid('sw-parts').innerHTML.includes('Barbell bench press');
      CFG.lang = 'ja';
      const jaTarget = Object.keys(EX_NAMES_JA).find(n => EXPOOL[n] && EX_NAMES_JA[n]);
      ST.swapSearch = jaTarget ? EX_NAMES_JA[jaTarget] : '';
      renderSwapParts();
      const sJa = !jaTarget || gid('sw-parts').innerHTML.includes(jaTarget);
      check('exercise search: word order, full-width, hyphens, old name, and ja name', sOrder && sFull && sHyphen && sOld && sJa, true);
      ST.day = null; ST.editDay = null; ST.editList = []; clearInProgress();

      // Choice 1: unlogged set propagation (earlier + later, same type only, pyramid & hold exceptions)
      CFG.setStyle = 'straight'; CFG.unit = 'kg'; CFG.gymPlates = {}; CFG.gymDumbbells = [];
      ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now();
      ST.sd = [{
        ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' },
        sets: [
          { t: 'w', w: 30, r: 10, done: false },
          { t: 'w', w: 30, r: 10, done: false },
          { t: 'x', w: 60, r: 8, done: true },
          { t: 'x', w: 60, r: 8, done: false },
          { t: 'x', w: 60, r: 8, done: false },
          { t: 'x', w: 60, r: 8, done: false },
          { t: 'd', w: 40, r: 8, done: false },
          { t: 'd', w: 40, r: 8, done: false }
        ]
      }];
      updSet(4, 70);
      updRep(4, 12);
      const sProp = ST.sd[0].sets;
      check('set propagation (straight): weight/reps spread to earlier and later unlogged sets of same type only',
        [sProp[0].w, sProp[1].w, sProp[2].w, sProp[3].w, sProp[4].w, sProp[5].w, sProp[6].w, sProp[7].w,
         sProp[0].r, sProp[1].r, sProp[2].r, sProp[3].r, sProp[4].r, sProp[5].r, sProp[6].r, sProp[7].r],
        [30, 30, 60, 70, 70, 70, 40, 40,
         10, 10, 8, 12, 12, 12, 8, 8]);
      updSet(1, 35); updRep(1, 6);
      check('set propagation (warm-up): spreads to earlier unlogged warm-up only',
        [sProp[0].w, sProp[0].r, sProp[3].w, sProp[6].w], [35, 6, 70, 40]);
      updSet(4, ''); updRep(4, ''); updBWMag(4, '');
      check('an emptied weight or reps field keeps its number, on every set',
        [sProp[3].w, sProp[4].w, sProp[5].w, sProp[3].r, sProp[4].r, sProp[5].r], [70, 70, 70, 12, 12, 12]);
      updSet(7, 45); updRep(7, 15);
      check('set propagation (drop set): spreads to earlier unlogged drop set only',
        [sProp[6].w, sProp[6].r, sProp[0].w, sProp[3].w], [45, 15, 35, 70]);

      // Pyramid exception
      CFG.setStyle = 'pyramid';
      ST.sd = [{
        ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' },
        sets: [
          { t: 'w', w: 30, r: 10, done: false },
          { t: 'x', w: 60, r: 12, done: false },
          { t: 'x', w: 62.5, r: 10, done: false },
          { t: 'x', w: 65, r: 8, done: false }
        ]
      }];
      updSet(1, 70);
      updRep(1, 14);
      const sPyr = ST.sd[0].sets;
      check('set propagation (pyramid): first work set weight ramps later unlogged sets; reps do not spread',
        [sPyr[0].w, sPyr[1].w, sPyr[2].w, sPyr[3].w, sPyr[2].r, sPyr[3].r],
        [30, 70, pyramidWeight(ST.sd[0].ex, 70, 1), pyramidWeight(ST.sd[0].ex, 70, 2), 10, 8]);
      updSet(2, 80);
      check('set propagation (pyramid): non-first work set weight does not spread',
        [sPyr[1].w, sPyr[2].w, sPyr[3].w], [70, 80, pyramidWeight(ST.sd[0].ex, 70, 2)]);
      CFG.setStyle = 'straight';

      // Hold exception
      ST.sd = [{
        ex: { name: 'Barbell overhead hold', mg: 'shoulders', baseW: 20, equip: 'barbell', holdSecs: true },
        sets: [
          { t: 'x', w: 20, r: 30, done: false },
          { t: 'x', w: 20, r: 30, done: false },
          { t: 'x', w: 20, r: 30, done: false }
        ]
      }];
      updSet(1, 25);
      updRep(1, 45);
      const sHold = ST.sd[0].sets;
      check('set propagation (hold): weight spreads earlier and later; seconds do not spread',
        [sHold[0].w, sHold[1].w, sHold[2].w, sHold[0].r, sHold[1].r, sHold[2].r],
        [25, 25, 25, 30, 45, 30]);

      // Choice 4: superset/circuit end starts normal rest with derived pendingRatings, skip per exercise, gp_wip restore
      ST.restEnd = null; ST.restInfo = null; ST.manualFeelId = null; ST.restRated = false;
      CFG.prefRest = 90; CFG.lang = 'en';
      ST.sd = [
        { u: 'ga', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ u: 'ga1', t: 'x', w: 60, r: 8, done: true }] },
        { u: 'gb', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'gb1', t: 'x', w: 12, r: 10, done: false }] },
        { u: 'gc', ex: { name: 'Barbell squat', mg: 'quads', baseW: 40, equip: 'barbell', linkNext: false }, sets: [{ u: 'gc1', t: 'x', w: 80, r: 5, done: false }] }
      ];
      ST.exi = 1;
      dset(0);
      check('superset end: starts normal rest with first unrated exercise and group status line',
        [!!ST.restEnd, ST.restTotal, pendingRatings(ST.exi).map(x => x.u), gid('r-feel').style.display, /Barbell bench press/.test(gid('r-feel-q').textContent), gid('r-sl').textContent],
        [true, 90, ['ga', 'gb'], 'block', true, 'Superset done — rest before next exercise']);
      restRate('hard');
      check('superset end: rating first exercise shows second unrated exercise while rest continues',
        [ST.sd[0].exFeel, ST.sd[0].asked, pendingRatings(ST.exi).map(x => x.u), !!ST.restEnd, /Dumbbell curl/.test(gid('r-feel-q').textContent)],
        ['hard', true, ['gb'], true, true]);
      // Restore mid-rest with one of two rated
      saveInProgress();
      ST.restEnd = null; ST.restInfo = null;
      restoreInProgress();
      check('superset end: gp_wip restore mid-rest resumes with remaining unrated exercise',
        [!!ST.restEnd, pendingRatings(ST.exi).map(x => x.u), /Dumbbell curl/.test(gid('r-feel-q').textContent)],
        [true, ['gb'], true]);
      // Skip rest with B still unrated -> asks B on exfeel, then opens C
      skip();
      check('superset end: skipping rest asks remaining unrated exercise on exfeel',
        [gid('s-exfeel').classList.contains('active'), pendingRatings(ST.exi).map(x => x.u)], [true, ['gb']]);
      submitExFeel('good');
      check('superset end: finishing exfeel opens exercise after group',
        [gid('s-wo').classList.contains('active'), ST.exi, ST.sd[1].asked], [true, 2, true]);
      // Skip rating per exercise during rest
      ST.sd[0].exFeel = null; delete ST.sd[0].asked; ST.sd[1].exFeel = null; delete ST.sd[1].asked;
      ST.sd[1].sets[0].done = false;
      ST.exi = 1;
      dset(0);
      restRate(null);
      check('superset end: skip rating advances to next exercise in group without setting exFeel',
        [ST.sd[0].exFeel, ST.sd[0].asked, pendingRatings(ST.exi).map(x => x.u), /Dumbbell curl/.test(gid('r-feel-q').textContent)],
        [null, true, ['gb'], true]);
      skip();
      check('superset end: skipped exercise is not re-asked on exfeel after rest',
        [gid('s-exfeel').classList.contains('active'), pendingRatings(ST.exi).map(x => x.u)], [true, ['gb']]);
      // Un-log a set clears asked (keeps exFeel)
      ST.sd[0].exFeel = 'good'; ST.sd[0].asked = true; ST.sd[0].sets[0].done = true;
      ST.exi = 0;
      dset(0);
      check('un-log clears asked and keeps exFeel', [ST.sd[0].asked, ST.sd[0].exFeel], [undefined, 'good']);
      // Adding a work set clears asked (keeps exFeel)
      ST.sd[0].asked = true; ST.sd[0].sets[0].done = true;
      addWorkSet();
      check('addWorkSet clears asked and keeps exFeel', [ST.sd[0].asked, ST.sd[0].exFeel], [undefined, 'good']);
      // 3-exercise circuit status line (with and without next exercise)
      check('restStatusLine: 3-exercise circuit text with and without next exercise',
        [restStatusLine(0, { t: 'x' }, null, true, false, null, true, 3), restStatusLine(0, { t: 'x' }, null, true, false, null, false, 3)],
        ['Circuit done — rest before next exercise', 'Circuit done']);

      // Rule B: warm-ups in supersets and circuits
      CFG.prefRest = 90; CFG.lang = 'en';
      ST.restEnd = null; ST.restInfo = null; ST.manualFeelId = null; ST.restRated = false;
      clearInterval(ST.rt); ST.rt = null;
      // 1. 2-item superset, unequal warm-ups: A(w1,w2,x1) + B(w1,x1)
      ST.sd = [
        { u: 'wa', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ u: 'wa1', t: 'w', w: 20, r: 10, done: false }, { u: 'wa2', t: 'w', w: 40, r: 5, done: false }, { u: 'wa3', t: 'x', w: 60, r: 8, done: false }] },
        { u: 'wb', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'wb1', t: 'w', w: 6, r: 10, done: false }, { u: 'wb2', t: 'x', w: 12, r: 10, done: false }] }
      ];
      ST.exi = 0;
      dset(0); // log A w1 -> go to B w1, no rest
      check('superset warm-up (2 items): A w1 goes straight to B w1 with no rest',
        [ST.exi, ST.restEnd], [1, null]);
      dset(0); // log B w1 -> warm-up rest, ssReturn = wa, next = wa2
      check('superset warm-up (2 items): B w1 starts warm-up rest returning to A w2',
        [!!ST.restEnd, ST.restTotal, ST.restInfo.ssReturn, ST.restInfo.next.u, gid('r-sl').textContent],
        [true, Math.round(90 * 0.67), 'wa', 'wa2', t('wk_ss_wu_round_done')]);
      skip(); // lands on A
      check('superset warm-up (2 items): skip lands on A', ST.exi, 0);
      dset(1); // log A w2 -> no warm-ups left; A & B tied at 0 done work -> lowest index A -> ssReturn = null
      check('superset warm-up (2 items): A w2 rests toward A x1 (ssReturn null)',
        [!!ST.restEnd, ST.restTotal, ST.restInfo.ssReturn, ST.restInfo.next.u, gid('r-sl').textContent],
        [true, Math.round(90 * 0.67), null, 'wa3', t('wk_rest_wu_before_set').replace('{m}', 1)]);
      skip();

      // 2. 3-item circuit where first item has NO warm-ups + relaunch during rest
      ST.sd = [
        { u: 'ca', ex: { name: 'Barbell squat', mg: 'quads', baseW: 40, equip: 'barbell', linkNext: true }, sets: [{ u: 'ca1', t: 'x', w: 80, r: 5, done: false }, { u: 'ca2', t: 'x', w: 80, r: 5, done: false }] },
        { u: 'cb', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ u: 'cb1', t: 'w', w: 20, r: 10, done: false }, { u: 'cb2', t: 'x', w: 60, r: 8, done: false }] },
        { u: 'cc', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'cc1', t: 'w', w: 6, r: 10, done: false }, { u: 'cc2', t: 'x', w: 12, r: 10, done: false }] }
      ];
      ST.exi = 1;
      dset(0); // log B w1 -> goes to C w1, no rest
      check('circuit warm-up (first item no warm-ups): B w1 goes straight to C w1',
        [ST.exi, ST.restEnd], [2, null]);
      dset(0); // log C w1 -> no warm-ups left; A/B/C all 0 done work -> lowest index A
      check('circuit warm-up (first item no warm-ups): C w1 rests toward A x1',
        [!!ST.restEnd, ST.restTotal, ST.restInfo.ssReturn, ST.restInfo.next.u, gid('r-sl').textContent],
        [true, Math.round(90 * 0.67), 'ca', 'ca1', t('wk_ss_wu_done_before_work')]);
      // Relaunch during that warm-up round rest
      saveInProgress();
      ST.restEnd = null; ST.restInfo = null;
      clearInterval(ST.rt); ST.rt = null;
      restoreInProgress();
      check('circuit warm-up relaunch: preserves ssReturn, next, status line and lands on A',
        [!!ST.restEnd, ST.restInfo.ssReturn, ST.restInfo.next.u, /Barbell squat/.test(gid('r-nx').textContent), gid('r-sl').textContent],
        [true, 'ca', 'ca1', true, t('wk_ss_wu_done_before_work')]);
      endRest(false);
      check('circuit warm-up endRest: lands on A', [gid('s-wo').classList.contains('active'), ST.exi], [true, 0]);

      // 3. Fewest done non-warm-up sets (tie -> lowest index)
      ST.sd = [
        { u: 'ta', ex: { name: 'Barbell squat', mg: 'quads', baseW: 40, equip: 'barbell', linkNext: true }, sets: [{ u: 'ta1', t: 'x', w: 80, r: 5, done: true }, { u: 'ta2', t: 'x', w: 80, r: 5, done: false }] },
        { u: 'tb', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ u: 'tb1', t: 'w', w: 20, r: 10, done: false }, { u: 'tb2', t: 'x', w: 60, r: 8, done: false }] },
        { u: 'tc', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'tc1', t: 'x', w: 12, r: 10, done: false }] }
      ];
      ST.exi = 1;
      dset(0); // log B w1 -> A has 1 done, B & C have 0 done -> B wins tie -> ssReturn null
      check('circuit warm-up: picks fewest done work sets (lowest index on tie)',
        [!!ST.restEnd, ST.restInfo.ssReturn, ST.restInfo.next.u], [true, null, 'tb2']);
      skip();

      // 4. Nothing left at all -> group finished
      ST.sd = [
        { u: 'fa', ex: { name: 'Barbell squat', mg: 'quads', baseW: 40, equip: 'barbell', linkNext: true }, sets: [{ u: 'fa1', t: 'w', w: 20, r: 10, done: false }, { u: 'fa2', t: 'x', w: 80, r: 5, done: true }] },
        { u: 'fb', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'fb1', t: 'x', w: 12, r: 10, done: true }] }
      ];
      ST.exi = 0;
      dset(0);
      check('superset warm-up (nothing left): finishes group as normal',
        [!!ST.restEnd, ST.restInfo.isLastSet, ST.restInfo.ssReturn, gid('r-sl').textContent],
        [true, true, null, t('wk_ss_done')]);

      ST.restEnd = null; ST.restInfo = null; ST.manualFeelId = null; ST.restRated = false;
      clearInterval(ST.rt); ST.rt = null;
      ST.day = null; ST.editDay = null; ST.editList = []; clearInProgress();
    } finally {
      CFG.lang = origLang; CFG.unit = origUnit; window.alert = origAlert;
    }
    return out;
  });
  results.push(...f1Res);

  // ── Translations. Every language has every key, placeholders ({n}, {w}…) match,
  // nothing is blank, and every key the code or markup names exists. t() falls back
  // to English silently, so a gap would otherwise only show up as English text
  // inside Japanese or Korean screens.
  const i18n = await page.evaluate(() => {
    const L = ['en', 'ja', 'ko'], en = Object.keys(STRINGS.en), ph = /\{[a-zA-Z]+\}/g;
    const missing = {}, extra = {}, badPh = [], blank = [];
    ['ja', 'ko'].forEach((l) => { missing[l] = en.filter((k) => !(k in STRINGS[l])); extra[l] = Object.keys(STRINGS[l]).filter((k) => !(k in STRINGS.en)); });
    en.forEach((k) => { const a = (String(STRINGS.en[k]).match(ph) || []).sort().join(); ['ja', 'ko'].forEach((l) => { if (k in STRINGS[l] && (String(STRINGS[l][k]).match(ph) || []).sort().join() !== a) badPh.push(l + ':' + k); }); });
    L.forEach((l) => Object.keys(STRINGS[l]).forEach((k) => { if (!String(STRINGS[l][k]).trim()) blank.push(l + ':' + k); }));
    return { missing, extra, badPh, blank, en };
  });
  results.push({ name: 'i18n: ja and ko have every English key', pass: !i18n.missing.ja.length && !i18n.missing.ko.length, actual: { ja: i18n.missing.ja.slice(0, 20), ko: i18n.missing.ko.slice(0, 20) }, expected: 'none missing' });
  results.push({ name: 'i18n: ja and ko have no keys English lacks', pass: !i18n.extra.ja.length && !i18n.extra.ko.length, actual: i18n.extra, expected: 'none' });
  results.push({ name: 'i18n: placeholders match across languages', pass: !i18n.badPh.length, actual: i18n.badPh.slice(0, 20), expected: 'none' });
  results.push({ name: 'i18n: no blank strings', pass: !i18n.blank.length, actual: i18n.blank, expected: 'none' });
  {
    const have = new Set(i18n.en), used = new Map();
    const note = (k, where) => { if (!used.has(k)) used.set(k, where); };
    for (const src of await appSources(ROOT)) {
      const text = src.text;
      for (let i = text.indexOf('t('); i >= 0; i = text.indexOf('t(', i + 2)) {
        if (/[A-Za-z0-9_$.]/.test(text[i - 1] || ' ')) continue; // part of another name (e.g. set(, exit()
        let depth = 0, j = i + 1, end = -1;
        for (; j < text.length && j < i + 400; j++) { if (text[j] === '(') depth++; else if (text[j] === ')' && --depth === 0) { end = j; break; } }
        if (end < 0) continue;
        const call = text.slice(i + 2, end);
        for (const m of call.matchAll(/'([a-z][a-z0-9_]*)'(?!\s*\+)/g)) if (!m[1].endsWith('_')) note(m[1], src.file);
      }
    }
    const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
    for (const m of html.matchAll(/data-i18n(?:-ph|-aria)?="([^"]+)"/g)) note(m[1], 'index.html');
    // Only judge keys that look like translation keys and are defined for at least one language
    // elsewhere in the code path: a missing one is reported by name.
    const unknown = [...used].filter(([k]) => !have.has(k) && /_/.test(k)).map(([k, w]) => `${k} (${w})`);
    results.push({ name: 'i18n: every t(\'key\') and data-i18n key in the code exists', pass: !unknown.length, actual: unknown.slice(0, 30), expected: 'none unknown' });
  }

  // A name that starts with its equipment must be listed under that equipment.
  {
    const ep = await browser.newPage();
    await ep.goto(page.url()); await ep.waitForTimeout(400);
    const wrong = await ep.evaluate(() => Object.values(EXPOOL).filter((e) => { const m = /^(Barbell|Dumbbell|Kettlebell|Cable|Bodyweight) /.exec(e.name); return m && EQUIP_LABELS[equipRank(e)] !== m[1]; }).map((e) => e.name + ' -> ' + EQUIP_LABELS[equipRank(e)]));
    results.push({ name: 'equipment: every exercise is listed under the equipment in its name', pass: wrong.length === 0, actual: wrong, expected: [] });
    await ep.close();
  }
  // Strong known lifts must not raise the first weight of an exercise without its own ratio.
  {
    const kp = await browser.newPage();
    await kp.goto(page.url()); await kp.waitForTimeout(400);
    const high = await kp.evaluate(() => {
      const out = [];
      for (const [unit, f] of [['kg', 1], ['lbs', 2.2]]) for (const sex of ['male', 'female']) for (const exp of ['beginner', 'intermediate', 'advanced']) {
        const k = (w) => ({ w: Math.round(w * f), r: 5 });
        CFG = { ...CFG, unit, sex, exp, bw: Math.round(75 * f), setup: true, startingWeights: 'ai', gymDumbbells: [], gymPlates: {}, keyLifts: { squat: k(140), chest: k(110), lat: k(95), ohp: k(70) } };
        ST.history = []; ST.bw = [];
        Object.keys(EXPOOL).map(poolEx).filter((e) => !e.custom && e.note !== 'bodyweight' && !LIFT_REL[e.name] && benchStartEstimate(e) === null && e.baseW > 0).forEach((e) => {
          const w = sessionStartWeight(e, false).w, max = roundToGymWeight(e, fallbackSnap(e, defaultW(e)), 'up');
          if (w > max + 1e-6) out.push(`${e.name} ${unit} ${sex} ${exp}: ${w} > ${max}`);
        });
      }
      return out;
    });
    results.push({ name: 'first weight: strong known lifts never raise an exercise without its own ratio above its normal start', pass: high.length === 0, actual: high.slice(0, 8), expected: [] });
    await kp.close();
  }
  // Mid-workout list rebuild: nothing logged, noted or linked is lost.
  {
    const mp = await browser.newPage();
    mp.on('dialog', (d) => d.accept());
    await mp.goto(page.url()); await mp.waitForTimeout(400);
    const r = await mp.evaluate(() => { CFG={...CFG,name:'S',sex:'male',unit:'kg',bw:75,setup:true,warmup:true,wuSteps:1,prefSets:3,startingWeights:'ai'};
const keepCFG=JSON.stringify(CFG);const P=n=>EXPOOL[n],go=l=>startDay('push',l.map(x=>({...P(x[0]),...(x[1]?{linkNext:true}:{})}))),names=()=>ST.sd.map(i=>i.ex.name+(i.ex.linkNext?'+':'')),out={};
// 1 logged sets survive deleting the exercise after a jump
go([['Barbell bench press'],['Dumbbell curl'],['Barbell squat']]);ST.sd[0].sets.slice(0,2).forEach(x=>x.done=true);openMidWorkoutEdit();ST.exNowIdx=0;doExNow();out.jump=[names(),ST.exi];
openMidWorkoutEdit();const k=ST.editList.findIndex(e=>e.name==='Barbell bench press');deleteExFromEdit(k);commitDayEdit();out.del=[names(),ST.exi,ST.sd.find(i=>i.ex.name==='Barbell bench press').sets.map(x=>x.done)];
// 2 note + ids kept through Done
go([['Barbell bench press'],['Dumbbell curl'],['Barbell incline bench press']]);ST.sd[0].sets[0].done=true;const u=ST.sd[2].u,su=ST.sd[2].sets.find(x=>x.t==='x').u;openMidWorkoutEdit();ST.exNowIdx=1;doExNow();ST.sd[ST.exi].userNote='hi';openMidWorkoutEdit();commitDayEdit();const it=ST.sd.find(i=>i.ex.name==='Barbell incline bench press');out.note=[it.userNote,it.u===u,it.sets.some(x=>x.u===su),names(),ST.exi];
// 3 superset partner removed
go([['Barbell bench press'],['Dumbbell curl',1],['Barbell squat']]);ST.sd[0].sets[0].done=true;openMidWorkoutEdit();deleteExFromEdit(1);ST.exNowIdx=0;doExNow();out.link=[names(),ST.exi];
// 3b partner of the current one removed
go([['Barbell bench press',1],['Dumbbell curl'],['Barbell squat']]);ST.sd[0].sets[0].done=true;openMidWorkoutEdit();deleteExFromEdit(0);commitDayEdit();out.link2=[names(),ST.exi];
return out; });
    const push = (name, actual, expected) => results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
    const B = 'Barbell bench press', C = 'Dumbbell curl', S = 'Barbell squat', I = 'Barbell incline bench press';
    push('mid-edit: deleting an exercise with logged sets keeps those sets', r.del, [[B, C, S], 1, [true, true]]);
    push('mid-edit: a note and the watch ids survive Done after a jump', r.note, ['hi', true, true, [I, B, C], 0]);
    push('mid-edit: removing a superset partner never pairs the other with a new lift', [r.link, r.link2], [[[C, B], 0], [[B, S], 0]]);
    await mp.close();
  }
  // Choice 2: first setup picks the phone's language without saving until obFinish().
  {
    const cases = [
      { label: 'languages [fr, ko-KR, en-US] -> ko', langs: ['fr-FR', 'ko-KR', 'en-US'], lang: 'fr-FR', want: 'ko' },
      { label: 'languages [ja-JP, en] -> ja', langs: ['ja-JP', 'en'], lang: 'ja-JP', want: 'ja' },
      { label: 'languages [fr-FR, de-DE] -> en', langs: ['fr-FR', 'de-DE'], lang: 'fr-FR', want: 'en' },
      { label: 'empty languages falls back to language ko', langs: [], lang: 'ko', want: 'ko' },
      { label: 'native app picks phone language ja', langs: ['ja-JP'], lang: 'ja-JP', want: 'ja', native: true },
      { label: 'set-up user keeps saved en despite ja phone', langs: ['ja-JP'], lang: 'ja-JP', want: 'en', cfg: { setup: true, lang: 'en' } },
      { label: 'exercise text failure still opens setup in ja', langs: ['ja-JP'], lang: 'ja-JP', want: 'ja', blockExText: true }
    ];
    for (const c of cases) {
      const ctx = await browser.newContext();
      const lp = await ctx.newPage();
      if (c.blockExText) await lp.route('**/exercise-text-ja.js*', (r) => r.abort());
      await lp.addInitScript(({ langs, lang, native }) => {
        if (native) window.GP_NATIVE = true;
        Object.defineProperty(navigator, 'languages', { get: () => langs, configurable: true });
        Object.defineProperty(navigator, 'language', { get: () => lang, configurable: true });
      }, { langs: c.langs, lang: c.lang, native: !!c.native });
      if (c.cfg) {
        await lp.goto(`http://localhost:${PORT}/index.html`);
        await lp.evaluate((cfg) => localStorage.setItem('gp_cfg', JSON.stringify(cfg)), c.cfg);
      }
      await lp.goto(`http://localhost:${PORT}/index.html`);
      await lp.waitForSelector(c.cfg && c.cfg.setup ? '#s-home.active' : '#s-ob.active');
      const got = await lp.evaluate((want) => ({
        lang: CFG.lang,
        btnOn: gid('lang-' + want)?.classList.contains('on'),
        saved: localStorage.getItem('gp_cfg')
      }), c.want);
      const ok = got.lang === c.want && (c.cfg && c.cfg.setup ? true : (got.btnOn && got.saved === null));
      results.push({ name: 'phone lang: ' + c.label, pass: ok, actual: got, expected: { lang: c.want, saved: c.cfg && c.cfg.setup ? 'present' : null } });
      await ctx.close();
    }
  }
  // H1 regression tests (points 1-6, 9) against the live app
  {
    const ctx = await browser.newContext();
    const hp = await ctx.newPage();
    await hp.goto(`http://localhost:${PORT}/index.html`);
    await hp.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('gp_a2hs_dismissed', 'true');
      localStorage.setItem('gp_last_export', new Date().toISOString());
      localStorage.setItem('gp_cfg', JSON.stringify({
        name: 'H1 User', firstName: 'H1', sex: 'male', bw: 80, setup: true, unit: 'kg', exp: 'intermediate',
        goal: 'strength', split: 'pplul', freq: 5, warmup: true, wuReps: 12, prefReps: 10, prefRest: 90, prefSets: 3,
        startingWeights: 'ai', keyLifts: { squat: { w: 120, r: 5 } }, lang: 'en', lastSeenVersion: '9.9.9',
        customDays: { push: ['Cobra stretch', 'Trap bar deadlift'] },
        customExercises: [
          { name: 'Cobra stretch', mg: 'core', equip: 'other', baseW: 10, custom: true, wu: false },
          { name: 'Trap bar deadlift', mg: 'back', equip: 'other', baseW: 50, custom: true, wu: false }
        ],
        deletedCustom: []
      }));
      localStorage.setItem('gp_h', JSON.stringify([{
        day: 'push', dayName: 'Push day', date: 'Dec 1, 2026', dk: '2026-12-01', mk: '2026-12', dur: '30m', sets: 2,
        exercises: [
          { name: 'Cobra stretch', sets: [{ w: 15, r: 10, done: true, t: 'x' }] },
          { name: 'Trap bar deadlift', sets: [{ w: 100, r: 5, done: true, t: 'x' }] }
        ]
      }]));
      localStorage.setItem('gp_p', '{}');
    });
    await hp.reload();
    await hp.waitForSelector('#s-home.active');

    // Point 1: custom exercise wins over built-in of same name (exact & case-insensitive)
    const p1 = await hp.evaluate(() => {
      recomputePRs();
      const cobraPool = poolEx('Cobra stretch');
      const trapPool = poolEx('Trap bar deadlift');
      const cobraMeta = exerciseMeta('Cobra stretch');
      const dayList = getEffectiveDayExercises('push');
      const builtInExact = isBuiltInEx('Cobra stretch');
      const builtInCase = isBuiltInEx('cobra stretch');
      const builtInTrapCase = isBuiltInEx('TRAP BAR DEADLIFT');
      const tips = tipsFor('Cobra stretch');
      const steps = instructionsFor('Cobra stretch');
      const pic = exPictureHtml(cobraPool);
      const liftEst = liftEstimate(trapPool, 5);
      const syncSug = syncSuggest(trapPool, 50, 5);
      const prBeforeDel = ST.prs['Cobra stretch'] ? ST.prs['Cobra stretch'].w : null;
      const trapPr = ST.prs['Trap bar deadlift'] ? ST.prs['Trap bar deadlift'].w : null;
      // Delete custom Cobra stretch -> built-in returns in EXPOOL/poolEx, deleted custom stays in exerciseMeta
      const removed = CFG.customExercises.find(e => e.name === 'Cobra stretch');
      CFG.deletedCustom = [Object.assign({}, removed)];
      CFG.customExercises = CFG.customExercises.filter(e => e.name !== 'Cobra stretch');
      mergeCustomExercises();
      recomputePRs();
      const cobraPoolAfter = poolEx('Cobra stretch');
      const cobraMetaAfter = exerciseMeta('Cobra stretch');
      const cobraInMobAfter = (EXPOOL_BY_MG.mobility || []).some(e => e.name === 'Cobra stretch');
      const prAfterDel = ST.prs['Cobra stretch'] ? ST.prs['Cobra stretch'].w : null;
      // Restore custom Cobra stretch for later checks
      CFG.customExercises.push(removed);
      CFG.deletedCustom = [];
      mergeCustomExercises();
      return {
        cobraCustom: !!(cobraPool && cobraPool.custom && !cobraPool.holdSecs && cobraMeta.mg === 'core'),
        trapCustom: !!(trapPool && trapPool.custom && trapPool.mg === 'back' && dayList.every(e => e.custom)),
        noBuiltInLookup: !builtInExact && !builtInCase && !builtInTrapCase && tips === undefined && steps === undefined && !/EX_3D|3d\//.test(pic) && liftEst === null && syncSug === null,
        prKept: prBeforeDel === 15 && trapPr === 100 && prAfterDel === 15,
        builtInRestored: !!(cobraPoolAfter && !cobraPoolAfter.custom && cobraPoolAfter.holdSecs && cobraInMobAfter && cobraMetaAfter && cobraMetaAfter.custom && !cobraMetaAfter.holdSecs)
      };
    });
    results.push({ name: 'H1-1: custom exercise wins over built-in (and deleted keeps history)', pass: Object.values(p1).every(Boolean), actual: p1, expected: { cobraCustom: true, trapCustom: true, noBuiltInLookup: true, prKept: true, builtInRestored: true } });

    // Point 2: session editor guard (note norm, blur focused input, bottom tab navigation)
    const p2 = await hp.evaluate(() => {
      ST.history = [{
        day: 'push', dayName: 'Push day', date: 'Dec 2, 2026', dk: '2026-12-02', mk: '2026-12', dur: '20m', sets: 1,
        note: null,
        exercises: [{ name: 'Barbell bench press', sets: [{ w: 60, r: 8, done: true, t: 'x' }] }]
      }];
      openSession(0);
      ST.editSessionData.note = '';
      ST.editSessionData.exercises[0].note = '';
      const cleanEmptyNote = !sessionDirty();
      const wi = document.querySelector('#se-list input.wi');
      wi.focus(); wi.select();
      return { cleanEmptyNote };
    });
    await hp.keyboard.type('65'); // still focused, no change event yet
    Object.assign(p2, await hp.evaluate(() => {
      bnav('ch');
      const dirtyAskedOnTab = gid('discardse-sheet').style.display === 'block';
      doDiscardSession();
      const openedClimb = gid('s-home').classList.contains('active') && gid('p-ch').style.display === 'block';
      return { dirtyAskedOnTab, openedClimb };
    }));
    results.push({ name: 'H1-2: session editor normalizes empty notes, blurs focused field, guards tabs', pass: p2.cleanEmptyNote && p2.dirtyAskedOnTab && p2.openedClimb, actual: p2, expected: { cleanEmptyNote: true, dirtyAskedOnTab: true, openedClimb: true } });

    // Point 3: rest ends while session editor is open
    const p3 = await hp.evaluate(() => {
      ST.history = [{
        day: 'push', dayName: 'Push day', date: 'Dec 2, 2026', dk: '2026-12-02', mk: '2026-12', dur: '20m', sets: 1,
        exercises: [{ name: 'Barbell bench press', sets: [{ w: 60, r: 8, done: true, t: 'x' }] }]
      }];
      ST.day = 'push';
      ST.sd = [{ u: 'i1', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20 }, sets: [{ u: 's1', t: 'x', w: 60, r: 8, done: true }, { u: 's2', t: 'x', w: 60, r: 8, done: false }] }];
      ST.exi = 0;
      ST.restEnd = Date.now() - 1000;
      ST.restTotal = 60;
      ST.restInfo = { si: 0, done: ST.sd[0].sets[0], next: ST.sd[0].sets[1], isLastSet: false, ssReturn: null, setU: 's1', startedAt: Date.now() - 61000 };
      openSession(0);
      endRest(true);
      const stayedInSession = gid('s-session').classList.contains('active');
      const advanced = ST.restEnd === null && ST.restExpired !== null && ST.woScreen === 'wo';
      closeSession();
      bnav('wk');
      const resumedWo = gid('s-wo').classList.contains('active');
      ST.day = null; ST.sd = []; ST.restExpired = null;
      return { stayedInSession, advanced, resumedWo };
    });
    results.push({ name: 'H1-3: rest ending in session editor defers nav and advances state', pass: p3.stayedInSession && p3.advanced && p3.resumedWo, actual: p3, expected: { stayedInSession: true, advanced: true, resumedWo: true } });

    // Point 4: day editor Undo rules (neighbour links, clear on edits/exits/open)
    const p4 = await hp.evaluate(() => {
      openDayEdit('push');
      ST.editList = [
        { name: 'Barbell bench press', mg: 'chest', baseW: 40, linkNext: true },
        { name: 'Dumbbell lateral raise', mg: 'shoulders', baseW: 6, linkNext: true },
        { name: 'Cable bar pushdown', mg: 'triceps', baseW: 20, linkNext: false }
      ];
      renderDayEdit();
      deleteExFromEdit(1);
      const hasUndo = !!DE_UNDO;
      undoDeleteExFromEdit();
      const restored = ST.editList.length === 3 && ST.editList[1].name === 'Dumbbell lateral raise' && ST.editList[0].linkNext === true && ST.editList[1].linkNext === true && ST.editList[2].linkNext === false;
      deleteExFromEdit(1);
      toggleLinkNext(0);
      const clearedByLink = !DE_UNDO;
      deleteExFromEdit(1);
      updPlannedEx(0, 'sets', '4');
      const clearedByNeighbourPlan = !DE_UNDO;
      deleteExFromEdit(1);
      ST.editProg = true;
      closeDayEdit();
      const clearedByProgExit = !DE_UNDO;
      ST.editProg = false;
      openDayEdit('push');
      deleteExFromEdit(0);
      openDayEdit('pull');
      const clearedByOpen = !DE_UNDO;
      closeDayEdit();
      return { hasUndo, restored, clearedByLink, clearedByNeighbourPlan, clearedByProgExit, clearedByOpen };
    });
    results.push({ name: 'H1-4: day editor Undo restores links and clears on other edits/exits', pass: Object.values(p4).every(Boolean), actual: p4, expected: { hasUndo: true, restored: true, clearedByLink: true, clearedByNeighbourPlan: true, clearedByProgExit: true, clearedByOpen: true } });

    // Point 5: deload and mobility
    const p5 = await hp.evaluate(() => {
      CFG.deloadActive = true; CFG.deloadDk = null; CFG.deloadDismissedAtLen = -99;
      ST.deload = true;
      const mobItem = newWorkoutItem({ name: 'Seated hip switches', mg: 'mobility', note: 'bodyweight', noPR: true, baseW: 0 });
      const mobKept = mobItem.sets.length === CFG.prefSets && !mobItem.deload;
      ST.sd = [mobItem];
      woBanner();
      const bannerHidden = gid('prt-w').innerHTML === '';
      const today = dkey(new Date());
      completeDeload({ dk: today, deload: true, exercises: [{ name: 'Seated hip switches', deload: true, sets: [{ done: true, t: 'x', w: 0, r: 10 }] }] });
      const deloadNotUsed = CFG.deloadDk === null;
      CFG.deloadActive = false; ST.deload = false;
      ST.history = [1, 2, 3].map(i => ({ day: 'push', dk: '2026-12-0' + i, feel: 'hard', exercises: [{ name: 'Seated hip switches', sets: [{ done: true, t: 'x', w: 0, r: 10 }] }] }));
      const notSuggested = !checkDeload();
      return { mobKept, bannerHidden, deloadNotUsed, notSuggested };
    });
    results.push({ name: 'H1-5: mobility is exempt from deload sets, banner, completion and trigger', pass: Object.values(p5).every(Boolean), actual: p5, expected: { mobKept: true, bannerHidden: true, deloadNotUsed: true, notSuggested: true } });

    // Point 6: swap filter uses actual editor row (custom included)
    const p6 = await hp.evaluate(() => {
      ST.editDay = 'push';
      ST.editList = [
        { name: 'My mob flow', mg: 'mobility', note: 'bodyweight', custom: true, noPR: true, baseW: 0 },
        { name: 'My cable thing', mg: 'chest', custom: true, baseW: 20, equip: 'cable' }
      ];
      openSwap(0);
      const mobBrowse = !gid('sw-parts').innerHTML.includes('Chest') && gid('sw-parts').innerHTML.includes('Mobility');
      ST.swapSearch = 'bench';
      renderSwapParts();
      const mobSearch = !gid('sw-parts').innerHTML.includes('Barbell bench press');
      openSwap(1);
      const strBrowse = !gid('sw-parts').innerHTML.includes('Mobility') && gid('sw-parts').innerHTML.includes('Chest');
      ST.swapSearch = 'hip switch';
      renderSwapParts();
      const strSearch = !gid('sw-parts').innerHTML.includes('Seated hip switches');
      openAddEx();
      const addBrowse = gid('sw-parts').innerHTML.includes('Mobility') && gid('sw-parts').innerHTML.includes('Chest');
      ST.swapSearch = '';
      clearEditState();
      return { mobBrowse, mobSearch, strBrowse, strSearch, addBrowse };
    });
    results.push({ name: 'H1-6: swap filter uses editor row including custom exercises', pass: Object.values(p6).every(Boolean), actual: p6, expected: { mobBrowse: true, mobSearch: true, strBrowse: true, strSearch: true, addBrowse: true } });

    await ctx.close();
  }
  // T4: body measurements & two-way Apple Health sync rules (pure JS in browser)
  {
    const t4 = await page.evaluate(() => {
      const out = {};
      // 1. Entry without weight: curBW, syncBW, recomputeBadges ignore missing w
      const origBW = ST.bw, origCfgBW = CFG.bw, origCfgBF = CFG.bf, origCfgHT = CFG.ht, origUnit = CFG.unit;
      try {
        CFG.unit = 'kg'; CFG.bw = 70; CFG.bf = 20; CFG.ht = 175;
        ST.bw = [
          { dk: '2026-12-01', date: 'Dec 1, 2026', w: 72.5, fat: 16.2, lean: 60.8, waist: 80, arms: null },
          { dk: '2026-12-05', date: 'Dec 5, 2026', w: null, fat: 15.8, waist: 79, arms: null }
        ];
        syncBW(true);
        out.curBWMissingW = curBW() === 72.5 && CFG.bw === 72.5 && CFG.bf === 15.8;

        // 2. Old CFG.bf without any fat entry stays untouched
        ST.bw = [{ dk: '2026-12-01', date: 'Dec 1, 2026', w: 72.5 }];
        CFG.bf = 19.5;
        syncBW(true);
        out.oldBfKept = CFG.bf === 19.5;

        // 3. calcBMI & unit conversion (lean converts like w, waist stays cm)
        out.bmi = calcBMI(75, 175, 'kg') === 24.5;
        ST.bw = [{ dk: '2026-12-01', date: 'Dec 1, 2026', w: 80, lean: 64, waist: 82, fat: 20, bmi: 26.1 }];
        convertUnitData('kg', 'lbs');
        const converted = ST.bw[0];
        out.leanConverted = converted.w === 176.4 && converted.lean === 141.1 && converted.waist === 82 && converted.fat === 20;
        convertUnitData('lbs', 'kg');
        out.leanRoundTrip = ST.bw[0].w === 80 && ST.bw[0].lean === 64;

        // 4. Health -> GainPath: old entry without at stays (user wins); empty field fills; newer HK replaces older HK
        const hk0 = { anchors: {}, tombstones: {}, deletedOwn: {}, htMeta: null };
        // two old entries: real weigh-ins (a single one counts as the setup weight)
        const baseBW = [{ dk: '2026-12-10', date: 'Dec 10, 2026', w: 75, waist: null, arms: null }, { dk: '2026-12-11', date: 'Dec 11, 2026', w: 75, waist: null, arms: null }];
        const r1 = applyHealthBodyDelta(baseBW, { unit: 'kg', bw: 75, bf: null, ht: null }, hk0, {
          updates: [
            { field: 'w', dk: '2026-12-10', value: 80, at: 9999999, uuid: 'u-old-skip' },
            { field: 'fat', dk: '2026-12-10', value: 17.5, at: 1000, uuid: 'u-fat-1' },
            { field: 'ht', dk: '2026-12-10', value: 178, at: 1000, uuid: 'u-ht-1' }
          ]
        }, 'kg', 2000);
        out.oldEntryProtected = r1.bw[0].w === 75 && r1.bw[0].fat === 17.5 && r1.cfg.ht === 178;

        // 5. No echo loop: HK-sourced field is never pushed back to Health
        const pushes = collectBodyPushes(r1.bw, r1.cfg, r1.hkState, 'kg', new Date('2026-12-20T20:00:00').getTime(), new Set());
        out.noEcho = !pushes.some(p => p.field === 'fat' || p.field === 'ht') && pushes.some(p => p.field === 'w');

        // 6. Round-trip tolerance 0.05 kg causes no spurious change
        const rSame = applyHealthBodyDelta(r1.bw, r1.cfg, r1.hkState, {
          updates: [{ field: 'fat', dk: '2026-12-10', value: 17.52, at: 5000, uuid: 'u-fat-1' }]
        }, 'kg', 6000);
        out.toleranceNoOp = rSame.changed === false;

        // 7. Tombstone blocks same uuid, allows new uuid
        const hkTb = JSON.parse(JSON.stringify(r1.hkState));
        addBodyTombstone(hkTb, 'fat', '2026-12-10', ['u-fat-1'], 3000);
        const bwDel = [{ dk: '2026-12-10', date: 'Dec 10, 2026', w: 75 }];
        const rTbSame = applyHealthBodyDelta(bwDel, r1.cfg, hkTb, {
          updates: [{ field: 'fat', dk: '2026-12-10', value: 17.5, at: 4000, uuid: 'u-fat-1' }]
        }, 'kg', 5000);
        const rTbNew = applyHealthBodyDelta(bwDel, r1.cfg, hkTb, {
          updates: [{ field: 'fat', dk: '2026-12-10', value: 17.2, at: 6000, uuid: 'u-fat-2' }]
        }, 'kg', 7000);
        out.tombstoneWorks = rTbSame.bw[0].fat === undefined && rTbNew.bw[0].fat === 17.2;

        // 8. Delete in Health removes only HK-sourced value; user value stays
        const rDel = applyHealthBodyDelta(r1.bw, r1.cfg, r1.hkState, {
          deletedUuids: ['u-fat-1', 'u-ht-1']
        }, 'kg', 8000);
        out.hkDeleteRemovesOnlyHK = rDel.bw[0].fat === undefined && rDel.bw[0].w === 75 && rDel.cfg.ht === null;

        // 9. Calculated BMI skipped when Health has foreign BMI that day
        const bwCalc = [{ dk: '2026-12-11', date: 'Dec 11, 2026', w: 75, bmi: 24.5, src: { w: 'me', bmi: 'calc' }, at: { w: 1000, bmi: 1000 } }];
        const pSkip = collectBodyPushes(bwCalc, { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', new Date('2026-12-20T20:00:00').getTime(), new Set(['2026-12-11']));
        const pAllow = collectBodyPushes(bwCalc, { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', new Date('2026-12-20T20:00:00').getTime(), new Set());
        out.calcBMIRule = !pSkip.some(p => p.field === 'bmi') && pAllow.some(p => p.field === 'bmi');

        // 10. Post-Reset ownSamples recovered as user's own when day/field is empty
        const rOwn = applyHealthBodyDelta([], { unit: 'kg', bw: 70, bf: null, ht: null }, hk0, {
          ownSamples: [{ field: 'w', dk: '2026-12-12', value: 73.4, at: 5000, uuid: 'own-1' }]
        }, 'kg', 6000);
        out.ownRecovered = rOwn.bw.length === 1 && rOwn.bw[0].w === 73.4 && rOwn.bw[0].src.w === 'me';

        // 11. Sample time: past day uses local 12:00, never in future; ver carries edit time (1 without at)
        const nowT = new Date('2026-12-29T10:00:00').getTime();
        const pastT = bodySampleTime('2026-12-20', nowT, nowT);
        const futT = bodySampleTime('2026-12-29', nowT + 600000, nowT);
        out.sampleTimeRule = new Date(pastT).getHours() === 12 && futT === nowT;
        const pVer = buildBodyPush('w', '2026-12-20', 75, 1700000123456, 'kg', nowT);
        const pNoAt = buildBodyPush('w', '2026-12-20', 75, undefined, 'kg', nowT);
        out.syncVersionSeparate = pVer.ver === 1700000123456 && pVer.at !== pVer.ver && pNoAt.ver === 1;

        // 12. Mass 3-decimal kg converts to lbs with one rounding (81.828 kg -> 180.4 lb)
        out.massPrecisionLbs = bodyFromKg(81.828, 'lbs') === 180.4;

        // 13. affectedDeletedBodyDays picks only currently stored HK-sourced field+day
        const aff = affectedDeletedBodyDays(
          [
            { dk: '2026-12-10', w: 75, fat: 16, src: { w: 'me', fat: 'hk' }, uuid: { w: 'u-me', fat: 'u-hk' } },
            { dk: '2026-12-11', w: 76, src: { w: 'hk' }, uuid: { w: 'u-cur' } }
          ],
          { htMeta: { src: 'hk', at: nowT, uuid: 'u-ht', dk: '2026-12-12' } },
          ['u-me', 'u-hk', 'u-old-replaced', 'u-ht']
        );
        out.affectedDaysRule = aff.length === 2 &&
          aff.some(x => x.field === 'fat' && x.dk === '2026-12-10') &&
          aff.some(x => x.field === 'ht' && x.dk === '2026-12-12');

        // 14. src:'hk' without at may always be replaced by Health and is never pushed back
        const bwHkNoAt = [{ dk: '2026-12-13', date: 'Dec 13, 2026', w: 75, src: { w: 'hk' } }];
        const rHkRep = applyHealthBodyDelta(bwHkNoAt, { unit: 'kg', bw: 75, bf: null, ht: null }, hk0, {
          updates: [{ field: 'w', dk: '2026-12-13', value: 74.2, at: 5000, uuid: 'u-hk-new' }]
        }, 'kg', 6000);
        const pHkNoPush = collectBodyPushes(bwHkNoAt, { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', 6000);
        out.hkNoAtReplaceable = rHkRep.bw[0].w === 74.2 && rHkRep.bw[0].uuid.w === 'u-hk-new' && pHkNoPush.length === 0;

        // 15. Calculated BMI gets isCalc flag; recomputes when weight changes from Health
        const pCalcFlag = buildBodyPush('bmi', '2026-12-11', 24.5, 1000, 'kg', new Date('2026-12-11T20:00:00').getTime(), true);
        const bwCalcH = [{ dk: '2026-12-14', date: 'Dec 14, 2026', w: 75, bmi: 24.5, src: { w: 'hk', bmi: 'calc' }, at: { w: 1000, bmi: 1000 }, uuid: { w: 'uw-1' } }];
        const rCalcH = applyHealthBodyDelta(bwCalcH, { unit: 'kg', bw: 75, bf: null, ht: 175 }, hk0, {
          updates: [{ field: 'w', dk: '2026-12-14', value: 80, at: 2000, uuid: 'uw-2' }]
        }, 'kg', 3000);
        out.calcBMIRecomputeOnHK = pCalcFlag.isCalc === true && rCalcH.bw[0].w === 80 && rCalcH.bw[0].bmi === 26.1 && rCalcH.bw[0].src.bmi === 'calc';

        // 16. bwAt skips entries without weight instead of resetting to null / curBW
        ST.bw = [
          { dk: '2026-12-01', date: 'Dec 1, 2026', w: 72.5 },
          { dk: '2026-12-05', date: 'Dec 5, 2026', fat: 15.2 },
          { dk: '2026-12-20', date: 'Dec 20, 2026', w: 80 }
        ];
        CFG.bw = 80;
        out.bwAtSkipsEmptyW = bwAt('2026-12-06') === 72.5;

        // T7 #2: Future days rejected on save and never sent to Health
        const futDk = dkey(new Date(Date.now() + 3 * 864e5));
        const futPushes = collectBodyPushes([{ dk: futDk, date: 'Future', w: 75, src: { w: 'me' }, at: { w: nowT } }], { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', nowT);
        out.futureNeverPushed = futPushes.length === 0 && buildBodyPush('w', futDk, 75, nowT, 'kg', nowT) === null;

        // T7 #3: Newer sample B does not forget deleted sample A's tombstone; capped at 50 newest
        const hkTbLater = { anchors: {}, tombstones: {}, deletedOwn: {}, htMeta: null };
        for (let k = 1; k <= 55; k++) addBodyTombstone(hkTbLater, 'w', '2026-12-10', ['u-' + k], nowT + k);
        const rTb = applyHealthBodyDelta([], { unit: 'kg', bw: 75, bf: null, ht: null }, hkTbLater, {
          updates: [{ field: 'w', dk: '2026-12-10', value: 78, at: nowT + 100, uuid: 'u-newer' }]
        }, 'kg', nowT + 200);
        const tbList = rTb.hkState.tombstones['w:2026-12-10'] ? rTb.hkState.tombstones['w:2026-12-10'].uuids : [];
        out.tombstoneKeptAndCapped = tbList.length === 50 && !tbList.includes('u-5') && tbList.includes('u-6') && tbList.includes('u-55');

        // T7 #4: Restore rescan adopts uuid+at if present, removes if type returned none for that day, keeps if type returned nothing at all
        const bwRes = [
          { dk: '2026-12-10', date: 'Dec 10, 2026', w: 75, fat: 15, src: { w: 'hk', fat: 'hk' } },
          { dk: '2026-12-11', date: 'Dec 11, 2026', w: 76, src: { w: 'hk' } }
        ];
        const rRes = applyHealthBodyDelta(bwRes, { unit: 'kg', bw: 76, bf: 15, ht: null }, hk0, {
          rescan: true,
          updates: [{ field: 'w', dk: '2026-12-10', value: 75.2, at: nowT, uuid: 'u-adopt' }]
        }, 'kg', nowT + 100);
        const d10 = rRes.bw.find(e => e.dk === '2026-12-10'), d11 = rRes.bw.find(e => e.dk === '2026-12-11');
        out.restoreRescanRule = !!(d10 && d10.w === 75.2 && d10.uuid && d10.uuid.w === 'u-adopt' && d10.at && d10.at.w === nowT && !d11 && d10.fat === 15);

        // T7 #5: Profile fallback remembers base before first entry and restores when last entry deleted
        const rBase1 = applyHealthBodyDelta([], { unit: 'kg', bw: 70, bf: null, ht: null }, hk0, {
          updates: [
            { field: 'w', dk: '2026-12-10', value: 74, at: nowT, uuid: 'uw-b' },
            { field: 'fat', dk: '2026-12-10', value: 18, at: nowT, uuid: 'uf-b' }
          ]
        }, 'kg', nowT + 10);
        const rBase2 = applyHealthBodyDelta(rBase1.bw, rBase1.cfg, rBase1.hkState, {
          deletedUuids: ['uw-b', 'uf-b']
        }, 'kg', nowT + 20);
        out.profileFallbackOnHKDelete = rBase1.cfg.bwBase === 70 && rBase1.cfg.bfBase === null && rBase2.cfg.bw === 70 && rBase2.cfg.bf === null;

        // T7 #6: Several of our own height samples after reset -> newest wins
        const rOwnHt = applyHealthBodyDelta([], { unit: 'kg', bw: 75, bf: null, ht: null }, hk0, {
          ownSamples: [
            { field: 'ht', dk: '2026-12-01', value: 175, at: 1000, uuid: 'h-old' },
            { field: 'ht', dk: '2026-12-15', value: 178, at: 5000, uuid: 'h-new' }
          ]
        }, 'kg', 6000);
        out.ownHeightNewestWins = rOwnHt.cfg.ht === 178 && rOwnHt.hkState.htMeta && rOwnHt.hkState.htMeta.at === 5000;

        // T7 #8: Badge hint checks whether any entry has a weight (fat-only entry still shows hint)
        ST.bw = [{ dk: '2026-12-10', date: 'Dec 10, 2026', fat: 16 }];
        ST.badges = {};
        showBadge('bodyweight_club');
        const hintShown = gid('bdg-sheet-meta').textContent === t('badge_locked_hint_bw');
        closeBadge();
        out.badgeHintChecksWeight = hintShown;

        // T9: setup weight is a starting guess; real Health or logged weight always beats it
        {
          const setupE = { dk: '2026-12-29', date: 'Dec 29, 2026', w: 75, src: { w: 'setup' }, at: { w: nowT } };
          const hkDay = { dk: '2026-04-28', date: 'Apr 28, 2026', w: 71, fat: 24.1, bmi: 24.3, lean: 53.7, waist: 89, src: { w: 'hk', fat: 'hk', bmi: 'hk', lean: 'hk', waist: 'hk' }, at: { w: 1000, fat: 1000, bmi: 1000, lean: 1000, waist: 1000 }, uuid: { w: 'hw', fat: 'hf', bmi: 'hb', lean: 'hl', waist: 'hwa' } };
          const bwReal = [hkDay, setupE];
          out.t9IsSetupExplicit = isSetupWeight(bwReal, setupE) === true && isSetupWeight(bwReal, hkDay) === false;
          CFG.ht = 171; ST.bw = bwReal; syncBW(true);
          out.t9RealPhoneValues = latestBWField(ST.bw, 'w') === 71 && curBW() === 71 && CFG.bw === 71 &&
            latestBWField(ST.bw, 'fat') === 24.1 && latestBWField(ST.bw, 'bmi') === 24.3 &&
            latestBWField(ST.bw, 'lean') === 53.7 && latestBWField(ST.bw, 'waist') === 89 && CFG.ht === 171;

          // Legacy single non-HK entry counts as setup; two legacy entries are real weigh-ins
          const leg1 = { dk: '2026-12-29', date: 'Dec 29, 2026', w: 75 };
          const leg2 = { dk: '2026-12-20', date: 'Dec 20, 2026', w: 73 };
          out.t9LegacySingle = isSetupWeight([hkDay, leg1], leg1) === true && latestBWField([hkDay, leg1], 'w') === 71;
          out.t9LegacyTwoReal = isSetupWeight([leg2, leg1], leg1) === false && isSetupWeight([leg2, leg1], leg2) === false && latestBWField([leg2, leg1], 'w') === 75;

          // Typed weight after setup wins (also on the setup day)
          const bwTyped = [hkDay, { dk: '2026-12-29', date: 'Dec 29, 2026', w: 72.4, src: { w: 'me' }, at: { w: nowT + 100 } }];
          out.t9TypedWins = !isSetupWeight(bwTyped, bwTyped[1]) && latestBWField(bwTyped, 'w') === 72.4;

          // Unit conversion converts setup weight and preserves src.w='setup'
          ST.bw = [JSON.parse(JSON.stringify(setupE))];
          CFG.unit = 'kg'; CFG.bw = 75;
          convertUnitData('kg', 'lbs');
          const convOk = ST.bw[0].w === 165.3 && ST.bw[0].src.w === 'setup';
          convertUnitData('lbs', 'kg');
          out.t9UnitConvertSetup = convOk && ST.bw[0].w === 75 && ST.bw[0].src.w === 'setup';

          // collectBodyPushes never contains setup weight (explicit or legacy) or calc BMI from it
          const setupCalc = [{ dk: '2026-12-29', date: 'Dec 29, 2026', w: 75, bmi: 25.6, src: { w: 'setup', bmi: 'calc' }, at: { w: nowT, bmi: nowT } }];
          const pushesExp = collectBodyPushes(setupCalc, { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', nowT + 1000);
          const pushesLeg = collectBodyPushes([hkDay, leg1], { unit: 'kg', ht: null }, { deletedOwn: {}, htMeta: null }, 'kg', nowT + 1000);
          out.t9NoSetupPush = pushesExp.length === 0 && pushesLeg.length === 0;

          // ownSamples does not turn an existing setup entry into 'me'
          const rOwnSetup = applyHealthBodyDelta([setupE], { unit: 'kg', bw: 75, bf: null, ht: null }, hk0, {
            ownSamples: [{ field: 'w', dk: '2026-12-29', value: 75, at: nowT, uuid: 'own-setup-1' }]
          }, 'kg', nowT + 1000);
          out.t9OwnKeepsSetup = rOwnSetup.bw[0].src.w === 'setup';
        }

        // T8: holdTarget & countdown caps
        const origHist = ST.history, origSd = ST.sd, origExi = ST.exi, origDay = ST.day;
        const plank = { name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true };
        try {
          ST.history = [];
          out.holdTargetDefault30 = holdTarget({ ex: plank }) === 30;
          ST.history = [{ dk: '2026-12-01', date: 'Dec 1, 2026', cid: 1, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 16, done: true }] }] }];
          out.holdTargetRound16To20 = holdTarget({ ex: plank }) === 20;
          ST.history = [{ dk: '2026-12-01', date: 'Dec 1, 2026', cid: 1, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 45, done: true }] }] }];
          out.holdTargetRound45To50 = holdTarget({ ex: plank }) === 50;
          ST.history = [{ dk: '2026-12-01', date: 'Dec 1, 2026', cid: 1, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 3, done: true }] }] }];
          out.holdTargetRound3To10 = holdTarget({ ex: plank }) === 10;
          ST.history = [
            { dk: '2026-12-01', date: 'Dec 1, 2026', cid: 1, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 120, done: true }] }] },
            { dk: '2026-12-10', date: 'Dec 10, 2026', cid: 2, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 40, done: true }] }] }
          ];
          out.holdTargetNewestWins = holdTarget({ ex: plank }) === 40;
          ST.history = [
            { dk: '2026-12-01', date: 'Dec 1, 2026', cid: 1, exercises: [{ name: plank.name, sets: [{ t: 'x', w: 0, r: 60, done: true }] }] },
            { dk: '2026-12-10', date: 'Dec 10, 2026', cid: 2, deload: true, exercises: [{ name: plank.name, deload: true, sets: [{ t: 'w', w: 0, r: 90, done: true }, { t: 'x', w: 0, r: 20, done: true }, { t: 'x', w: 0, r: 100, done: false }] }] }
          ];
          out.holdTargetSkipsDeloadWarmupUndone = holdTarget({ ex: plank }) === 60;
          out.holdTargetChangedWins = holdTarget({ ex: plank, holdTarget: 80 }) === 80;
          out.holdTargetClamped = holdTarget({ ex: plank, holdTarget: 5000 }) === 3600 && holdTarget({ ex: plank, holdTarget: 2 }) === 10;

          // Cap on toggleHold stop, finishRunningHold, and reload long after end
          ST.day = 'push'; ST.exi = 0; ST.history = [];
          ST.sd = [{ u: 'hi1', ex: plank, holdTarget: 30, sets: [{ u: 'hs1', t: 'x', w: 0, r: 0, done: false }, { u: 'hs2', t: 'x', w: 0, r: 0, done: false }] }];
          clearHoldTimer();
          HOLD_IDX = 0; HOLD_ITEM_U = 'hi1'; HOLD_SET_U = 'hs1'; HOLD_TARGET = 30; HOLD_START = Date.now() - 120000;
          toggleHold(0);
          const stopCapped = ST.sd[0].sets[0].r === 30 && HOLD_PAUSED && holdHeldSecs() === 30 && !ST.sd[0].sets[0].done; // the button pauses; Log is a separate tap
          clearHoldTimer();
          HOLD_IDX = 1; HOLD_ITEM_U = 'hi1'; HOLD_SET_U = 'hs2'; HOLD_TARGET = 30; HOLD_START = Date.now() - 95000;
          finishRunningHold();
          const finishCapped = ST.sd[0].sets[1].r === 30 && HOLD_IDX === null;
          const wip = { unit: 'kg', day: 'push', wid: 'hw-reload', exi: 0, sd: [{ u: 'hi2', ex: plank, holdTarget: 40, sets: [{ u: 'hs3', t: 'x', w: 0, r: 0, done: false }] }], t0: Date.now() - 180000, holdIdx: 0, holdItemU: 'hi2', holdSetU: 'hs3', holdStart: Date.now() - 180000, holdTarget: 40, screen: 'wo' };
          localStorage.setItem('gp_wip', JSON.stringify(wip));
          restoreInProgress();
          const reloadCapped = ST.sd[0].sets[0].r === 40 && ST.sd[0].sets[0].done === true && HOLD_IDX === null && HOLD_ITEM_U === null;
          const rec = buildRec();
          const notCopied = !('holdTarget' in rec.exercises[0]);
          clearInProgress(); clearHoldTimer();
          out.holdCapsAndNoHistoryCopy = stopCapped && finishCapped && reloadCapped && notCopied;
        } finally {
          clearHoldTimer();
          ST.history = origHist; ST.sd = origSd; ST.exi = origExi; ST.day = origDay;
        }
      } finally {
        ST.bw = origBW; CFG.bw = origCfgBW; CFG.bf = origCfgBF; CFG.ht = origCfgHT; CFG.unit = origUnit;
      }
      return out;
    });
    for (const [k, v] of Object.entries(t4)) {
      results.push({ name: `T4: ${k}`, pass: v === true, actual: v, expected: true });
    }
  }

  await browser.close();
  server.close();

  // The GAINPATH MATH section must stay free of DOM access, storage writes and
  // UI, so it can be tested (and later moved into a module) on its own.
  const html = (await appSources(ROOT)).map((x) => x.text).join('\n');
  const sec = html.split('// ═══ GAINPATH MATH —')[1]?.split('// ═══ END GAINPATH MATH ═══')[0];
  const code = (sec || '').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const banned = code.match(/\bgid\(|\bdocument\.|innerHTML|textContent|\bsave[A-Z]\w*\(|localStorage|\balert\(|\btrack\(|\bss\(|\brender[A-Z]\w*\(/g);
  results.push({ name: 'math section: exists and has no DOM/storage/UI calls', pass: !!sec && !banned, actual: sec ? (banned || []) : 'section markers missing', expected: [] });

  // Regression test (item 11): clearing firstName while lastName remains must survive reload;
  // migrateName() only migrates true legacy data without firstName/lastName keys.
  {
    const vm = await import('node:vm');
    const stateSrc = await readFile(path.join(ROOT, 'js', 'state.js'), 'utf8');
    const match = stateSrc.match(/function migrateName\([\s\S]*?\n\}/);
    const ctx = { CFG: { name: 'Smith', firstName: '', lastName: 'Smith' } };
    vm.runInNewContext((match ? match[0] : '') + ';', ctx);
    ctx.migrateName({ name: 'Smith', firstName: '', lastName: 'Smith' });
    const keptBlankModern = ctx.CFG.firstName === '' && ctx.CFG.lastName === 'Smith';
    ctx.CFG = { name: 'Smith', firstName: '', lastName: 'Smith' };
    ctx.migrateName();
    const keptBlankNoArg = ctx.CFG.firstName === '' && ctx.CFG.lastName === 'Smith';
    ctx.CFG = { name: 'Alex Smith', firstName: '', lastName: '' };
    ctx.migrateName({ name: 'Alex Smith' });
    const migratedLegacy = ctx.CFG.firstName === 'Alex' && ctx.CFG.lastName === 'Smith';
    ctx.CFG = { name: 'Alex Smith', firstName: '', lastName: '' };
    ctx.migrateName({ name: 'Alex Smith', firstName: '', lastName: '' });
    const migratedRestoredLegacy = ctx.CFG.firstName === 'Alex' && ctx.CFG.lastName === 'Smith';
    ctx.CFG = { name: '   ', firstName: '', lastName: '' };
    ctx.migrateName({ name: '   ', firstName: '', lastName: '' });
    const ignoredWhitespace = ctx.CFG.firstName === '' && ctx.CFG.lastName === '';
    results.push({ name: 'migrateName: preserves cleared firstName with surname and migrates legacy profiles', pass: keptBlankModern && keptBlankNoArg && migratedLegacy && migratedRestoredLegacy && ignoredWhitespace, actual: { keptBlankModern, keptBlankNoArg, migratedLegacy, migratedRestoredLegacy, ignoredWhitespace }, expected: { keptBlankModern: true, keptBlankNoArg: true, migratedLegacy: true, migratedRestoredLegacy: true, ignoredWhitespace: true } });
  }

  // G2: mobility rules + sessionSetCounts (pure source/logic checks via vm)
  {
    const vm = await import('node:vm');
    const exSrc = await readFile(path.join(ROOT, 'js', 'exercises.js'), 'utf8');
    const mathSrc = await readFile(path.join(ROOT, 'js', 'math.js'), 'utf8');
    const mgLine = (exSrc.match(/const MG_LIST=\[.*?\];/) || [''])[0];
    const mgCtx = {};
    vm.runInNewContext(mgLine + ';isMobility=ex=>!!(ex&&ex.mg==="mobility");var _last=MG_LIST[MG_LIST.length-1];', mgCtx);
    results.push({ name: 'G2 mobility: mobility is last in MG_LIST', pass: mgCtx._last === 'mobility', actual: mgCtx._last, expected: 'mobility' });
    const scMatch = mathSrc.match(/function sessionSetCounts\([\s\S]*?\n\}/);
    const scCtx = {};
    vm.runInNewContext((scMatch ? scMatch[0] : '') + ';', scCtx);
    const sc = scCtx.sessionSetCounts({ exercises: [{ sets: [{ t: 'w', done: true }, { t: 'x', done: true }, { t: 'x', done: true }, { t: 'x', done: false }] }] });
    results.push({ name: 'G2 B17: sessionSetCounts separates work sets and warm-ups', pass: sc.work === 2 && sc.wu === 1, actual: sc, expected: { work: 2, wu: 1 } });
    const climbSrc = await readFile(path.join(ROOT, 'js', 'climb.js'), 'utf8');
    const pdfUsesCounts = /genPDF[\s\S]*?sessionSetCounts\(h\)/.test(climbSrc) && /Work sets \(\+/.test(climbSrc);
    results.push({ name: 'H1-9: monthly PDF totals sets through sessionSetCounts with warm-ups separate', pass: pdfUsesCounts, actual: pdfUsesCounts, expected: true });
    // D2 #1: pure moveEditRow helper preserves superset membership, plans and linkNext
    const deSrc = await readFile(path.join(ROOT, 'js', 'day-edit.js'), 'utf8');
    const mvMatch = deSrc.match(/function moveEditRow\([\s\S]*?\n\}/);
    const mvCtx = {};
    if (mvMatch) vm.runInNewContext(mvMatch[0] + ';', mvCtx);
    const hasMv = typeof mvCtx.moveEditRow === 'function';
    const base = [{ name: 'A', linkNext: true, plannedW: 80 }, { name: 'B', linkNext: false, plannedW: 60 }, { name: 'C', linkNext: false, plannedW: 100 }];
    const rIn = hasMv ? mvCtx.moveEditRow(base, 0, 1) : { list: [], index: -1 };
    const rEdge = hasMv ? mvCtx.moveEditRow(base, 1, 1) : { list: [], index: -1 };
    const rUp = hasMv ? mvCtx.moveEditRow(base, 2, -1) : { list: [], index: -1 };
    const rNoop = hasMv ? mvCtx.moveEditRow(base, 0, -1) : { list: [], index: -1 };
    results.push({
      name: 'D2 #1: moveEditRow swaps inside group and moves whole group at edge without mutating input',
      pass: hasMv &&
        rIn.index === 1 && rIn.list.map(e => `${e.name}:${e.linkNext?1:0}:${e.plannedW}`).join(',') === 'B:1:60,A:0:80,C:0:100' &&
        rEdge.index === 2 && rEdge.list.map(e => `${e.name}:${e.linkNext?1:0}:${e.plannedW}`).join(',') === 'C:0:100,A:1:80,B:0:60' &&
        rUp.index === 0 && rUp.list.map(e => `${e.name}:${e.linkNext?1:0}:${e.plannedW}`).join(',') === 'C:0:100,A:1:80,B:0:60' &&
        rNoop.index === 0 && base[0].name === 'A' && base[0].linkNext === true,
      actual: { rIn, rEdge, rUp, rNoop },
      expected: 'B:1:60,A:0:80,C:0:100 / C:0:100,A:1:80,B:0:60'
    });
  }

  // T10 #7: holdRemainingSecs uses ceil (never finishes 0.5 s early)
  {
    const vm = await import('node:vm');
    const stSrc = await readFile(path.join(ROOT, 'js', 'state.js'), 'utf8');
    const totalMatch = stSrc.match(/function holdTotalHeldMs\([\s\S]*?\n\}/);
    const fnMatch = stSrc.match(/function holdRemainingSecs\([\s\S]*?\n\}/);
    const ctx = { HOLD_START: 1000, HOLD_TARGET: 30, HOLD_HELD_MS: 0, HOLD_PAUSED: false, ST: { paused: false, pausedAt: null } };
    if (totalMatch && fnMatch) vm.runInNewContext(totalMatch[0] + ';\n' + fnMatch[0] + ';', ctx);
    const hasFn = typeof ctx.holdRemainingSecs === 'function' && typeof ctx.holdTotalHeldMs === 'function';
    const rAt296 = hasFn ? ctx.holdRemainingSecs(1000 + 29600) : -1;
    const rAt300 = hasFn ? ctx.holdRemainingSecs(1000 + 30000) : -1;
    const rAt001 = hasFn ? ctx.holdRemainingSecs(1000 + 100) : -1;
    // Held/paused cases
    ctx.HOLD_HELD_MS = 10000; ctx.HOLD_START = 5000; ctx.HOLD_PAUSED = false;
    const rHeldRun = hasFn ? ctx.holdRemainingSecs(5000 + 4600) : -1; // 14.6s held -> 16s left
    ctx.HOLD_PAUSED = true; ctx.HOLD_START = null;
    const rHeldPaused = hasFn ? ctx.holdRemainingSecs(99999) : -1; // frozen at 10s held -> 20s left
    ctx.HOLD_PAUSED = false; ctx.HOLD_START = 5000; ctx.ST = { paused: true, pausedAt: 8000 };
    const rWoPaused = hasFn ? ctx.holdRemainingSecs(99999) : -1; // frozen at 10+3=13s -> 17s left
    const hasEndTimer = /HOLD_END_TIMER=setTimeout\(tick,leftMs\)/.test(stSrc) && /elapsedMs>=target\*1000/.test(stSrc);
    results.push({
      name: 'T10 #7: holdRemainingSecs uses ceil and tick checks exact elapsedMs >= target*1000 with end timeout',
      pass: hasFn && rAt296 === 1 && rAt300 === 0 && rAt001 === 30 && rHeldRun === 16 && rHeldPaused === 20 && rWoPaused === 17 && hasEndTimer,
      actual: { hasFn, rAt296, rAt300, rAt001, rHeldRun, rHeldPaused, rWoPaused, hasEndTimer },
      expected: { hasFn: true, rAt296: 1, rAt300: 0, rAt001: 30, rHeldRun: 16, rHeldPaused: 20, rWoPaused: 17, hasEndTimer: true }
    });
  }

  // Known bugs (see the [Bn] ids) are reported but don't fail the run; one
  // that starts passing is flagged so it can be promoted to a normal check.
  const failed = results.filter(r => !r.pass && !r.known);
  for (const r of results) {
    const tag = r.known ? (r.pass ? 'FIXED?' : 'KNOWN') : (r.pass ? 'PASS' : 'FAIL');
    console.log(`${tag.padEnd(6)}${r.name}`);
    if (!r.pass) console.log(`      expected: ${JSON.stringify(r.expected)}\n      actual:   ${JSON.stringify(r.actual)}`);
  }
  const knownOpen = results.filter(r => r.known && !r.pass), knownFixed = results.filter(r => r.known && r.pass);
  if (knownOpen.length) console.log(`\nKNOWN BUGS still open: ${[...new Set(knownOpen.map(r => r.known))].join(', ')} (${knownOpen.length} checks)`);
  if (knownFixed.length) console.log(`Known-bug checks now passing — promote to check(): ${knownFixed.map(r => r.name).join('; ')}`);
  if (pageErrors.length) console.log('\nPage errors during test run:\n' + pageErrors.join('\n'));

  console.log(`\n${results.filter(r => !r.known && r.pass).length}/${results.filter(r => !r.known).length} passed.`);
  process.exit(failed.length > 0 || pageErrors.length > 0 ? 1 : 0);
}

main();
