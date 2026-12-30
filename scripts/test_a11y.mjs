#!/usr/bin/env node
// Accessibility checks in real browsers (Chromium and WebKit), keyboard-driven:
//  - every sheet/dialog: accessible name, focus moves in, Tab stays inside, the
//    page behind is inert, Escape closes it (not the recovery sheet), focus
//    returns to the control that opened it
//  - every set-row control has a unique accessible name that says which set,
//    in English, Japanese and Korean, and the row still fits at 360px
//  - controls without a name anywhere in the app's markup
//  - role="button" cards answer the keyboard; the rest countdown stays silent
//  - Japanese and Korean: the operational screens (failed-save alert, recovery
//    sheet, backup status, install banner, rest screen, feelings, summary) show
//    translated text, no raw keys and no English leftovers, and display dates
//    follow the language while stored dates stay as they were
// This is automated coverage, not an accessibility audit: VoiceOver, 200% text
// scaling and an installed PWA still need a person (see
// docs/audits/2026-10-16/MANUAL-CHECKS.md).
// Usage: npm run test:a11y

import { chromium, webkit } from './lib/browsers.mjs';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// A11Y_ENGINE=webkit|chromium and A11Y_ONLY=<test function name> run part of the suite;
// give parallel runs their own A11Y_PORT.
const PORT = Number(process.env.A11Y_PORT) || 8753;
const MIME = { '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = await new Promise((resolve) => {
  const s = createServer(async (req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    let data; try { data = await readFile(path.join(ROOT, u === '/' ? '/index.html' : u)); } catch { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(u)] || 'application/octet-stream' }); res.end(data);
  });
  s.listen(PORT, () => resolve(s));
});

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
const CFG0 = { name: 'A11y Test', firstName: 'A', sex: 'male', setup: true, unit: 'kg', exp: 'intermediate', goal: 'definition', split: 'pplul', freq: 5, warmup: true, wuReps: 12, prefReps: 10, prefRest: 90, prefSets: 3, startingWeights: 'manual', keyLifts: {}, lastSeenVersion: '9.9.9', tutorialSeen: true, badgesIntroSeen: true };

async function boot(engine, lang = 'en', size = { width: 390, height: 844 }) {
  const browser = await engine.launch();
  const ctx = await browser.newContext({ viewport: size, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/index.html`);
  await page.evaluate((c) => {
    localStorage.setItem('gp_cfg', JSON.stringify(c)); localStorage.setItem('gp_a2hs_dismissed', 'true'); localStorage.setItem('gp_last_export', new Date().toISOString());
  }, { ...CFG0, lang });
  await page.reload(); await page.waitForSelector('#s-home.active');
  return { browser, page, errors };
}

// A temporary control that has focus when the sheet opens, so "focus returns to
// the opener" has something to return to.
const withTrigger = (page, open) => page.evaluate((open) => {
  let b = document.getElementById('a11y-trigger');
  if (!b) { b = document.createElement('button'); b.id = 'a11y-trigger'; b.textContent = 'opener'; document.body.appendChild(b); }
  b.focus(); new Function(open)();
}, open);

const SHEETS = [
  { id: 'cancelwo-sheet', open: 'openCancelWorkoutSheet()', label: 'cancel workout', alert: true },
  { id: 'discardse-sheet', open: 'openDiscardSessionSheet()', label: 'discard session edit', alert: true },
  { id: 'replacewo-sheet', open: "ST.day='push';openReplaceWorkoutSheet(()=>{});ST.day=null;", label: 'replace workout', alert: true },
  { id: 'exnow-sheet', open: "ST.editList=[{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell'}];openExNowSheet(0)", label: 'exercise now' },
  { id: 'exinfo-sheet', open: "showExInstructions('Barbell bench press')", label: 'exercise info' },
  { id: 'exinfo-sheet', open: "showPRHistory('Barbell bench press')", label: 'PR history' },
  { id: 'exnotes-sheet', open: "ST.day='push';ST.exi=0;ST.sd=[{u:'u1',ex:{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell'},sets:[{u:'s1',w:60,r:8,t:'x',done:false}]}];renderEx();ss('wo');openExNotesSheet()", label: 'workout notes' },
  { id: 'whatsnew-sheet', open: 'showWhatsNew()', label: "what's new" },
  { id: 'bdg-sheet', open: 'showBadge(BADGES[0].id)', label: 'badge' },
  { id: 'prgrp-sheet', open: "ST.prs['Barbell bench press']={w:100,r:5,date:'Jan 1, 2026'};showPRGroup('chest')", label: 'PR group' },
  { id: 'chdata-sheet', open: "CH_DATA.strength={title:'Bench',col:'Max',rows:[['Jan 1','60kg'],['Jan 8','65kg']]};openChartData('strength')", label: 'chart data table' },
  { id: 'privacy-sheet', open: 'window.GP_NATIVE=true;openFullPrivacy()', label: 'native privacy policy' },
  { id: 'ph-view', open: "PH_VIEW={p:{dk:'2026-10-01'},blob:new Blob([]),url:'blob:none'};gid('ph-view-date').textContent='1 Oct';gid('ph-view').style.display='flex';modalOpen('ph-view',closePhoto,{trigger:document.activeElement})", label: 'photo viewer' },
  { id: 'v3d-dialog', open: "const k=Object.keys(EX_3D)[0];if(k)openViewer3D(k,'Barbell bench press');else{EX_3D['flat-barbell-bench-press']=['barbell-bench-press',3.6,[1]];openViewer3D('flat-barbell-bench-press','Barbell bench press');delete EX_3D['flat-barbell-bench-press'];}", label: '3D viewer' },
];

async function sheetTests(engine, tag) {
  const { browser, page, errors } = await boot(engine);
  for (const sh of SHEETS) {
    await withTrigger(page, sh.open);
    const info = await page.evaluate((id) => {
      const el = document.getElementById(id), lb = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((x) => document.getElementById(x)).filter(Boolean);
      return { role: el.getAttribute('role'), modal: el.getAttribute('aria-modal'), name: lb.map((n) => n.textContent.trim()).join(' ').trim(), inside: el.contains(document.activeElement),
        inertBehind: !!document.querySelector('#s-home[inert], .app[inert]') || [...document.querySelectorAll('[inert]')].length > 0, selfInert: !!el.closest('[inert]') };
    }, sh.id);
    check(`${tag} ${sh.label}: is a modal dialog with a name`, (info.role === 'dialog' || info.role === 'alertdialog') && info.modal === 'true' && info.name.length > 0, info);
    check(`${tag} ${sh.label}: focus moves inside, the page behind is inert, the sheet is not`, info.inside && info.inertBehind && !info.selfInert, info);
    let escaped = false;
    for (let i = 0; i < 12 && !escaped; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate((id) => document.getElementById(id).contains(document.activeElement), sh.id))) escaped = true; }
    for (let i = 0; i < 3 && !escaped; i++) { await page.keyboard.press('Shift+Tab'); if (!(await page.evaluate((id) => document.getElementById(id).contains(document.activeElement), sh.id))) escaped = true; }
    check(`${tag} ${sh.label}: Tab and Shift+Tab stay inside`, !escaped);
    await page.keyboard.press('Escape');
    const after = await page.evaluate((id) => ({ shown: getComputedStyle(document.getElementById(id)).display !== 'none', focusOnOpener: document.activeElement && document.activeElement.id === 'a11y-trigger', inert: document.querySelectorAll('[inert]').length }), sh.id);
    check(`${tag} ${sh.label}: Escape closes it, returns focus to the opener and releases the page`, !after.shown && after.focusOnOpener && after.inert === 0, after);
  }
  // F17: Settings isn't a tab, so no tab looks selected there; coming back restores the tab you were on.
  await page.evaluate(() => { stab('pr'); openSettings(); });
  const tabsInSettings = await page.evaluate(() => [...document.querySelectorAll('#bnav .on')].map((b) => b.id));
  await page.evaluate(() => ss('home'));
  const tabsBack = await page.evaluate(() => ({ on: [...document.querySelectorAll('#bnav .on')].map((b) => b.id), pane: getComputedStyle(document.getElementById('p-pr')).display }));
  check(`${tag} F17: opening Settings from PRs leaves no tab highlighted`, tabsInSettings.length === 0, tabsInSettings);
  check(`${tag} F17: back from Settings, the tab you were on is highlighted again`, tabsBack.on.length === 1 && tabsBack.on[0] === 'bn-pr' && tabsBack.pane === 'block', tabsBack);
  await page.evaluate(() => stab('wk'));
  // The recovery sheet must be answered, not dismissed.
  await page.evaluate(() => { LOAD_BAD.gp_bw = '{bad'; showLoadRecovery(); });
  const lr = await page.evaluate(() => { const el = gid('load-recovery'); return { inside: el.contains(document.activeElement), role: el.getAttribute('role') }; });
  await page.keyboard.press('Escape');
  const lrAfter = await page.evaluate(() => getComputedStyle(gid('load-recovery')).display !== 'none');
  check(`${tag} recovery sheet: takes focus, is an alertdialog and Escape does not dismiss it`, lr.inside && lr.role === 'alertdialog' && lrAfter, { lr, lrAfter });
  // GP-07: the failed-save alert's Back up button stays reachable by Tab while the recovery sheet is open.
  await page.evaluate(() => { saveFailed('data'); });
  let reachedBackup = false;
  for (let i = 0; i < 12 && !reachedBackup; i++) { await page.keyboard.press('Tab'); reachedBackup = await page.evaluate(() => gid('save-alert').contains(document.activeElement)); }
  check(`${tag} GP-07: Tab reaches Back up in the save alert while a sheet is open`, reachedBackup);
  // GP-08: the viewport does not turn off pinch zoom.
  check(`${tag} GP-08: viewport allows user zoom`, await page.evaluate(() => !/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(document.querySelector('meta[name=viewport]').content)));
  // T4: Log weight fields are all labelled and Climb > Body stays inside viewport width
  await page.evaluate(() => { stab('ch'); chSeg('body'); openLogBW(); });
  const bwA11y = await page.evaluate(() => {
    const ids = ['bw-date', 'bw-w-inp', 'bw-fat-inp', 'bw-bmi-inp', 'bw-lean-inp', 'bw-waist-inp', 'bw-arms-inp', 'bw-ht-inp'];
    const unnamed = ids.filter((id) => {
      const el = document.getElementById(id);
      if (!el) return true;
      const lbl = document.querySelector(`label[for="${id}"]`);
      return !((lbl && lbl.textContent.trim()) || el.getAttribute('aria-label'));
    });
    const hasPicker = !!document.getElementById('bw-metric') && !!document.getElementById('bw-metric').getAttribute('aria-label');
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    // Fails on GitHub's Linux only so far: name what sticks out, and how wide it is.
    const wide = overflow ? [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 8).map((e) => `${e.tagName}#${e.id}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`) : [];
    closeLogBW();
    return { unnamed, hasPicker, overflow, wide };
  });
  check(`${tag} T4: Log weight fields are named, chart picker is named, Climb > Body fits width`,
    bwA11y.unnamed.length === 0 && bwA11y.hasPicker && !bwA11y.overflow, bwA11y);
  check(`${tag} GP-09: backup and feedback results are polite status regions`, await page.evaluate(() => ['ex-st', 'fb-status'].every((id) => gid(id).getAttribute('role') === 'status' && gid(id).getAttribute('aria-live') === 'polite')));
  check(`${tag} no page errors`, errors.length === 0, errors);
  await browser.close();
}

// GP-10: when Chart.js can't load, the card says so, keeps the numbers as text, and Retry draws the chart.
async function chartFailTests(engine, tag) {
  const { browser, page, errors } = await boot(engine);
  let block = true;
  await page.route('**/vendor/chart-*.js', (r) => (block ? r.abort() : r.continue()));
  // Dates relative to today: fixed ones age out of the chart's 30-day window and leave nothing to draw.
  await page.evaluate(() => { const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }; ST.bw = [{ dk: ago(20), w: 80 }, { dk: ago(13), w: 79 }, { dk: ago(7), w: 78.5 }]; stab('ch'); chSeg('body'); });
  await page.waitForFunction(() => /couldn.t load/i.test(gid('bw-one').innerText), null, { timeout: 8000 });
  const failed = await page.evaluate(() => ({ text: gid('bw-one').innerText, canvas: getComputedStyle(gid('bw-cv')).display }));
  check(`${tag} GP-10: a blocked chart library shows a message, the latest and best values and Retry`, failed.canvas === 'none' && /78\.5/.test(failed.text) && /80/.test(failed.text) && /try again/i.test(failed.text), failed);
  block = false;
  await page.evaluate(() => gid('bw-one').querySelector('button').click());
  await page.waitForFunction(() => typeof Chart !== 'undefined' && !!ST.bwChart, null, { timeout: 8000 });
  check(`${tag} GP-10: Retry draws exactly one chart`, await page.evaluate(() => getComputedStyle(gid('bw-cv')).display === 'block' && gid('bw-one').style.display === 'none'));
  check(`${tag} no page errors`, errors.length === 0, errors);
  await browser.close();
}

// During a workout the picture and steps live behind the "How to do it" button
// inside #exinfo-sheet, so the set rows sit above the fold on the first view.
async function exImageTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 375, height: 667 });
  const spriteReqs = [];
  page.on('request', (req) => { if (/\/images\/exercises\/(anim\/|3d\/.*-24\.webp)/.test(req.url())) spriteReqs.push(req.url()); });
  const setup = `CFG.startingWeights='manual';ST.day='push';ST.exi=0;ST.t0=Date.now();ST.sd=[{ex:{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell',webp:true},sets:[{w:20,r:12,t:'w',done:false},{w:60,r:8,t:'x',done:false}],sugDone:true}];renderEx();ss('wo');`;
  await page.evaluate(setup);
  const first = await page.evaluate(() => {
    const btn = document.querySelector('#ex-area button.bs[onclick*="showExInstructions"]');
    const r = document.querySelector('#ex-area .sr');
    return {
      picInArea: !!document.querySelector('#ex-area .ex-imgbox, #ex-area .ex-img'),
      rowTop: r ? Math.round(r.getBoundingClientRect().top) : null,
      btnExists: !!btn,
      btnH: btn ? Math.round(btn.getBoundingClientRect().height) : 0,
      btnText: btn ? btn.textContent.trim() : '',
      btnAria: btn ? btn.getAttribute('aria-label') : null,
    };
  });
  check(`${tag} F18: no picture inside #ex-area on the first view`, !first.picInArea, first);
  check(`${tag} F18: first set row top < 400px at 375x667 on the first view (${first.rowTop}px)`, first.rowTop !== null && first.rowTop < 400, first);
  check(`${tag} F18: How-to button is >= 40px tall with visible-text accessible name in en`, first.btnExists && first.btnH >= 40 && first.btnText.includes('How to do it') && !first.btnAria, first);
  await page.evaluate(setup);
  const secondPic = await page.evaluate(() => !!document.querySelector('#ex-area .ex-imgbox, #ex-area .ex-img'));
  check(`${tag} F18: no picture inside #ex-area on later renders`, !secondPic);
  check(`${tag} F18: sprite is not requested before opening the sheet`, spriteReqs.length === 0, spriteReqs);
  // Press How-to button
  await page.focus('#ex-area button.bs[onclick*="showExInstructions"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const i = document.querySelector('#exinfo-pic .ex-img'); return i && i.complete && i.naturalWidth > 0; });
  await page.waitForFunction(() => {
    const el = document.querySelector('#exinfo-pic .ex-loop[data-seq="n"], #exinfo-pic .ex-loop[data-seq="m"]');
    return !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
  }, null, { timeout: 3000 });
  const sheet = await page.evaluate(() => {
    const sh = document.getElementById('exinfo-sheet'), pic = document.getElementById('exinfo-pic'), list = document.getElementById('exinfo-list');
    const pb = pic ? pic.getBoundingClientRect() : null, lb = list ? list.getBoundingClientRect() : null;
    const loop = pic && pic.querySelector('.ex-loop[data-seq="n"], .ex-loop[data-seq="m"]');
    return {
      open: sh && getComputedStyle(sh).display !== 'none',
      hasImgBox: !!(pic && pic.querySelector('.ex-imgbox')),
      aboveList: !!(pb && lb && pb.bottom <= lb.top + 4),
      steps: list ? list.querySelectorAll('li').length : 0,
      spriteVisible: !!(loop && getComputedStyle(loop).display !== 'none' && loop.getBoundingClientRect().height > 0),
    };
  });
  check(`${tag} F18: How-to opens #exinfo-sheet with the picture above a non-empty step list`, sheet.open && sheet.hasImgBox && sheet.aboveList && sheet.steps > 0, sheet);
  check(`${tag} F18: sprite loads and .ex-loop is visible after opening the sheet`, spriteReqs.some((u) => /flat-barbell-bench-press(-24)?\.webp/.test(u)) && sheet.spriteVisible, { spriteReqs, spriteVisible: sheet.spriteVisible });
  await page.keyboard.press('Escape');
  const afterClose = await page.evaluate(() => ({
    picHtml: (document.getElementById('exinfo-pic') || {}).innerHTML || '',
    focusOnBtn: !!(document.activeElement && document.activeElement.matches('#ex-area button.bs[onclick*="showExInstructions"]')),
  }));
  check(`${tag} F18: closing empties #exinfo-pic and returns focus to the How-to button`, afterClose.picHtml === '' && afterClose.focusOnBtn, afterClose);
  // Click How-to with the mouse (WebKit does not focus buttons on pointer click by default) and verify focus return.
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.click('#ex-area button.bs[onclick*="showExInstructions"]');
  await page.waitForSelector('#exinfo-sheet', { state: 'visible' });
  await page.keyboard.press('Escape');
  const focusAfterClick = await page.evaluate(() => !!(document.activeElement && document.activeElement.matches('#ex-area button.bs[onclick*="showExInstructions"]')));
  check(`${tag} F18: clicking How-to with the mouse and closing with Escape returns focus to the button`, focusAfterClick);
  // Check ja and ko How-to button height and visible-text accessible name
  for (const [lang, want] of [['ja', 'やり方を見る'], ['ko', '동작 방법 보기']]) {
    const binfo = await page.evaluate(([l, w]) => {
      const old = CFG.lang; CFG.lang = l; renderEx();
      const b = document.querySelector('#ex-area button.bs[onclick*="showExInstructions"]');
      const out = b ? { h: Math.round(b.getBoundingClientRect().height), text: b.textContent.trim(), aria: b.getAttribute('aria-label'), ok: b.textContent.trim().includes(w) && !b.getAttribute('aria-label') } : null;
      CFG.lang = old; renderEx(); return out;
    }, [lang, want]);
    check(`${tag} F18: How-to button is >= 40px tall with visible-text accessible name in ${lang}`, !!binfo && binfo.h >= 40 && binfo.ok, binfo);
  }
  // Old saved config with exImgSeen still loads
  await page.evaluate(() => { ST.day = null; clearInProgress(); const c = JSON.parse(localStorage.getItem('gp_cfg')); c.exImgSeen = ['flat-barbell-bench-press']; localStorage.setItem('gp_cfg', JSON.stringify(c)); });
  await page.reload(); await page.waitForSelector('#s-home.active');
  const loaded = await page.evaluate(() => CFG.setup === true && !Object.keys(LOAD_BAD || {}).length);
  check(`${tag} F18: a saved config with exImgSeen still loads`, loaded);
  check(`${tag} F18: no page errors`, errors.length === 0, errors);
  await browser.close();
  // When all images under images/exercises fail to load, the placeholder shows with no blank loop or toggle.
  {
    const { browser: b2, page: p2, errors: e2 } = await boot(engine, 'en', { width: 375, height: 667 });
    await p2.route('**/images/exercises/**', (r) => r.abort());
    await p2.evaluate(setup);
    await p2.click('#ex-area button.bs[onclick*="showExInstructions"]');
    await p2.waitForFunction(() => !!document.querySelector('#exinfo-pic .ex-img-fallback'));
    const fb = await p2.evaluate(() => {
      const pic = document.getElementById('exinfo-pic');
      const box = pic && pic.querySelector('.ex-imgbox');
      const ph = pic && pic.querySelector('.ex-img-fallback');
      const loop = pic && pic.querySelector('.ex-loop');
      const toggle = pic && pic.querySelector('.ex-loop-toggle');
      return {
        hasHasLoop: !!(box && box.classList.contains('ex-hasloop')),
        phVisible: !!(ph && getComputedStyle(ph).display !== 'none' && ph.getBoundingClientRect().height > 0),
        phText: ph ? ph.textContent.trim() : '',
        loopHidden: !loop || getComputedStyle(loop).display === 'none',
        toggleHidden: !toggle || getComputedStyle(toggle).display === 'none',
      };
    });
    check(`${tag} F18: failed exercise images show placeholder text with no blank loop or toggle`, !fb.hasHasLoop && fb.phVisible && fb.phText.length > 0 && fb.loopHidden && fb.toggleHidden, fb);
    check(`${tag} F18 (aborted images): no page errors`, e2.length === 0, e2);
    await b2.close();
  }
}

// F10: Home has one primary action (start the suggested day); Repeat last is secondary; the streak card is
// compact until the first full week has been completed.
async function homeTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 390, height: 844 });
  const hist = (d) => ({ day: 'push', dayName: 'Push', date: d, dk: d, mk: d.slice(0, 7), dur: '40m', sets: 1, feel: 'good', exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 60, r: 8 }] }] });
  await page.evaluate((h) => { ST.history = [h]; refreshHome(); }, hist('2026-10-26'));
  const a = await page.evaluate(() => { const vis = (el) => !!el && getComputedStyle(el).display !== 'none'; const p = [...document.querySelectorAll('#p-wk .bp')].filter(vis);
    return { primary: p.map((b) => b.id), startText: (document.getElementById('h-start-btn') || {}).textContent, sug: getDayName(suggested()), repeatClass: (document.getElementById('h-repeat-btn') || {}).className, compact: document.getElementById('hm-streak').classList.contains('compact') }; });
  check(`${tag} F10: exactly one primary button on Home, and it starts the suggested day`, a.primary.length === 1 && a.primary[0] === 'h-start-btn' && !!a.startText && a.startText.includes(a.sug), a);
  check(`${tag} F10: Repeat last workout is a secondary button`, /\bbs\b/.test(a.repeatClass) && !/\bbp\b/.test(a.repeatClass), a.repeatClass);
  check(`${tag} F10: before a full week the streak card is compact`, a.compact, a);
  await page.evaluate(() => { ST.badges = { ...(ST.badges || {}), perfect_week: { dk: '2026-10-19' } }; refreshHome(); });
  check(`${tag} F10: after the first full week the streak hero comes back`, !(await page.evaluate(() => document.getElementById('hm-streak').classList.contains('compact'))));
  await page.click('#h-start-btn');
  check(`${tag} F10: the primary button opens the suggested day`, await page.evaluate(() => document.getElementById('s-dayedit').classList.contains('active') && ST.editDay === suggested()));
  check(`${tag} F10: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// F8: steppers and Log are at least 40px at every phone width; plate calculator and delete live in a per-row
// overflow panel; nothing overflows or clips. Languages too, since ja/ko labels are wider.
async function tapTargetTests(engine, tag) {
  for (const w of [360, 375, 390, 430]) {
    for (const lang of ['en', 'ja']) {
      const { browser, page, errors } = await boot(engine, lang, { width: w, height: 760 });
      await page.evaluate(() => { CFG.gymPlates = { 20: 2, 10: 2, 5: 2, 2.5: 2 }; CFG.startingWeights = 'manual'; ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now();
        ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', webp: true }, sets: [{ w: 20, r: 12, t: 'w', done: false }, { w: 60, r: 8, t: 'x', done: true }, { w: 60, r: 8, t: 'x', done: false }, { w: 50, r: 8, t: 'd', done: false }], sugDone: true }]; renderEx(); ss('wo'); });
      // Measure the settled screen: mid-way through screen-in's translateY, WebKit reports a 40px box as 39.99997.
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.animationName === 'screen-in').map((a) => a.finished)));
      const m = await page.evaluate(() => {
        const small = [], clipped = [];
        document.querySelectorAll('#ex-area .sr').forEach((row, ri) => {
          const rr = row.getBoundingClientRect();
          row.querySelectorAll('.sst:not(.plate), .log:not(.done), .more').forEach((b) => { const r = b.getBoundingClientRect(); if (r.width && (r.width < 40 || r.height < 40)) small.push([ri, b.className, Math.round(r.width), Math.round(r.height)]); });
          row.querySelectorAll('button,input').forEach((b) => { const r = b.getBoundingClientRect(); if (r.width && (r.right > rr.right + 0.5 || r.left < rr.left - 0.5)) clipped.push([ri, b.className, Math.round(r.right - rr.right)]); });
        });
        return { small, clipped, overflow: document.documentElement.scrollWidth - innerWidth, more: document.querySelectorAll('#ex-area .sr .more').length };
      });
      check(`${tag} F8 ${w}px ${lang}: steppers, Log and the overflow button are at least 40x40`, m.small.length === 0 && m.more > 0, m);
      check(`${tag} F8 ${w}px ${lang}: every control fits inside its row and the page does not scroll sideways`, m.clipped.length === 0 && m.overflow <= 0, m);
      if (w === 360 && lang === 'en') {
        const rowSets = () => page.evaluate(() => ST.sd[0].sets.length);
        const n0 = await rowSets();
        const btn = page.locator('#ex-area .sr .more').nth(2);
        check(`${tag} F8: the overflow panel starts closed`, (await btn.getAttribute('aria-expanded')) === 'false' && !(await page.locator('#ex-area .sr-more:visible').count()));
        await btn.click();
        const panel = await page.evaluate(() => { const p = [...document.querySelectorAll('#ex-area .sr-more')].find((x) => getComputedStyle(x).display !== 'none'); if (!p) return null; return [...p.querySelectorAll('button')].map((b) => ({ cls: b.className, h: Math.round(b.getBoundingClientRect().height) })); });
        check(`${tag} F8: opening it shows Plate calculator and Delete set as tall as the other buttons`, !!panel && panel.length === 2 && panel.every((b) => b.h >= 40), panel);
        check(`${tag} F8: aria-expanded is true while open`, (await btn.getAttribute('aria-expanded')) === 'true');
        await page.locator('#ex-area .sr-more:visible button.sdel').click();
        check(`${tag} F8: Delete in the panel removes the set`, (await rowSets()) === n0 - 1);
      }
      check(`${tag} F8 ${w}px ${lang}: no page errors`, errors.length === 0, errors);
      await browser.close();
    }
  }
}

const SET_ROW_SETUP = `
  CFG.startingWeights='manual';ST.day='push';ST.exi=0;ST.t0=Date.now();
  ST.sd=[{ex:{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell'},sets:[{w:20,r:12,t:'w',done:false},{w:60,r:8,t:'x',done:true},{w:60,r:8,t:'x',done:false},{w:50,r:8,t:'d',done:false}],sugDone:true}];
  renderEx();ss('wo');`;
async function setRowTests(engine, tag, lang) {
  const { browser, page, errors } = await boot(engine, lang, { width: 360, height: 740 });
  const run = async (setup, what) => {
    await page.evaluate(setup);
    const rows = await page.evaluate(() => [...document.querySelectorAll('#ex-area .sr')].map((r) => {
      const nameOf = (n) => n.getAttribute('aria-label') || (n.labels && n.labels[0] && n.labels[0].textContent.trim()) || n.textContent.trim();
      const ctl = [...r.querySelectorAll('button,input')].filter((n) => !n.closest('[aria-hidden="true"]') && n.getAttribute('tabindex') !== '-1');
      return { names: ctl.map(nameOf), fits: r.scrollWidth <= r.clientWidth + 1 };
    }));
    const all = rows.flatMap((r) => r.names);
    check(`${tag} set row (${what}, ${lang}): every control has a name, none is a raw key`, all.length > 0 && all.every((n) => n && !/^aria_|_btn$/.test(n)), all);
    check(`${tag} set row (${what}, ${lang}): names are unique across the whole list`, new Set(all).size === all.length, all);
    check(`${tag} set row (${what}, ${lang}): rows still fit at 360px`, rows.every((r) => r.fits));
    return all;
  };
  const names = await run(SET_ROW_SETUP, 'weighted');
  if (lang !== 'en') check(`${tag} set row (${lang}): labels are translated`, names.some((n) => /[぀-ヿ㐀-鿿가-힯]/.test(n)), names.slice(0, 4));
  await run(`ST.sd=[{ex:{name:'Push-up',mg:'chest',baseW:0,equip:'bodyweight',note:'bodyweight'},sets:[{w:0,r:10,t:'x',done:false},{w:5,r:10,t:'x',done:false}],sugDone:true}];renderEx();`, 'bodyweight');
  await run(`ST.sd=[{ex:{name:'Plank',mg:'core',baseW:0,equip:'bodyweight',note:'bodyweight',holdSecs:true},sets:[{w:0,r:30,t:'x',done:false},{w:0,r:30,t:'x',done:false}],sugDone:true}];renderEx();`, 'timed hold');
  await run(`ST.sd=[{ex:{name:'Weighted plank',mg:'core',baseW:10,equip:'barbell',holdSecs:true},sets:[{w:10,r:0,t:'x',done:false},{w:10,r:30,t:'x',done:false}],sugDone:true}];renderEx();`, 'weighted hold');
  check(`${tag} set row (${lang}): no page errors`, errors.length === 0, errors);
  await browser.close();
}

async function miscTests(engine, tag) {
  const { browser, page, errors } = await boot(engine);
  // role="button" cards and group tiles work from the keyboard, including nested PR history.
  await page.evaluate(() => { ST.prs = { 'Barbell bench press': { w: 100, r: 5, date: 'Jan 1, 2026' } }; bnav('pr'); prSeg('rec'); });
  await page.evaluate(() => document.querySelector('.pr-tile').focus());
  await page.keyboard.press('Enter');
  check(`${tag} PR group tile opens the group sheet with Enter`, await page.evaluate(() => getComputedStyle(gid('prgrp-sheet')).display !== 'none'));
  await page.evaluate(() => document.querySelector('#prgrp-list [role="button"]').focus());
  await page.keyboard.press('Enter');
  const nest1 = await page.evaluate(() => ({ hist: getComputedStyle(gid('exinfo-sheet')).display !== 'none', grp: getComputedStyle(gid('prgrp-sheet')).display !== 'none', locked: document.body.style.overflow === 'hidden' }));
  check(`${tag} PR history replaces the group sheet, one sheet at a time`, nest1.hist && !nest1.grp && nest1.locked, nest1);
  // Focus must be inside the top sheet, and its Close button must work by tap, not only Escape.
  const inTop = await page.evaluate(() => gid('exinfo-sheet').contains(document.activeElement) && !gid('exinfo-sheet').hasAttribute('inert') && !gid('exinfo-overlay').hasAttribute('inert'));
  const tapped = await page.click('#exinfo-sheet button[onclick="closeExInfoSheet()"]', { timeout: 3000 }).then(() => page.evaluate(() => getComputedStyle(gid('exinfo-sheet')).display === 'none' && getComputedStyle(gid('prgrp-sheet')).display !== 'none'), () => false);
  check(`${tag} nested PR history takes focus and closes by tap`, inTop && tapped, { inTop, tapped });
  await page.evaluate(() => document.querySelector('#prgrp-list [role="button"]').focus());
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const nest2 = await page.evaluate(() => ({ hist: getComputedStyle(gid('exinfo-sheet')).display !== 'none', grp: getComputedStyle(gid('prgrp-sheet')).display !== 'none', locked: document.body.style.overflow === 'hidden', onCard: !!(document.activeElement && document.activeElement.closest('#prgrp-list [role="button"]')) }));
  check(`${tag} Escape on PR history returns to the group sheet, locked, on the card`, !nest2.hist && nest2.grp && nest2.locked && nest2.onCard, nest2);
  await page.keyboard.press('Escape');
  const nest3 = await page.evaluate(() => ({ grp: getComputedStyle(gid('prgrp-sheet')).display !== 'none', unlocked: document.body.style.overflow === '', onTile: !!(document.activeElement && document.activeElement.classList.contains('pr-tile')) }));
  check(`${tag} second Escape closes group sheet, unlocks scroll, returns focus to tile`, !nest3.grp && nest3.unlocked && nest3.onTile, nest3);
  // A home banner keeps its gap above the header (the no-scroll rule for last elements must not reach it).
  const gap = await page.evaluate(() => { stab('wk'); const p = gid('prt-h'); p.innerHTML = '<div class="prt">x</div>'; const m = parseFloat(getComputedStyle(p.firstChild).marginBottom); renderHomeBanners(); return m; });
  check(`${tag} a home banner keeps space below it`, gap >= 8, gap);
  // Opening a badge group keeps keyboard focus on its header.
  const grpFocus = await page.evaluate(() => { stab('pr'); prSeg('bdg'); const h = document.querySelectorAll('.bdg-grp')[3]; h.focus(); h.click(); return document.activeElement.classList.contains('on') && ST.bdgGrp === 'work'; });
  check(`${tag} opening a badge group keeps focus on its header`, grpFocus);
  // Editing or deleting a session, or a restore, redraws whichever view is showing; warm-up-only lifts are not offered.
  const fresh = await page.evaluate(() => {
    const keep = [ST.history, ST.prs, window.confirm]; window.confirm = () => true;
    const rec = (dk, w, extra) => ({ day: 'push', dayName: 'Push', date: dk, dk, mk: dk.slice(0, 7), dur: '1:00', sets: 1, feel: 'good', exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w, r: 5 }] }].concat(extra || []) });
    ST.history = [rec('2026-10-01', 41), rec('2026-10-05', 52), rec('2026-10-09', 63, [{ name: 'Barbell squat', sets: [{ done: true, t: 'w', w: 20, r: 5 }] }])]; recomputePRs(); recomputeBadges();
    ST.calSeg = 'ex'; ss('home'); stab('cal');
    const pick = gid('ch-hist-sel').value, opts = gid('ch-hist-sel').options.length;
    openSession(0); deleteSession(); const afterDelete = gid('ch-hist').textContent;
    openSession(0); updSessionSet(0, 0, 'w', '77'); saveSessionEdit(); const afterEdit = gid('ch-hist').textContent;
    ST.prSeg = 'rec'; stab('pr'); ST.history = []; recomputePRs(); restoreDone('x'); const tiles = document.querySelectorAll('.pr-tile').length;
    [ST.history, ST.prs, window.confirm] = keep; ST.calSeg = 'cal'; recomputeBadges(); refreshHome();
    return { pick, opts, deleted: !afterDelete.includes('41kg'), edited: afterEdit.includes('77kg') && !afterEdit.includes('52kg'), tiles };
  });
  check(`${tag} Days and PRs redraw after a delete, an edit and a restore`, fresh.pick === 'Barbell bench press' && fresh.opts === 1 && fresh.deleted && fresh.edited && fresh.tiles === 0, fresh);
  // The countdown is not a live region; the once-per-rest status is.
  const live = await page.evaluate(() => ({ status: gid('r-sl').getAttribute('aria-live'), timerLive: !!gid('t-dsp').closest('[aria-live]') }));
  check(`${tag} rest: status is polite, the ticking countdown is not announced`, live.status === 'polite' && !live.timerLive, live);
  // Optional libraries are not part of startup: nothing external, nothing blocking,
  // and they arrive the first time a chart/PDF/feedback needs them.
  const boot0 = await page.evaluate(() => ({ external: document.querySelectorAll('script[src^="http"]').length, chart: typeof Chart, pdf: typeof window.jspdf, mail: typeof window.emailjs }));
  check(`${tag} startup: no external scripts, and Chart.js, jsPDF and EmailJS are not loaded yet`, boot0.external === 0 && boot0.chart === 'undefined' && boot0.pdf === 'undefined' && boot0.mail === 'undefined', boot0);
  // The page's Content-Security-Policy: an injected <script> tag must not run, a
  // request to a host that isn't the counter or EmailJS must be refused, and the app's own onclick handlers still work.
  const csp = await page.evaluate(async () => { const s = document.createElement('script'); s.textContent = 'window.__inl=1'; document.body.appendChild(s); const b = document.createElement('button'); b.setAttribute('onclick', 'window.__att=1'); document.body.appendChild(b); b.click(); b.remove(); let sent = true; try { await fetch('https://example.invalid/x', { mode: 'no-cors' }); } catch (e) { sent = false; } return { inline: window.__inl || 0, attr: window.__att || 0, sent }; });
  check(`${tag} policy: injected script tags do not run, other hosts are refused, onclick still works`, csp.inline === 0 && csp.attr === 1 && csp.sent === false, csp);
  await page.evaluate(() => {
    const rec = (dk, w) => ({ day: 'push', dayName: 'Push', date: dk, dk, mk: dk.slice(0, 7), dur: '1:00', sets: 1, feel: 'good', exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w, r: 5 }] }] });
    const ago = (n) => dkey(new Date(Date.now() - n * 864e5)); // inside the 30-day window Climb opens on
    ST.history = [rec(ago(12), 60), rec(ago(3), 70)]; recomputePRs(); bnav('ch');
  });
  const charted = await page.waitForFunction(() => !!ST.chart && typeof Chart === 'function', null, { timeout: 8000 }).then(() => true).catch(() => false);
  check(`${tag} Climb draws its chart after loading Chart.js on demand`, charted);
  const mail = await page.evaluate(() => loadLib('emailjs').then(() => typeof window.emailjs.send, () => 'failed'));
  check(`${tag} the feedback library loads and initialises on demand`, mail === 'function', mail);
  // Nothing in the static markup is a nameless control.
  const nameless = await page.evaluate(() => {
    const bad = [];
    document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]):not([type="file"]), select, textarea').forEach((n) => {
      if (n.closest('[aria-hidden="true"]')) return;
      if (n.id === 'h-repeat-btn' || n.id === 'set-prog-btn') return; // text is filled in by JS when shown; checked below
      const text = [...n.childNodes].filter((c) => c.nodeType === 3 || (c.nodeType === 1 && !c.matches('i, svg, [aria-hidden="true"]'))).map((c) => c.textContent).join('').trim();
      const labelled = n.getAttribute('aria-label') || n.getAttribute('aria-labelledby') || n.getAttribute('title') || (n.labels && n.labels.length) || (n.closest('label')) || n.getAttribute('placeholder') || n.getAttribute('data-i18n') || n.getAttribute('data-i18n-aria');
      if (!text && !labelled) bad.push((n.id || n.className || n.tagName) + ' @ ' + (n.getAttribute('onclick') || n.getAttribute('type') || '').slice(0, 40));
    });
    return bad;
  });
  const dyn = await page.evaluate(() => { ST.history = [{ day: 'push', dayName: 'Push', date: 'Jan 1, 2026', dk: '2026-01-01', mk: '2026-01', dur: '1:00', sets: 1, exercises: [] }]; refreshHome(); return gid('h-repeat-btn').textContent.trim(); });
  check(`${tag} the repeat-workout button has text once there is a workout to repeat`, dyn.length > 0, dyn);
  check(`${tag} markup: no control without an accessible name`, nameless.length === 0, nameless);
  check(`${tag} no page errors`, errors.length === 0, errors);
  await browser.close();
}

const ENGLISH_LEFTOVERS = /Couldn’t save|Back up now|Your workouts could be deleted|rest before|reps left|Too easy|Session feel|Keep GainPath handy|Some of your saved data|Warm-up set|Almost there|Up next|Per side|Last time|No sessions logged|Sending\.\.\./;
async function langTests(engine, tag, lang) {
  const { browser, page, errors } = await boot(engine, lang);
  const seen = [];
  const grab = async (what, fn) => { const text = await page.evaluate(fn); seen.push([what, text]); return text; };
  await grab('home', () => gid('s-home').innerText);
  await grab('save alert', () => { saveFailed('data'); return gid('save-alert').innerText; });
  await grab('backup status', () => { saveOK('data'); openSettings(); openDataSettings(); return gid('bk-status').innerText + ' ' + gid('s-setdata').innerText; });
  await grab('recovery sheet', () => { LOAD_BAD.gp_bw = '{bad'; showLoadRecovery(); const t0 = gid('load-recovery').innerText; delete LOAD_BAD.gp_bw; hideLoadRecovery(); return t0; });
  await grab('install banner', () => { window.isIOS = () => true; window.isStandalone = () => false; window.iosWarnDue = () => true; ss('home'); renderHomeBanners(); return gid('prt-h').innerText; });
  await grab('backup nudge', () => { window.isIOS = () => false; window.isStandalone = () => true; window.checkBackupNudge = () => true; window.sessionsSinceBackup = () => 4; renderHomeBanners(); return gid('prt-h').innerText; });
  await grab('rest screen', () => {
    CFG.startingWeights = 'manual'; ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now(); ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: true }, { w: 60, r: 8, t: 'x', done: false }], sugDone: true }, { ex: { name: 'Barbell row', mg: 'back', baseW: 20, equip: 'barbell' }, sets: [{ w: 40, r: 8, t: 'x', done: false }], sugDone: true }];
    renderEx(); startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null); return gid('s-rest').innerText;
  });
  await grab('rest screen (last set)', () => { startRest(ST.sd[0].ex, 1, ST.sd[0].sets[1], ST.sd[0].sets[1], null); return gid('s-rest').innerText; });
  await grab('suggestion chip', () => { ST.sd[0].sugDone = false; ST.sd[0].sets.forEach((x) => { x.done = false; }); ST.history = []; ST.sd[0].ex.plannedW = undefined; renderEx(); return gid('ex-area').innerText; });
  await grab('summary', () => { ST.sd[0].sets[0].done = true; ST.pendingRec = buildRec(); submitFeel('good'); return gid('s-sum').innerText; });
  await grab('calendar', () => { bnav('cal'); return gid('h-cal').innerText; });
  for (const [what, text] of seen) {
    const raw = text.match(/\b[a-z]+_[a-z0-9_]+\b/g), eng = text.match(ENGLISH_LEFTOVERS);
    check(`${tag} ${lang}: ${what} has no raw keys or English leftovers`, !raw && !eng, { raw, eng, text: text.slice(0, 160) });
  }
  const dates = await page.evaluate(() => ({ shown: fmtDk('2026-10-16'), week: weekdayNames(), rec: (() => { ST.t0 = Date.now(); ST.day = 'push'; ST.sd = []; const r = buildRec(); return { date: r.date, dk: r.dk, mk: r.mk }; })() }));
  const want = lang === 'ja' ? /2026年10月16日/ : /2026년 10월 16일/;
  check(`${tag} ${lang}: display dates follow the language`, want.test(dates.shown) && dates.week.length === 7 && !/^Mo$/.test(dates.week[0]), dates);
  check(`${tag} ${lang}: stored dates keep their English form`, /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(dates.rec.date) && /^\d{4}-\d{2}-\d{2}$/.test(dates.rec.dk) && /^\d{4}-\d{2}$/.test(dates.rec.mk), dates.rec);
  check(`${tag} ${lang}: no page errors`, errors.length === 0, errors);
  await browser.close();
}

async function gameTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en');
  const setupRest = () => page.evaluate(() => {
    CFG.startingWeights = 'manual'; CFG.prefRest = 90;
    ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now();
    ST.sd = [
      { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: true }, { w: 60, r: 8, t: 'x', done: false }], sugDone: true },
      { ex: { name: 'Barbell row', mg: 'back', baseW: 20, equip: 'barbell' }, sets: [{ w: 40, r: 8, t: 'x', done: false }], sugDone: true }
    ];
    renderEx();
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
  });

  // Corrupt ps_game opens a new game with no alert and no #save-alert
  await page.evaluate(() => { localStorage.setItem('ps_game', '{not-json'); PS.loaded = false; });
  await setupRest();
  const corruptOk = await page.evaluate(() => {
    psEnsureLoaded();
    const sa = gid('save-alert');
    return !!PS.g && PS.g.rows === 0 && (!sa || sa.style.display === 'none') && Object.keys(LOAD_BAD).length === 0;
  });
  check(`${tag} Plate Stack: corrupt ps_game falls back silently without #save-alert`, corruptOk);

  // Play button present, >=44px, normal rest screen otherwise unchanged
  const normal = await page.evaluate(() => {
    const b = gid('ps-play-btn');
    const r = b.getBoundingClientRect();
    return { present: !!b, w: Math.round(r.width), h: Math.round(r.height), playing: gid('s-rest').classList.contains('playing'), tipVisible: getComputedStyle(gid('r-fb')).display !== 'none' };
  });
  check(`${tag} Plate Stack: Play button >=44px and normal rest screen unchanged`, normal.present && normal.w >= 44 && normal.h >= 44 && !normal.playing && normal.tipVisible, normal);

  // Open panel, check control sizes >=48, header & Close buttons >=44, and names in en/ja/ko
  for (const lang of ['en', 'ja', 'ko']) {
    await page.evaluate((l) => { CFG.lang = l; applyLang(); psOpen(); }, lang);
    const info = await page.evaluate(() => {
      const ids = ['ps-btn-left', 'ps-btn-turn', 'ps-btn-right', 'ps-btn-drop'];
      const ctls = ids.map((id) => {
        const el = gid(id), r = el.getBoundingClientRect();
        return { id, w: Math.round(r.width), h: Math.round(r.height), name: (el.getAttribute('aria-label') || '').trim() };
      });
      const hdrBtns = Array.from(document.querySelectorAll('#ps-hdr button')).map((el) => {
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      });
      const playName = (gid('ps-play-btn').innerText || '').trim();
      const closeName = (gid('ps-close-btn').getAttribute('aria-label') || '').trim();
      return { ctls, hdrBtns, playName, closeName };
    });
    check(`${tag} Plate Stack (${lang}): controls >=48x48 and header buttons >=44x44 with names`, info.ctls.every((c) => c.w >= 48 && c.h >= 48 && c.name.length > 0) && info.hdrBtns.every((b) => b.w >= 44 && b.h >= 44) && info.playName.length > 0 && info.closeName.length > 0, info);
  }

  // Fits without vertical scroll and nothing under tab bar at 360x640, 375x667, 390x844
  await page.evaluate(() => { CFG.lang = 'en'; applyLang(); });
  for (const [w, h] of [[360, 640], [375, 667], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(() => { psResize(); psDraw(); });
    const fit = await page.evaluate(() => {
      const navTop = gid('bnav').getBoundingClientRect().top;
      const ctlBot = gid('ps-controls').getBoundingClientRect().bottom;
      return { scrollH: document.documentElement.scrollHeight, winH: window.innerHeight, ctlBot: Math.round(ctlBot), navTop: Math.round(navTop) };
    });
    check(`${tag} Plate Stack: fits at ${w}x${h} without scroll or overlap`, fit.scrollH <= fit.winH + 1 && fit.ctlBot <= fit.navTop + 1, fit);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // Keyboard starts from ready without moving, then moves/turns
  await page.evaluate(() => { psOpen(); });
  const kb = await page.evaluate(() => {
    const mode0 = PS.mode, x0 = PS.g.x;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const mode1 = PS.mode, x1 = PS.g.x;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const x2 = PS.g.x;
    return { mode0, x0, mode1, x1, x2 };
  });
  check(`${tag} Plate Stack: keyboard starts from ready without acting, then moves`, kb.mode0 === 'ready' && kb.mode1 === 'running' && kb.x1 === kb.x0 && kb.x2 === kb.x0 - 1, kb);

  // Get-ready freeze at <=3s and +15s returns to ready
  const gr = await page.evaluate(() => {
    ST.restEnd = Date.now() + 2000; ST.rs = 2; updT();
    const m1 = PS.mode;
    adj(15);
    const m2 = PS.mode;
    return { m1, m2 };
  });
  check(`${tag} Plate Stack: freezes in getready at 3s and +15s returns to ready`, gr.m1 === 'getready' && gr.m2 === 'ready', gr);

  // Auto-open on next rest keeps board; reload restores panel and board
  const boardBefore = await page.evaluate(() => psPack(PS.g).b);
  await page.evaluate(() => { psWriteSave(); saveInProgress(); });
  await page.reload();
  await page.waitForSelector('#s-rest.active');
  const afterReload = await page.evaluate(() => ({ open: psIsOpen(), b: psPack(PS.g).b }));
  check(`${tag} Plate Stack: reload mid-rest restores panel and board`, afterReload.open && afterReload.b === boardBefore, afterReload);

  // Close stops auto-open
  await page.evaluate(() => { psClose(); });
  const autoOff = await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    return psIsOpen();
  });
  check(`${tag} Plate Stack: close turns auto-open off`, !autoOff);

  // startDay turns auto off and keeps board
  await page.evaluate(() => {
    psOpen();
    psWriteSave();
    startDay('push', ST.sd.map((x) => x.ex));
  });
  const afterStart = await page.evaluate(() => ({ auto: PS.auto, b: psPack(PS.g).b }));
  check(`${tag} Plate Stack: startDay turns auto off and keeps board`, !afterStart.auto && afterStart.b === boardBefore, afterStart);

  // Rating first: do not open over unanswered #r-feel; open after restRate()
  const ratingFirst = await page.evaluate(() => {
    PS.auto = true; ST.exi = 0; delete ST.sd[0].exFeel; delete ST.sd[0].asked; ST.sd[0].sets.forEach((x) => { x.done = true; });
    startRest(ST.sd[0].ex, 1, ST.sd[0].sets[1], null, null);
    const blockedOpen = psIsOpen(), btnDisabled = gid('ps-play-btn').disabled;
    restRate('good');
    const afterRateOpen = psIsOpen();
    ST.sd[0].sets.forEach((x, k) => { x.done = k === 0; }); delete ST.sd[0].asked; delete ST.sd[0].exFeel; // the tests below start from open sets
    return { blockedOpen, btnDisabled, afterRateOpen };
  });
  check(`${tag} Plate Stack: waits for unanswered last-set rating before auto-opening`, !ratingFirst.blockedOpen && ratingFirst.btnDisabled && ratingFirst.afterRateOpen, ratingFirst);

  // Superset return goes to the right exercise
  const ssRet = await page.evaluate(() => {
    PS.auto = true;
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], 1);
    skip();
    const exi = ST.exi;
    psRemoveShield();
    return exi;
  });
  check(`${tag} Plate Stack: superset return goes to the right exercise`, ssRet === 1, ssRet);

  // Hidden page freezes without advancing board
  const hid = await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
    const y0 = PS.g.y;
    psFreezeOnHide();
    return { mode: PS.mode, timerNull: PS.timer === null, ySame: PS.g.y === y0 };
  });
  check(`${tag} Plate Stack: hidden page freezes without advancing board`, hid.mode === 'ready' && hid.timerNull && hid.ySame, hid);

  await setupRest(); // a fresh workout: the startDay() check above replaced it
  // Accidental tap shield (a): cross the real switch, poll active screen, click exact centers of new screen buttons while shield is up, wait 800ms for self-removal, then click Log for real
  await page.evaluate(() => {
    ST.exi = 0;
    ST.sd[0].sets[1].done = false;
    ST.sd[0].exFeel = undefined;
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen();
    ST.restEnd = Date.now() + 400;
    window.__sw = 0;
    const iv = setInterval(() => { if (!gid('s-rest').classList.contains('active')) { window.__sw = Date.now(); clearInterval(iv); } }, 5);
  });
  const targets = await page.evaluate(() => ['ps-btn-left', 'ps-btn-turn', 'ps-btn-right', 'ps-btn-drop', 'ps-canvas'].map((id) => {
    const r = gid(id).getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
  }));
  let switchedAt = 0, ti = 0;
  const startTap = Date.now();
  while (Date.now() - startTap < 5000) {
    const since = await page.evaluate(() => (window.__sw ? Date.now() - window.__sw : -1)); // the shield lasts 700 ms: stop well inside it
    if (since >= 0 && !switchedAt) switchedAt = Date.now();
    if (since >= 500) break;
    if (switchedAt) {
      const btnPoints = await page.evaluate(() => {
        const pts = [];
        document.querySelectorAll('.screen.active .log, .screen.active .feel-btn, .screen.active #wo-next-btn').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) pts.push([Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]);
        });
        return pts;
      });
      for (const [bx, by] of btnPoints) await page.mouse.click(bx, by);
    } else {
      const [x, y] = targets[ti++ % targets.length];
      await page.mouse.click(x, y);
    }
    await page.waitForTimeout(40);
  }
  const tapAfterEnd = await page.evaluate(() => ({ switched: document.querySelector('.screen.active')?.id === 's-wo', set1Done: ST.sd[0].sets[1].done, exFeel: ST.sd[0].exFeel, exi: ST.exi }));
  check(`${tag} Plate Stack: accidental taps at rest end do not log or switch`, tapAfterEnd.switched && !tapAfterEnd.set1Done && tapAfterEnd.exFeel === undefined && tapAfterEnd.exi === 0, tapAfterEnd);

  // Do not call psRemoveShield() before proving it removed itself
  await page.waitForTimeout(800);
  const shieldGone = await page.evaluate(() => !PS.shieldOn);
  check(`${tag} Plate Stack: shield removes itself automatically`, shieldGone);
  await page.locator('#s-wo .log').nth(1).click();
  const logWorked = await page.evaluate(() => ST.sd[0].sets[1].done);
  check(`${tag} Plate Stack: normal click on Log works after shield clears`, logWorked);

  // (b) Touch/pointer version: pointerdown before switch, pointerup after switch -> no click, gestures still work in next rest
  await page.evaluate(() => {
    ST.exi = 0; ST.sd[0].sets[1].done = false;
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
  });
  const touchRes = await page.evaluate(() => {
    const cv = gid('ps-canvas'), btn = gid('ps-btn-left');
    cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, clientX: 50, clientY: 50, bubbles: true }));
    btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, clientX: 20, clientY: 20, bubbles: true }));
    endRest();
    const shieldUp = PS.shieldOn;
    const ptrCleared = PS.ptrId === null;
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, clientX: 50, clientY: 50, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, clientX: 20, clientY: 20, bubbles: true }));
    const notLogged = !ST.sd[0].sets[1].done;
    psRemoveShield();
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
    PS.g.cur = 0; PS.g.rot = 0; PS.g.x = 2; PS.g.y = 4;
    cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 21, clientX: 60, clientY: 60, bubbles: true }));
    cv.dispatchEvent(new PointerEvent('pointerup', { pointerId: 21, clientX: 60, clientY: 60, bubbles: true }));
    return { shieldUp, ptrCleared, notLogged, turned: PS.g.rot === 1 };
  });
  check(`${tag} Plate Stack: pointer across switch swallows click and keeps next-rest gestures working`, touchRes.shieldUp && touchRes.ptrCleared && touchRes.notLogged && touchRes.turned, touchRes);

  // Accidental tap shield: Skip pressed with mouse while open
  await page.evaluate(() => {
    ST.exi = 0; ST.sd[0].sets[1].done = false;
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen();
  });
  const skipBox = await page.locator('#ps-hdr .bp').boundingBox();
  await page.mouse.click(skipBox.x + skipBox.width / 2, skipBox.y + skipBox.height / 2);
  const shieldOnSkip = await page.evaluate(() => PS.shieldOn);
  check(`${tag} Plate Stack: shield activates when Skip is pressed while game open`, shieldOnSkip);
  await page.evaluate(() => { psRemoveShield(); });

  // No shield when game was NOT open
  const noShield = await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psClose();
    skip();
    return PS.shieldOn;
  });
  check(`${tag} Plate Stack: no shield when game was not open`, !noShield);

  // (c) Last set: rate first, let game open, then end rest -> shield activates and advances
  const lastSetRated = await page.evaluate(() => {
    ST.exi = 0; ST.restRated = false; ST.sd[0].exFeel = undefined; ST.sd[0].sets.forEach((x) => { x.done = true; });
    PS.auto = true;
    startRest(ST.sd[0].ex, 1, ST.sd[0].sets[1], null, null);
    const blockedBefore = psIsOpen();
    restRate('good');
    const openedAfterRate = psIsOpen();
    endRest();
    const shieldOn = PS.shieldOn;
    const screen = document.querySelector('.screen.active').id;
    psRemoveShield();
    return { blockedBefore, openedAfterRate, shieldOn, screen };
  });
  check(`${tag} Plate Stack: last set rated first opens game then raises shield on rest end`, !lastSetRated.blockedBefore && lastSetRated.openedAfterRate && lastSetRated.shieldOn && lastSetRated.screen === 's-wo', lastSetRated);

  // (c) Last set never rated -> game not open, no shield, askExFeel appears as before
  const lastSetUnrated = await page.evaluate(() => {
    ST.exi = 0; ST.restRated = false; ST.sd[0].exFeel = undefined; delete ST.sd[0].asked; ST.sd[0].sets.forEach((x) => { x.done = true; });
    PS.auto = true;
    startRest(ST.sd[0].ex, 1, ST.sd[0].sets[1], null, null);
    const opened = psIsOpen();
    endRest();
    const out = { opened, shieldOn: PS.shieldOn, screen: document.querySelector('.screen.active').id };
    ST.sd[0].sets.forEach((x, k) => { x.done = k === 0; }); delete ST.sd[0].asked; // open sets again for the tests below
    return out;
  });
  check(`${tag} Plate Stack: unrated last set keeps game closed with no shield and shows askExFeel`, !lastSetUnrated.opened && !lastSetUnrated.shieldOn && lastSetUnrated.screen === 's-exfeel', lastSetUnrated);

  // (e) getContext returning null during startRest still saves gp_wip and runs timer
  const nullCtxRes = await page.evaluate(() => {
    const origCtx = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = () => null;
    try {
      PS.auto = true;
      localStorage.removeItem('gp_wip');
      startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
      const wipSaved = !!localStorage.getItem('gp_wip');
      const timerRunning = !!ST.rt;
      const open = psIsOpen();
      const alertHidden = !gid('save-alert') || gid('save-alert').style.display !== 'flex';
      return { wipSaved, timerRunning, open, alertHidden };
    } finally {
      HTMLCanvasElement.prototype.getContext = origCtx;
    }
  });
  check(`${tag} Plate Stack: null canvas context closes panel silently without breaking save or timer`, nullCtxRes.wipSaved && nullCtxRes.timerRunning && !nullCtxRes.open && nullCtxRes.alertHidden, nullCtxRes);

  // (e) Quota failure on gp_wip with ps_game present removes ps_game and succeeds on retry
  const quotaRes = await page.evaluate(() => {
    PS.loaded = true; PS.disposed = false;
    localStorage.setItem('ps_game', JSON.stringify({ v: 1 }));
    const origSet = Storage.prototype.setItem;
    let thrownOnce = false;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'gp_wip' && !thrownOnce) { thrownOnce = true; throw new DOMException('Quota exceeded', 'QuotaExceededError'); }
      return origSet.call(this, k, v);
    };
    try {
      saveInProgress();
      return {
        wipSaved: !!localStorage.getItem('gp_wip'),
        psRemoved: localStorage.getItem('ps_game') === null,
        disposed: PS.disposed,
        alertHidden: !gid('save-alert') || gid('save-alert').style.display !== 'flex'
      };
    } finally {
      Storage.prototype.setItem = origSet;
      PS.disposed = false;
    }
  });
  check(`${tag} Plate Stack: quota failure on gp_wip removes ps_game and retries once`, quotaRes.wipSaved && quotaRes.psRemoved && quotaRes.disposed && quotaRes.alertHidden, quotaRes);

  // (e) Space on Skip rest skips instead of dropping
  await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
  });
  await page.locator('#ps-hdr .bp').focus();
  await page.keyboard.press(' ');
  const spaceSkip = await page.evaluate(() => {
    const scr = document.querySelector('.screen.active')?.id;
    psRemoveShield();
    return scr;
  });
  check(`${tag} Plate Stack: Space on Skip rest skips rest`, spaceSkip === 's-wo', spaceSkip);

  // (e) Tab away freezes & saves falling piece position; tab back reopens same board in ready state
  const navRes = await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
    PS.g.x = 1; PS.g.y = 5;
    bnav('cal');
    const afterLeave = { open: psIsOpen(), mode: PS.mode, savedY: JSON.parse(localStorage.getItem('ps_game') || '{}').g?.y };
    bnav('wk');
    const afterReturn = { open: psIsOpen(), mode: PS.mode, x: PS.g.x, y: PS.g.y };
    return { afterLeave, afterReturn };
  });
  check(`${tag} Plate Stack: tab away freezes and saves falling piece, tab back reopens ready`, !navRes.afterLeave.open && navRes.afterLeave.mode === 'ready' && navRes.afterLeave.savedY === 5 && navRes.afterReturn.open && navRes.afterReturn.mode === 'ready' && navRes.afterReturn.x === 1 && navRes.afterReturn.y === 5, navRes);

  // (e) Overnight in memory gives an empty board
  const overnightRes = await page.evaluate(() => {
    PS.g.board[15][0] = 2; PS.g.rows = 4;
    PS.dk = '2026-12-27'; PS.lastTs = Date.UTC(2026, 11, 27, 20, 0, 0);
    psCheckDay(Date.UTC(2026, 11, 28, 8, 0, 0), '2026-12-28');
    return { rows: PS.g.rows, cell: PS.g.board[15][0], best: PS.best };
  });
  check(`${tag} Plate Stack: overnight in memory resets to empty board`, overnightRes.rows === 0 && overnightRes.cell === 0 && overnightRes.best === 0, overnightRes);

  // VoiceOver canvas aria-label updates on action
  const voRes = await page.evaluate(() => {
    startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
    psOpen(); psStartFromReady();
    PS.g.cur = 0; PS.g.rot = 0; PS.g.x = 2; PS.g.y = 4;
    psDoMove(1);
    const l1 = gid('ps-canvas').getAttribute('aria-label') || '';
    psDoTurn();
    const l2 = gid('ps-canvas').getAttribute('aria-label') || '';
    return { l1, l2 };
  });
  check(`${tag} Plate Stack: canvas aria-label updates on move and turn`, voRes.l1.length > 0 && voRes.l2.length > 0 && voRes.l1 !== voRes.l2, voRes);

  // Stale tab disables game saves
  const staleRes = await page.evaluate(() => {
    PS.disposed = false;
    showStale();
    const disposed = PS.disposed;
    modalClose('stale-tab', true);
    const el = gid('stale-tab'); if (el) el.style.display = 'none';
    PS.disposed = false;
    return disposed;
  });
  check(`${tag} Plate Stack: stale tab stops game saves`, staleRes);

  check(`${tag} Plate Stack: no page errors`, errors.length === 0, errors);
  await browser.close();
}

async function iosComplianceTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 390, height: 844 });
  const crawlScreens = [
    ['home', "ss('home')"],
    ['settings', "openSettings()"],
    ['privacy', "openSettings();openPrivacySettings()"],
    ['about', "openSettings();ss('setabout')"],
    ['licences', "openSettings();ss('setlicences')"],
    ['feedback', "openSettings();ss('feedback')"],
    ['workout', "CFG.startingWeights='manual';startDay('push',[{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell'}]);renderEx();ss('wo')"],
    ['rest', "startRest(ST.sd[0].ex,0,ST.sd[0].sets[0],ST.sd[0].sets[1],null)"],
    ['howto', "showExInstructions('Barbell bench press')"]
  ];

  // Touch targets (>=44x44) and contrast (>=4.5:1 normal, >=3:1 large/bold) across screens
  for (const [name, code] of crawlScreens) {
    await page.evaluate(code);
    await page.waitForTimeout(200);
    const audit = await page.evaluate(() => {
      const parseRGB = (c) => {
        const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c || '');
        if (!m) return null;
        return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
      };
      const lum = ({ r, g, b }) => {
        const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      };
      const contrast = (c1, c2) => {
        const l1 = lum(c1), l2 = lum(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const bgOf = (el) => {
        let cur = el;
        while (cur) {
          const bg = parseRGB(getComputedStyle(cur).backgroundColor);
          if (bg && bg.a > 0.5) return bg;
          cur = cur.parentElement;
        }
        return { r: 12, g: 21, b: 18, a: 1 };
      };
      const smallTargets = [];
      document.querySelectorAll('button, [role="button"], select, input[type="button"], input[type="submit"]').forEach((el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || el.disabled) return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const isToggle = el.classList.contains('toggle');
        const hitH = isToggle ? r.height + 18 : r.height;
        if (r.width < 43.5 || hitH < 43.5) {
          smallTargets.push([el.id || el.className || el.tagName, Math.round(r.width), Math.round(hitH)]);
        }
      });
      const lowContrast = [];
      document.querySelectorAll('h1,h2,h3,button,label,p,div,span').forEach((el) => {
        if (!el.childNodes.length) return;
        const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
        if (!hasText) return;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.5) return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const fg = parseRGB(cs.color), bg = bgOf(el);
        if (!fg || !bg) return;
        const fs = parseFloat(cs.fontSize) || 14;
        const bold = parseInt(cs.fontWeight, 10) >= 700;
        const min = (fs >= 24 || (bold && fs >= 18.66)) ? 3.0 : 4.5;
        const cr = contrast(fg, bg);
        if (cr < min) lowContrast.push([el.textContent.trim().slice(0, 24), +cr.toFixed(2), min]);
      });
      return { smallTargets: smallTargets.slice(0, 12), lowContrast: lowContrast.slice(0, 12) };
    });
    check(`${tag} 44pt targets (${name})`, audit.smallTargets.length === 0, audit.smallTargets);
    check(`${tag} contrast (${name})`, audit.lowContrast.length === 0, audit.lowContrast);
  }

  // 200% text scale reflow (no sideways scroll) on Home, Workout, Rest, How to do it, Settings
  await page.evaluate(() => {
    document.documentElement.classList.add('gp-large-text', 'gp-xl-text');
    document.documentElement.style.webkitTextSizeAdjust = '200%';
  });
  for (const [name, code] of [
    ['home', "closeExInfo();ss('home')"],
    ['workout', "ss('wo')"],
    ['rest', "startRest(ST.sd[0].ex,0,ST.sd[0].sets[0],ST.sd[0].sets[1],null)"],
    ['howto', "showExInstructions('Barbell bench press')"],
    ['settings', "closeExInfo();openSettings()"]
  ]) {
    await page.evaluate(code);
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(`${tag} 200% text scale no sideways scroll (${name})`, !overflow);
  }

  // Simulated safe areas via --sat / --sab
  const insets = await page.evaluate(() => {
    document.documentElement.style.setProperty('--sat', '47px');
    document.documentElement.style.setProperty('--sab', '34px');
    ss('home');
    const appPadTop = parseFloat(getComputedStyle(document.querySelector('.app')).paddingTop) || 0;
    const navPadBot = parseFloat(getComputedStyle(gid('bnav')).paddingBottom) || 0;
    return { appPadTop, navPadBot };
  });
  check(`${tag} safe area insets respected (--sat/--sab)`, insets.appPadTop >= 60 && insets.navPadBot >= 34, insets);
  check(`${tag} iOS compliance crawl: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// A screen may only scroll when its content does not fit above the tab bar, and
// its last element must be reachable clear of the bar. GAP is the breathing room
// kept between the two.
async function noScrollTests(engine, tag) {
  const GAP = 6;
  const wk = (n) => `CFG.startingWeights='manual';ST.day='push';ST.exi=0;ST.t0=Date.now();ST.sd=[{ex:{name:'Barbell bench press',mg:'chest',baseW:20,equip:'barbell',webp:true},sets:Array.from({length:${n}},()=>({w:60,r:8,t:'x',done:false})),sugDone:true}];renderEx();`;
  const rest = wk(3) + "ST.sd[0].sets[0].done=true;startRest(ST.sd[0].ex,0,ST.sd[0].sets[0],ST.sd[0].sets[1],null);";
  const tab = (x) => `ss('home');stab('${x}')`;
  const states = [
    ['home', tab('wk')], ['days', tab('cal') + ";calSeg('cal')"], ['days by exercise', tab('cal') + ";calSeg('ex')"], ['climb', tab('ch')], ['climb balance', tab('ch') + ";chSeg('balance')"], ['climb body', tab('ch') + ";chSeg('body')"], ['prs', tab('pr') + ";prSeg('rec')"], ['prs badges', tab('pr') + ";prSeg('bdg')"],
    ...['settings', 'setprofile', 'setprefs', 'setequip', 'setmachines', 'setrestplan', 'setwatch', 'setabout', 'setprivacy', 'setnotify', 'feedback', 'customex'].map((x) => [x, `ss('${x}')`]),
    ['reports & backup', 'openDataSettings()'], ['tutorial', 'showTutorial(true)'],
    ['day edit', "openDayEdit('push')"], ['swap', "openDayEdit('push');openSwap(0)"], ['program', "renderProgramBuilder();ss('prog')"], ['session', 'openSession(0)'],
    ['workout 2 sets', wk(2) + "ss('wo')"], ['workout 5 sets', wk(5) + "ss('wo')"],
    ['rest', rest], ['rest playing', rest + 'psOpen();psResize();psDraw()'], ['after rest', 'psClose()'],
    ['exercise rating', "gid('ef-name').textContent='Barbell bench press';gid('ef-sets').textContent='60kg x 8';ss('exfeel')"], ['feel', "ss('feel')"], ['summary', "ss('sum')"],
    ...[1, 2, 3].map((n) => [`onboarding ${n}`, `document.querySelectorAll('#s-ob .ob-step,#ob-1,#ob-2,#ob-3').forEach(e=>e.classList.remove('active'));gid('ob-${n}').classList.add('active');ss('ob')`]),
  ];
  const seed = `(()=>{const d=new Date();ST.history=[21,14,9,7,2,0].map((back,i)=>{const x=new Date(d);x.setDate(x.getDate()-back);return{cid:1000+i,dk:dkey(x),mk:mkey(x),date:x.toLocaleDateString('en-US'),day:'push',dayName:'Push',dur:'45:00',sets:3,feel:'good',exercises:[{name:'Barbell bench press',sets:[1,2,3].map(()=>({w:60+i,r:8,t:'x',done:true}))}]};});recomputePRs();recomputeBadges();refreshHome();})()`;
  const one = async (w, h, sat, sab, { lang = 'en', large = false, history = true } = {}) => {
    const { browser, page, errors } = await boot(engine, lang, { width: w, height: h });
    const where = `${w}x${h}${lang === 'en' ? '' : ' ' + lang}${large ? ' large text' : ''}${history ? '' : ' no history'}`;
    await page.evaluate(([a, b, big]) => {
      const st = document.documentElement.style; st.setProperty('--sat', a + 'px'); st.setProperty('--sab', b + 'px');
      localStorage.setItem('gp_ios_warn_dismissed', new Date().toISOString());
      if (big) { document.documentElement.style.webkitTextSizeAdjust = '150%'; document.documentElement.classList.add('gp-large-text'); }
    }, [sat, sab, large]);
    if (history) await page.evaluate(seed);
    const bad = [], covered = [], failed = [];
    for (const [name, code] of states) {
      try { await page.evaluate((c) => { new Function(c)(); }, code); } catch (e) { failed.push(name + ': ' + String(e).split('\n')[0]); continue; }
      await page.waitForTimeout(220);
      const m = await page.evaluate(() => {
        const solid = (e, c) => ['IMG', 'INPUT', 'CANVAS', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(e.tagName) || (!e.children.length && e.textContent.trim()) || (c.backgroundColor !== 'rgba(0, 0, 0, 0)') || parseFloat(c.borderBottomWidth) > 0;
        const bottom = () => {
          let b = 0;
          document.querySelectorAll('.screen.active *').forEach((e) => {
            const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.ps-sr')) return;
            const c = getComputedStyle(e); if (c.position !== 'fixed' && solid(e, c)) b = Math.max(b, r.bottom);
          }); return b;
        };
        window.scrollTo(0, 0);
        const nav = gid('bnav'), hasNav = getComputedStyle(nav).display !== 'none';
        const limit = hasNav ? nav.getBoundingClientRect().top : innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) - 14;
        const over = document.documentElement.scrollHeight - innerHeight, spare = Math.round(limit - bottom());
        window.scrollTo(0, 1e6); const endSpare = Math.round(limit - bottom()); window.scrollTo(0, 0);
        return { over, spare, endSpare };
      });
      if (m.over > 1 && m.spare >= GAP) bad.push({ name, ...m });
      if (m.endSpare < 0) covered.push({ name, ...m });
    }
    check(`${tag} no needless scrolling at ${where}`, bad.length === 0, bad);
    check(`${tag} nothing left under the tab bar at ${where}`, covered.length === 0, covered);
    check(`${tag} every screen opened at ${where}`, failed.length === 0 && errors.length === 0, { failed, errors });
    if (w === 390 && lang === 'en' && !large) {
      await page.evaluate(tab('cal'));
      const over = await page.evaluate(() => { ST.histAll = false; return document.documentElement.scrollHeight - innerHeight; });
      if (!history) check(`${tag} the empty Days tab fits 390x844 without scrolling`, over <= 1, over);
    }
    await browser.close();
  };
  // Two browsers at a time keeps this short without filling the memory.
  await Promise.all([one(375, 667, 20, 0), one(390, 844, 47, 34)]);
  await Promise.all([one(430, 932, 59, 34), one(390, 844, 47, 34, { history: false })]);
  await Promise.all([one(390, 844, 47, 34, { lang: 'ja' }), one(390, 844, 47, 34, { large: true })]);
  // The tab bar grows with the text, so its reserve must too: also in the rest game on a short screen.
  const { browser, page } = await boot(engine, 'en', { width: 667, height: 375 });
  // Desktop engines ignore iOS text scaling, so enlarge the bar's own text instead.
  for (const pct of [100, 150, 200]) {
    await page.evaluate(([p, code]) => {
      let st = document.getElementById('t-nav'); if (!st) { st = document.createElement('style'); st.id = 't-nav'; document.head.appendChild(st); }
      st.textContent = p === 100 ? '' : `.bottom-nav .bn-item{font-size:${p / 10}px!important}.bottom-nav .bn-item i{font-size:${24 * p / 100}px!important}`;
      document.documentElement.classList.toggle('gp-large-text', p > 100);
      new Function(code)();
    }, [pct, rest + 'psOpen();psResize();psDraw()']);
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      window.scrollTo(0, 1e6);
      const out = { nav: gid('bnav').offsetHeight, spare: Math.round(gid('bnav').getBoundingClientRect().top - gid('ps-controls').getBoundingClientRect().bottom) };
      psClose(); return out;
    });
    check(`${tag} rest game controls clear the tab bar at 667x375 with ${pct}% text`, r.spare >= 0 && (pct === 100 || r.nav > 55), r);
    if (process.env.A11Y_ONLY) console.log(tag, pct, JSON.stringify(r));
  }
  await page.evaluate(() => { document.getElementById('t-nav').remove(); document.documentElement.classList.remove('gp-large-text'); });
  await page.waitForFunction(() => { ss('home'); return document.documentElement.style.getPropertyValue('--nav-h') === '50px'; });
  await page.setViewportSize({ width: 390, height: 844 });
  const bal = await page.evaluate(() => { document.documentElement.classList.remove('gp-large-text'); ss('home'); stab('ch'); chSeg('balance'); return Math.round(gid('mg-balance').getBoundingClientRect().bottom); });
  await page.setViewportSize({ width: 390, height: bal + 56 });
  const balOver = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  check(`${tag} Climb balance does not scroll when the card ends 6px above the tab bar`, balOver <= 1, { bal, balOver });
  await browser.close();
}

// In the "How to do it" sheet only the text scrolls: the demo stays in view.
async function howtoScrollTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 375, height: 667 });
  for (const [w, h, minText] of [[360, 640, 150], [375, 667, 150], [390, 844, 200], [667, 375, 60]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const view of ['demo', 'strip']) {
      await page.evaluate(() => showExInstructions('Barbell deadlift'));
      await page.waitForFunction(() => { const l = document.querySelector('#exinfo-pic .ex-loop[data-seq="n"], #exinfo-pic .ex-loop[data-seq="m"]'); return l && l.getBoundingClientRect().height > 0; }, null, { timeout: 5000 });
      if (view === 'strip') await page.click('#exinfo-pic .ex-loop-toggle');
      const r = await page.evaluate(() => {
        const sh = gid('exinfo-sheet'), box = gid('exinfo-scroll') || sh, pic = gid('exinfo-pic').querySelector('.ex-imgbox');
        const top0 = pic.getBoundingClientRect().top; sh.scrollTop = 1e6; box.scrollTop = 1e6;
        const p = pic.getBoundingClientRect(), last = gid('exinfo-list').lastElementChild.getBoundingClientRect(), b = box.getBoundingClientRect();
        return { moved: Math.round(p.top - top0), picTop: Math.round(p.top), picBottom: Math.round(p.bottom), textTop: Math.round(b.top), textH: Math.round(b.height), lastBottom: Math.round(last.bottom), winH: innerHeight };
      });
      check(`${tag} How-to ${w}x${h} (${view}): the picture stays put while the text scrolls`, r.moved === 0 && r.picTop >= 0 && r.picBottom <= r.textTop + 1 && r.lastBottom <= r.winH, r);
      check(`${tag} How-to ${w}x${h} (${view}): at least ${minText}px of text shows`, r.textH >= minText, r);
      if (view === 'strip') await page.click('#exinfo-pic .ex-loop-toggle');
      await page.evaluate(() => closeExInfo());
    }
  }
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => showExInstructions('Barbell deadlift'));
  const first = await page.evaluate(() => document.activeElement.getAttribute('data-i18n-aria'));
  check(`${tag} How-to: Close has the first focus`, first === 'aria_close_instructions', first);
  const again = await page.evaluate(() => { const b = gid('exinfo-scroll'); if (!b) return null; b.scrollTop = 1e6; closeExInfo(); showExInstructions('Barbell deadlift'); return { top: b.scrollTop, focusable: b.tabIndex === 0, name: b.getAttribute('aria-labelledby') }; });
  check(`${tag} How-to: the text starts at the top again and the keyboard can reach it`, !!again && again.top === 0 && again.focusable && again.name === 'exinfo-name', again);
  await page.evaluate(() => closeExInfo());
  const pr = await page.evaluate(() => {
    ST.history = Array.from({ length: 40 }, (_, i) => { const x = new Date(2026, 0, 1 + i); return { cid: i + 1, dk: dkey(x), mk: mkey(x), date: x.toLocaleDateString('en-US'), day: 'push', dayName: 'Push', dur: '1:00', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ w: 40 + i, r: 8, t: 'x', done: true }] }] }; });
    showPRHistory('Barbell bench press'); const b = gid('exinfo-scroll') || gid('exinfo-sheet'); b.scrollTop = 1e6;
    return { scrolled: b.scrollTop, n: gid('exinfo-list').children.length, last: Math.round(gid('exinfo-list').lastElementChild.getBoundingClientRect().bottom), winH: innerHeight };
  });
  await page.evaluate(() => closeExInfo());
  await page.route('**/images/exercises/**', (r) => r.abort());
  await page.setViewportSize({ width: 667, height: 250 });
  await page.evaluate(() => showExInstructions('Barbell sumo deadlift'));
  await page.waitForSelector('#exinfo-pic .ex-img-fallback');
  const off = await page.evaluate(() => { const b = gid('exinfo-scroll').getBoundingClientRect(); return { textH: Math.round(Math.min(b.bottom, innerHeight) - b.top) }; });
  check(`${tag} How-to: text still shows at 667x250 when the picture cannot load`, off.textH >= 40, off);
  check(`${tag} PR history still scrolls to its last line`, pr.n === 40 && pr.scrolled > 0 && pr.last <= pr.winH, pr);
  check(`${tag} How-to: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// Days and PRs segments must fit on a single screen without scrolling at target phone sizes.
async function fitTests(engine, tag) {
  const sizes = [[393, 852, 59, 34], [390, 844, 47, 34], [375, 667, 20, 0]];
  const seed = `(()=>{
    const days=['push','pull','legs','upper','lower'];
    const recs=[];
    [2,5,9,13,18,22,25,28,31].forEach((d,i)=>{
      const dk='2027-08-'+String(d).padStart(2,'0');
      const day=days[i%days.length];
      recs.push({cid:5000+i,dk,mk:'2027-08',date:new Date(2027,7,d).toLocaleDateString('en-US'),day,dayName:day,dur:'45:00',sets:3,feel:'good',exercises:[{name:'Barbell bench press',exFeel:'good',sets:[{w:60+i,r:8,t:'x',done:true},{w:60+i,r:8,t:'x',done:true}]}]});
    });
    ST.history=recs;ST.calMonth='2027-08';ST.calSel=null;ST.histAll=false;
    const prs={};
    MG_LIST.filter(mg=>mg!=='mobility').forEach(mg=>{const ex=Object.values(EX).flat().find(e=>e&&e.mg===mg);if(ex)prs[ex.name]={w:60,r:8,date:'Aug 2, 2027'};});
    prs['Custom mystery lift']={w:40,r:10,date:'Aug 5, 2027'};
    ST.prs=prs;
    recomputeBadges();
  })()`;
  const measure = async (page) => page.evaluate(() => {
    const solid = (e, c) => ['IMG', 'INPUT', 'CANVAS', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(e.tagName) || (!e.children.length && e.textContent.trim()) || (c.backgroundColor !== 'rgba(0, 0, 0, 0)') || parseFloat(c.borderBottomWidth) > 0;
    let bottom = 0;
    document.querySelectorAll('.screen.active *').forEach((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.ps-sr')) return;
      const c = getComputedStyle(e); if (c.position !== 'fixed' && solid(e, c)) bottom = Math.max(bottom, r.bottom);
    });
    window.scrollTo(0, 0);
    const nav = gid('bnav');
    const limit = nav.getBoundingClientRect().top;
    const tall = bottom > limit ? [...document.querySelectorAll('.screen.active #p-pr *,.screen.active #p-cal *')].filter((e) => e.getBoundingClientRect().height > 0 && e.children.length < 3).slice(0, 40).map((e) => `${e.id || e.className}:${Math.round(e.getBoundingClientRect().height)}`).join(' ') : '';
    return { over: Math.round(document.documentElement.scrollHeight - innerHeight), spare: Math.round(limit - bottom), bottom: Math.round(bottom), limit: Math.round(limit), tall };
  });
  for (const lang of ['en', 'ja', 'ko']) {
    for (const [w, h, sat, sab] of sizes) {
      const { browser, page, errors } = await boot(engine, lang, { width: w, height: h });
      await page.evaluate(([a, b]) => {
        const st = document.documentElement.style; st.setProperty('--sat', a + 'px'); st.setProperty('--sab', b + 'px');
        localStorage.setItem('gp_ios_warn_dismissed', new Date().toISOString());
      }, [sat, sab]);
      // The greeting depends on the hour and the name: pin the longest case, or this passes in the evening and fails by day.
      await page.clock.setFixedTime(new Date('2026-12-29T14:00:00'));
      await page.evaluate(() => { CFG.firstName = 'Maximiliana Alexandra'; });
      await page.evaluate(seed);
      const states = [
        ['Days/Calendar', "ss('home');stab('cal');ST.calSel=null;calSeg('cal')"],
        ['Days/Calendar selected', "ss('home');stab('cal');ST.calSel='2027-08-02';calSeg('cal')"],
        ['Days/By exercise', "ss('home');stab('cal');ST.histAll=false;calSeg('ex')"],
        ['PRs/Records', "ss('home');stab('pr');prSeg('rec')"],
        ...['showing_up', 'staying', 'stronger', 'work', 'ground'].map((g) => [`PRs/Badges ${g}`, `ss('home');stab('pr');ST.bdgGrp='${g}';prSeg('bdg')`]),
      ];
      const bad = [];
      for (const [name, code] of states) {
        await page.evaluate((c) => { new Function(c)(); }, code);
        await page.waitForTimeout(150);
        const m = await measure(page);
        if (m.over > 1 || m.spare < 0) bad.push({ name, ...m });
      }
      check(`${tag} fitTests ${w}x${h} ${lang}: Days and PRs fit one screen`, bad.length === 0 && errors.length === 0, { bad, errors });
      // Linux draws text slightly wider, so a badge name can wrap to three lines: the smallest phone must still fit.
      if (h === 667 && lang === 'en') {
        await page.addStyleTag({ content: '.bdg-cell .bdg-nm{letter-spacing:.42px}' });
        const wideBad = []; let lines3 = 0;
        for (const [name, code] of states.filter(([n]) => n.startsWith('PRs/Badges'))) {
          await page.evaluate((c) => { new Function(c)(); }, code);
          await page.waitForTimeout(150);
          lines3 += await page.evaluate(() => [...document.querySelectorAll('.bdg-nm')].filter((e) => e.getBoundingClientRect().height > 35).length);
          const m = await measure(page);
          if (m.over > 1 || m.spare < 0) wideBad.push({ name, ...m });
        }
        check(`${tag} fitTests ${w}x${h} ${lang}: badges fit with a three-line name`, lines3 > 0 && wideBad.length === 0, { lines3, wideBad });
      }
      await browser.close();
    }
  }
}

async function viewer3dTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 360, height: 800 });
  for (const width of [360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    const btn = await page.evaluate(() => {
      const had = !!EX_3D['flat-barbell-bench-press'];
      if (!had) EX_3D['flat-barbell-bench-press'] = ['barbell-bench-press', 3.6, [1]];
      const origSup = v3dSupported;
      v3dSupported = () => true;
      showExInstructions('Barbell bench press');
      const b = document.querySelector('#exinfo-pic .v3d-open-btn');
      const r = b ? b.getBoundingClientRect() : null;
      const out = { exists: !!b, h: r ? Math.round(r.height) : 0, w: r ? Math.round(r.width) : 0 };
      closeExInfo();
      v3dSupported = origSup;
      if (!had) delete EX_3D['flat-barbell-bench-press'];
      return out;
    });
    check(`${tag} 3D viewer: Turn and zoom button is >= 44px high at ${width}px`, btn.exists && btn.h >= 44 && btn.w <= width, btn);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const stack = await page.evaluate(() => {
    const had = !!EX_3D['flat-barbell-bench-press'];
    if (!had) EX_3D['flat-barbell-bench-press'] = ['barbell-bench-press', 3.6, [1]];
    const origSup = v3dSupported;
    v3dSupported = () => true;
    showExInstructions('Barbell bench press');
    const b = document.querySelector('#exinfo-pic .v3d-open-btn');
    if (b) { b.focus(); b.click(); }
    const open = getComputedStyle(gid('v3d-dialog')).display !== 'none';
    const exOpen = getComputedStyle(gid('exinfo-sheet')).display !== 'none';
    const exInert = gid('exinfo-sheet').hasAttribute('inert');
    closeViewer3D();
    const closed = getComputedStyle(gid('v3d-dialog')).display === 'none';
    const backOnBtn = document.activeElement === b;
    const exFreed = !gid('exinfo-sheet').hasAttribute('inert') && getComputedStyle(gid('exinfo-sheet')).display !== 'none';
    closeExInfo();
    v3dSupported = origSup;
    if (!had) delete EX_3D['flat-barbell-bench-press'];
    return { open, exOpen, exInert, closed, backOnBtn, exFreed };
  });
  check(`${tag} 3D viewer: opens and closes over #exinfo-sheet with focus return`, stack.open && stack.exOpen && stack.exInert && stack.closed && stack.backOnBtn && stack.exFreed, stack);
  check(`${tag} 3D viewer: no page errors`, errors.length === 0, errors);
  await browser.close();
}

async function f1Tests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 320, height: 568 });
  // #2: nothing overflows at 320px from exercise 2 on
  await page.evaluate(() => {
    CFG.startingWeights = 'ai';
    startDay('fullbody', ['Barbell bench press', 'Forearm plank'].map(n => ({ ...exerciseMeta(n) })));
    ST.exi = 1; ss('wo'); renderEx();
  });
  await page.waitForTimeout(150);
  const ov = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    nextRight: document.querySelector('#s-wo .wo-next')?.getBoundingClientRect().right || 0
  }));
  check(`${tag} F1 #2: workout exercise 2 fits at 320px with Next button visible`, ov.sw <= ov.iw + 1 && ov.nextRight <= ov.iw + 1, ov);

  // #1 & #32: typing reps then one click on LOG saves typed value and logs once
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => {
    startDay('fullbody', ['Barbell bench press', 'Forearm plank'].map(n => ({ ...exerciseMeta(n) })));
  });
  await page.waitForSelector('#s-wo.active');
  await page.waitForTimeout(150);
  const repInp = page.locator('#s-wo .sr .ri').first();
  await repInp.click();
  await repInp.fill('7');
  await page.locator('#s-wo .sr .log').first().click();
  await page.waitForTimeout(300);
  const logState = await page.evaluate(() => ({
    doneCount: ST.sd[0].sets.filter(s => s.done).length,
    reps: ST.sd[0].sets[0].r,
    scr: document.querySelector('.screen.active')?.id
  }));
  check(`${tag} F1 #1: single tap on LOG after typing reps saves value and logs once`, logState.doneCount === 1 && logState.reps === 7 && logState.scr === 's-rest', logState);

  // F2 #1: long press (1.2s) on LOG after typing weight saves value and logs once
  await page.evaluate(() => {
    startDay('fullbody', ['Barbell bench press', 'Forearm plank'].map(n => ({ ...exerciseMeta(n) })));
  });
  await page.waitForTimeout(150);
  const wiLong = page.locator('#s-wo .sr .wi').first();
  await wiLong.click();
  await wiLong.fill('75');
  const logBox = await page.locator('#s-wo .sr .log').first().boundingBox();
  await page.mouse.move(logBox.x + logBox.width / 2, logBox.y + logBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const longState = await page.evaluate(() => ({
    doneCount: ST.sd[0].sets.filter(s => s.done).length,
    w: ST.sd[0].sets[0].w,
    scr: document.querySelector('.screen.active')?.id
  }));
  check(`${tag} F2 #1: long press (1.2s) on LOG after typing weight logs exactly once`, longState.doneCount === 1 && longState.w === 75 && longState.scr === 's-rest', longState);

  // F2 #2: changing set 1 weight then tapping into reps keeps other unlogged rows in sync with Log
  await page.evaluate(() => {
    startDay('fullbody', ['Barbell bench press', 'Forearm plank'].map(n => ({ ...exerciseMeta(n) })));
    ST.sd[0].sets.forEach(s => { s.t = 'x'; s.w = 60; s.done = false; });
    renderEx();
  });
  await page.waitForTimeout(100);
  const w0 = page.locator('#s-wo .sr .wi').nth(0);
  const r0 = page.locator('#s-wo .sr .ri').nth(0);
  await w0.click();
  await w0.fill('72.5');
  await r0.click();
  await page.waitForTimeout(150);
  const syncedWhileFocused = await page.evaluate(() => ({
    activeIsInput: document.activeElement?.tagName === 'INPUT',
    shown: Array.from(document.querySelectorAll('#s-wo .sr .wi')).map(el => el.value),
    model: ST.sd[0].sets.map(s => String(s.w))
  }));
  check(`${tag} F2 #2: other unlogged rows show propagated weight while reps has focus`, syncedWhileFocused.activeIsInput && syncedWhileFocused.shown.every(v => v === '72.5') && syncedWhileFocused.model.every(v => v === '72.5'), syncedWhileFocused);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(150);
  await page.locator('#s-wo .sr .log').nth(0).click();
  await page.waitForTimeout(150);
  const savedAfterBlur = await page.evaluate(() => ({ w: ST.sd[0].sets[0].w, done: ST.sd[0].sets[0].done }));
  check(`${tag} F2 #2: Log saves the same weight shown after blur`, savedAfterBlur.done === true && savedAfterBlur.w === 72.5, savedAfterBlur);

  // F2 #3: refused weight restores displayed input value immediately and Log saves previous value
  const refusedState = await page.evaluate(() => {
    const origAlert = window.alert; let msg = '';
    window.alert = m => { msg = String(m); };
    try {
      CFG.unit = 'kg';
      startDay('fullbody', ['Barbell bench press'].map(n => ({ ...exerciseMeta(n) })));
      ST.sd[0].sets.forEach(s => { s.w = 60; s.done = false; });
      renderEx();
      const wi = document.querySelector('#s-wo .sr .wi');
      wi.value = '1500';
      wi.onchange({ target: wi });
      const shown = wi.value;
      const model = ST.sd[0].sets[0].w;
      return { msg, shown, model };
    } finally {
      window.alert = origAlert;
    }
  });
  check(`${tag} F2 #3: refused weight warns and immediately restores previous shown value`, refusedState.msg.includes('1000kg') && refusedState.shown === '60' && refusedState.model === 60, refusedState);

  // #34: ss() scrolls to top on screen change (rest -> wo) and keeps scroll on same screen
  const scrTest = await page.evaluate(() => {
    ss('dayedit'); window.scrollTo(0, 999);
    ss('wo'); const afterWo = window.scrollY;
    window.scrollTo(0, 50); const beforeSame = window.scrollY;
    ss('wo'); const afterSame = window.scrollY;
    ss('rest'); const afterRest = window.scrollY;
    return { afterWo, beforeSame, afterSame, afterRest };
  });
  check(`${tag} F1 #34: ss() scrolls to top on change and keeps scroll on re-render`, scrTest.afterWo === 0 && scrTest.afterRest === 0 && scrTest.afterSame === scrTest.beforeSame, scrTest);

  // #36: rating label colours have >= 4.5:1 contrast on --bg, --bg2 and --tint-green-1
  const contrast = await page.evaluate(() => {
    const lum = (hex) => {
      const m = hex.replace('#', '').match(/.{2}/g).map(x => parseInt(x, 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
      return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    };
    const cr = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
    const bgs = ['#141F1A', '#18251F', '#1D3326'];
    const bad = [];
    for (const o of FEEL_OPTS) {
      for (const bg of bgs) {
        const r = cr(o.color, bg);
        if (r < 4.5) bad.push({ k: o.k, color: o.color, bg, ratio: +r.toFixed(2) });
      }
    }
    return bad;
  });
  check(`${tag} F1 #36: all rating label colours meet 4.5:1 contrast`, contrast.length === 0, contrast);

  // #24: Korean sets word-break: keep-all
  const koWB = await page.evaluate(() => { document.documentElement.lang = 'ko'; const wb = getComputedStyle(document.body).wordBreak; document.documentElement.lang = 'en'; return wb; });
  check(`${tag} F1 #24: Korean body uses word-break: keep-all`, koWB === 'keep-all', koWB);

  check(`${tag} F1: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// Choice 5: browser and Android Back button (web only, real page.goBack()).
async function backButtonTests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 390, height: 844 });
  const activeId = () => page.evaluate(() => document.querySelector('.screen.active')?.id || '');
  const armGesture = async () => { await page.mouse.click(5, 5); await page.waitForTimeout(30); };

  // 1. Sheet closes on Back; non-dismissible recovery sheet stays
  await armGesture();
  await page.click('#s-home button[onclick="openSettings()"]');
  await page.waitForSelector('#s-settings.active');
  await page.click('#s-settings button[onclick="ss(\'setprofile\')"]');
  await page.waitForSelector('#s-setprofile.active');
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: Settings subpage -> Settings`, (await activeId()) === 's-settings', await activeId());
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: Settings -> Home`, (await activeId()) === 's-home', await activeId());

  // 2. Tabs: Days -> Train
  await page.click('#bn-cal');
  await page.waitForTimeout(50);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: another tab -> Train`, await page.evaluate(() => gid('p-wk').style.display !== 'none' && gid('s-home').classList.contains('active')));

  // 3. Feedback -> Settings -> Home
  await page.click('#s-home button[onclick="openSettings()"]');
  await page.waitForSelector('#s-settings.active');
  await page.click('#s-settings button[onclick="ss(\'feedback\')"]');
  await page.waitForSelector('#s-feedback.active');
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: feedback -> Settings`, (await activeId()) === 's-settings', await activeId());
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: Settings -> Home (no hash added)`, (await activeId()) === 's-home' && !page.url().includes('#'), page.url());

  // 4. Day editor -> Swap -> Custom ex -> Back x3
  await page.click('#h-start-btn');
  await page.waitForSelector('#s-dayedit.active');
  await page.click('#s-dayedit button[onclick="openAddEx()"]');
  await page.waitForSelector('#s-swap.active');
  await page.click('#sw-parts button[onclick="openCustomEx()"]');
  await page.waitForSelector('#s-customex.active');
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: custom exercise -> swap`, (await activeId()) === 's-swap', await activeId());
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: swap -> day editor`, (await activeId()) === 's-dayedit', await activeId());
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: day editor -> Home`, (await activeId()) === 's-home', await activeId());

  // 5. Workout / Rest / Rating -> Home with workout & logged sets & running rest unchanged
  await page.evaluate(() => {
    CFG.startingWeights = 'manual';
    startDay('push', [{ name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }]);
    ST.sd[0].sets[0].done = true;
    renderEx(); ss('wo');
  });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  const afterWoBack = await page.evaluate(() => ({ scr: document.querySelector('.screen.active')?.id, day: ST.day, logged: ST.sd[0].sets[0].done }));
  check(`${tag} Back: workout -> Home keeping workout and logged sets`, afterWoBack.scr === 's-home' && afterWoBack.day === 'push' && afterWoBack.logged === true, afterWoBack);

  await page.evaluate(() => { startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1] || null, null); });
  const restEndBefore = await page.evaluate(() => ST.restEnd);
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  const afterRestBack = await page.evaluate(() => ({ scr: document.querySelector('.screen.active')?.id, day: ST.day, restEnd: ST.restEnd }));
  check(`${tag} Back: rest -> Home keeping running rest unchanged`, afterRestBack.scr === 's-home' && afterRestBack.day === 'push' && afterRestBack.restEnd === restEndBefore && afterRestBack.restEnd > 0, afterRestBack);

  // Plate calculator -> Workout -> Home
  await page.evaluate(() => { openPlateCalc(0); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: plate calculator -> workout`, (await activeId()) === 's-wo', await activeId());

  // Rating screen -> Home with workout still running
  await page.evaluate(() => { askExFeel(0); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  const afterFeelBack = await page.evaluate(() => ({ scr: document.querySelector('.screen.active')?.id, day: ST.day }));
  check(`${tag} Back: rating screen -> Home keeping workout running`, afterFeelBack.scr === 's-home' && afterFeelBack.day === 'push', afterFeelBack);

  // Non-dismissible recovery sheet stays open on Back
  await page.evaluate(() => { LOAD_BAD.gp_bw = '{bad'; showLoadRecovery(); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  const lrStill = await page.evaluate(() => getComputedStyle(gid('load-recovery')).display !== 'none');
  await page.evaluate(() => { delete LOAD_BAD.gp_bw; hideLoadRecovery(); });
  check(`${tag} Back: non-dismissible recovery sheet stays open`, lrStill);

  // Sheet closes through its close function
  await page.evaluate(() => { showWhatsNew(); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: dismissible sheet closes on Back`, await page.evaluate(() => getComputedStyle(gid('whatsnew-sheet')).display === 'none'));

  // Session editor, program builder, tutorial, summary
  await page.evaluate(() => {
    ST.day = null; clearInProgress();
    ST.history = [{ cid: 1, day: 'push', dayName: 'Push day', dk: '2026-10-01', mk: '2026-10', date: 'Oct 1, 2026', dur: '10:00', sets: 1, feel: 'good', exercises: [{ name: 'Barbell bench press', sets: [{ w: 60, r: 8, t: 'x', done: true }] }] }];
    openSession(0);
  });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: session editor -> Home`, (await activeId()) === 's-home', await activeId());

  await page.evaluate(() => { openProgramBuilder(); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: program builder -> Home`, (await activeId()) === 's-home', await activeId());

  await page.evaluate(() => { showTutorial(false); TUT.step = 2; renderTutStep(); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: tutorial step 2 -> step 1`, await page.evaluate(() => (document.querySelector('.screen.active')?.id === 's-tutorial') && TUT.step === 1));

  await page.evaluate(() => { ss('sum'); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: summary -> Home`, (await activeId()) === 's-home', await activeId());

  // Onboarding step 2 -> step 1
  await page.evaluate(() => { CFG.setup = false; OB.step = 2; document.querySelectorAll('#s-ob .ob-step').forEach(e => e.classList.remove('active')); gid('ob-2').classList.add('active'); ss('ob'); });
  await page.waitForTimeout(30);
  await page.goBack();
  await page.waitForTimeout(80);
  check(`${tag} Back: onboarding step 2 -> step 1`, await page.evaluate(() => (document.querySelector('.screen.active')?.id === 's-ob') && OB.step === 1));

  // On Home/Train with nothing open, Back leaves the page
  const b2 = await engine.launch();
  const ctx2 = await b2.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const p2 = await ctx2.newPage();
  const prevUrl = 'data:text/html,<p>prev</p>';
  await p2.goto(prevUrl);
  await p2.goto(`http://localhost:${PORT}/index.html`);
  await p2.evaluate((c) => { localStorage.setItem('gp_cfg', JSON.stringify(c)); localStorage.setItem('gp_a2hs_dismissed', 'true'); localStorage.setItem('gp_last_export', new Date().toISOString()); }, CFG0);
  await p2.reload();
  await p2.waitForSelector('#s-home.active');
  await p2.click('#s-home button[onclick="openSettings()"]');
  await p2.waitForSelector('#s-settings.active');
  await p2.goBack();
  await p2.waitForSelector('#s-home.active');
  await p2.goBack();
  await p2.waitForTimeout(150);
  check(`${tag} Back: leaves from Home/Train with nothing open`, p2.url() === prevUrl, p2.url());
  await b2.close();

  // Back guard: Settings -> Profile -> Back -> Back leaves Home in ONE press
  const b3 = await engine.launch();
  const ctx3 = await b3.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const p3 = await ctx3.newPage();
  const prev3 = 'data:text/html,<p>prev3</p>';
  await p3.goto(prev3);
  await p3.goto(`http://localhost:${PORT}/index.html`);
  await p3.evaluate((c) => { localStorage.setItem('gp_cfg', JSON.stringify(c)); localStorage.setItem('gp_a2hs_dismissed', 'true'); localStorage.setItem('gp_last_export', new Date().toISOString()); }, CFG0);
  await p3.reload();
  await p3.waitForSelector('#s-home.active');
  await p3.click('#s-home button[onclick="openSettings()"]');
  await p3.waitForSelector('#s-settings.active');
  await p3.click('#s-settings button[onclick*="setprofile"]');
  await p3.waitForSelector('#s-setprofile.active');
  await p3.goBack();
  await p3.waitForSelector('#s-settings.active');
  await p3.goBack();
  await p3.waitForSelector('#s-home.active');
  await p3.goBack();
  await p3.waitForTimeout(150);
  check(`${tag} Back: Settings -> Profile -> Back -> Back leaves Home in one press`, p3.url() === prev3, p3.url());
  await b3.close();

  // Home Continue workout + resume exact suspended screen + preserve input + replace guard
  {
    const res = await page.evaluate(() => {
      CFG.setup = true;
      startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
      gid('mw-inp').value = '35';
      ST.woScreen = 'mw';
      ss('home');
      const btnText = gid('h-start-btn').textContent.trim();
      let replaced = false;
      openDayEdit('pull');
      const sheetOpen = gid('replacewo-sheet').style.display === 'block';
      const namedDay = gid('replacewo-body').textContent.includes(getDayName('push'));
      closeReplaceWorkoutSheet();
      const stillPush = ST.day === 'push';
      startSuggested();
      const resumedMW = gid('s-mw').classList.contains('active') && gid('mw-inp').value === '35';
      ST.mwQueue = []; ST.mwCurrent = null;
      return { btnText, want: t('continue_workout'), sheetOpen, namedDay, stillPush, resumedMW, replaced };
    });
    check(`${tag} Resume: Home shows Continue workout when running`, res.btnText === res.want, res);
    check(`${tag} Resume: Day card opens replace confirmation naming running day`, res.sheetOpen && res.namedDay && res.stillPush, res);
    check(`${tag} Resume: Continue workout returns to suspended mw screen with typed input`, res.resumedMW, res);
  }

  check(`${tag} Back: no page errors`, errors.length === 0, errors);
  await browser.close();
}

async function g2Tests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 320, height: 568 });
  // B1: sticky Start workout bar in day editor
  const b1 = await page.evaluate(() => {
    openDayEdit('push');
    const bar = document.querySelector('#s-dayedit .de-commit-bar');
    return { pos: bar ? getComputedStyle(bar).position : '', hasBg: bar ? getComputedStyle(bar).backgroundColor !== 'rgba(0, 0, 0, 0)' : false };
  });
  check(`${tag} G2 B1: day editor commit button sits in a sticky solid bar`, b1.pos === 'sticky' && b1.hasBg, b1);

  // B6: day editor trash undo restores exercise with plan and links
  const b6 = await page.evaluate(() => {
    openDayEdit('push');
    ST.editList[0] = { ...ST.editList[0], linkNext: true };
    const orig = ST.editList.map((e) => e.name);
    deleteExFromEdit(0);
    const afterDel = ST.editList.length;
    const undoShown = gid('de-undo').style.display !== 'none';
    undoDeleteExFromEdit();
    return { same: JSON.stringify(ST.editList.map((e) => e.name)) === JSON.stringify(orig), linked: !!ST.editList[0].linkNext, afterDel, undoShown, origLen: orig.length };
  });
  check(`${tag} G2 B6: deleting in day editor shows Undo and restores position and link`, b6.undoShown && b6.afterDel === b6.origLen - 1 && b6.same && b6.linked, b6);

  // B7: profile height/body fat bounds
  const b7 = await page.evaluate(() => {
    openSettings(); ss('setprofile');
    CFG.ht = 175; CFG.bf = 18;
    gid('set-ht').value = '50'; gid('set-bf').value = '95';
    collectSettingsFields();
    return { ht: CFG.ht, bf: CFG.bf, htErr: gid('set-ht-err').textContent.length > 0, bfErr: gid('set-bf-err').textContent.length > 0 };
  });
  check(`${tag} G2 B7: out-of-range height/body fat show messages and keep old values`, b7.ht === 175 && b7.bf === 18 && b7.htErr && b7.bfErr, b7);

  // B5: history edit discard confirmation only when dirty
  const b5 = await page.evaluate(() => {
    ST.history = [{ day: 'push', dayName: 'Push day', date: '2026-07-01', dk: '2026-07-01', mk: '2026-07', dur: '30m', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ w: 60, r: 8, t: 'x', done: true }] }] }];
    openSession(0);
    closeSession();
    const cleanClosed = gid('discardse-sheet').style.display === 'none' && gid('s-home').classList.contains('active');
    openSession(0);
    ST.editSessionData.note = 'changed';
    closeSession();
    const dirtyOpened = gid('discardse-sheet').style.display === 'block';
    doDiscardSession();
    return { cleanClosed, dirtyOpened };
  });
  check(`${tag} G2 B5: history edit asks only when unsaved changes exist`, b5.cleanClosed && b5.dirtyOpened, b5);

  // B8: "..." button stays inside its row/card at 320px
  const b8 = await page.evaluate(() => {
    startDay('push'); ss('wo');
    ST.sd[ST.exi].sets.forEach((s) => { s.w = 100; s.r = 10; });
    renderEx();
    const row = document.querySelector('#ex-area .sr');
    const more = row && row.querySelector('.sst.more');
    const rr = row.getBoundingClientRect(), mr = more.getBoundingClientRect();
    return { inside: mr.right <= rr.right + 1 };
  });
  check(`${tag} G2 B8: "..." button stays inside set row at 320px`, b8.inside, b8);

  // B9: "Suggested" pill and "bodyweight" tag take text width, not 100%
  const b9 = await page.evaluate(() => {
    ss('home');
    const pill = document.querySelector('#dbtn-list .bdg');
    const pw = pill ? pill.getBoundingClientRect().width : 999;
    return { inline: pill ? getComputedStyle(pill).display === 'inline-block' : false, pw };
  });
  check(`${tag} G2 B9: Suggested pill is inline-block and sized to its text`, b9.inline && b9.pw < 200, b9);

  // B16: PR history hides group sheet and returns on close
  const b16 = await page.evaluate(() => {
    ST.prs['Barbell bench press'] = { w: 100, r: 5, date: 'Jan 1, 2026' };
    showPRGroup('chest');
    showPRHistory('Barbell bench press');
    const oneVisible = getComputedStyle(gid('prgrp-sheet')).display === 'none' && getComputedStyle(gid('exinfo-sheet')).display !== 'none';
    closeExInfoSheet();
    const returned = getComputedStyle(gid('prgrp-sheet')).display !== 'none' && getComputedStyle(gid('exinfo-sheet')).display === 'none';
    closePRGroup();
    return { oneVisible, returned };
  });
  check(`${tag} G2 B16: PR history shows one sheet at a time and returns to group`, b16.oneVisible && b16.returned, b16);

  // B18: background wave tile meets seamlessly at x=0 and x=220
  const b18 = await page.evaluate(() => {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--topo-bg');
    return { seamless: /M0 \d+ Q55 \d+ 110 \d+ T220 \d+/.test(bg) };
  });
  check(`${tag} G2 B18: background wave SVG tile uses symmetric seamless curves`, b18.seamless, b18);

  // B12: 200% text / 160px width keeps primary buttons inside screen
  await page.setViewportSize({ width: 160, height: 568 });
  const b12 = await page.evaluate(() => {
    document.documentElement.classList.add('gp-large-text');
    startDay('push'); ss('wo'); renderEx();
    const sr = document.querySelector('#ex-area .sr');
    const ok = sr ? sr.getBoundingClientRect().right <= window.innerWidth + 1 : false;
    document.documentElement.classList.remove('gp-large-text');
    return { ok, rw: sr ? Math.round(sr.getBoundingClientRect().right) : 0, vw: window.innerWidth };
  });
  check(`${tag} G2 B12: 160px large-text set row stays within viewport`, b12.ok, b12);

  // B2 + A: skip rating when nothing logged or for mobility
  const b2a = await page.evaluate(() => {
    ST.sd = [
      { ex: { name: 'Seated hip switches', mg: 'mobility', note: 'bodyweight', noPR: true }, sets: [{ w: 0, r: 10, t: 'x', done: true }] },
      { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20 }, sets: [{ w: 60, r: 8, t: 'x', done: false }] }
    ];
    ST.day = 'push'; ST.exi = 0;
    const mobPending = pendingRatings(0).length;
    askExFeel();
    const mobSkipped = ST.exi === 1 && !gid('s-exfeel').classList.contains('active');
    return { mobPending, mobSkipped };
  });
  check(`${tag} G2 A/B2: mobility skips reps-left rating`, b2a.mobPending === 0 && b2a.mobSkipped, b2a);

  // H1-7: no row control ends up behind the sticky Start bar when reached by keyboard, nor the last one at the end
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => {
    clearInterval(ST.rt); ST.day = null; ST.sd = []; ST.restEnd = null; ST.restInfo = null;
    openDayEdit('push');
    ST.editList = Array.from({ length: 12 }, (_, i) => ({ name: 'Barbell bench press', mg: 'chest', baseW: 40 + i }));
    renderDayEdit(); window.scrollTo(0, 0);
    document.querySelector('#de-list button').focus();
  });
  const h17 = { open: await page.evaluate(() => gid('s-dayedit').classList.contains('active')), seen: 0, hidden: [] };
  for (let k = 0; k < 60; k++) {
    const m = await page.evaluate(() => {
      const el = document.activeElement, bar = document.querySelector('.de-commit-bar').getBoundingClientRect();
      if (!el || !el.closest('#de-list')) return null;
      const r = el.getBoundingClientRect(); return { bottom: Math.round(r.bottom), bar: Math.round(bar.top) };
    });
    if (!m) break;
    h17.seen++; if (m.bottom > m.bar + 1) h17.hidden.push(m);
    await page.evaluate(() => { const l = [...document.querySelectorAll('#de-list button')].filter((x) => x.getClientRects().length && !x.disabled), n = l[l.indexOf(document.activeElement) + 1]; if (n) n.focus(); else document.activeElement.blur(); });
  }
  h17.end = await page.evaluate(() => { window.scrollTo(0, 1e6); const l = [...document.querySelectorAll('#s-dayedit>div:not(.de-commit-bar) button')].filter((x) => x.getClientRects().length).pop(); return Math.round(document.querySelector('.de-commit-bar').getBoundingClientRect().top - l.getBoundingClientRect().bottom); });
  await page.evaluate(() => closeDayEdit());
  check(`${tag} H1-7: no row hides behind the Start bar by keyboard or at the end`, h17.open && h17.seen >= 24 && h17.hidden.length === 0 && h17.end >= 0, h17);

  // H1-8: record history restores PR group scroll position and finds card via data-ex
  await page.setViewportSize({ width: 390, height: 844 });
  const h18 = await page.evaluate(() => {
    const names = Array.from({ length: 20 }, (_, i) => 'Lift ' + i);
    names.forEach((n, i) => {
      EXPOOL[n] = { name: n, mg: 'chest', baseW: 20, custom: true };
      ST.prs[n] = { w: 60 + i, r: 5, date: 'Dec 1, 2026' };
    });
    showPRGroup('chest');
    const sc = gid('prgrp-scroll');
    sc.scrollTop = 240;
    const beforeScroll = sc.scrollTop;
    const target = names[15];
    const hasDataEx = !!document.querySelector(`#prgrp-list [data-ex="${target}"]`);
    showPRHistory(target);
    closeExInfoSheet();
    const afterScroll = gid('prgrp-scroll').scrollTop;
    const focused = document.activeElement?.getAttribute('data-ex') === target;
    closePRGroup();
    names.forEach(n => { delete EXPOOL[n]; delete ST.prs[n]; });
    return { hasDataEx, beforeScroll, afterScroll, focused };
  });
  check(`${tag} H1-8: PR history return restores group scroll and focuses card by data-ex`, h18.hasDataEx && h18.beforeScroll > 0 && Math.abs(h18.afterScroll - h18.beforeScroll) <= 2 && h18.focused, h18);

  check(`${tag} G2: no page errors`, errors.length === 0, errors);
  await browser.close();
}

const only = process.env.A11Y_ONLY, onlyEngine = process.env.A11Y_ENGINE;
async function d1Tests(engine, tag) {
  for (const lang of ['en', 'ja', 'ko']) {
    const { browser, page, errors } = await boot(engine, lang, { width: 320, height: 640 });
    // A1: day editor title is a native button with aria-expanded and >=44px height; Move up/down work with focus & polite announcement
    const a1 = await page.evaluate(() => {
      openDayEdit('push');
      const btn0 = gid('de-title-0');
      const isBtn = !!btn0 && btn0.tagName === 'BUTTON';
      const h = btn0 ? Math.round(btn0.getBoundingClientRect().height) : 0;
      const ariaBefore = btn0 ? btn0.getAttribute('aria-expanded') : null;
      btn0.click();
      const btn0After = gid('de-title-0');
      const ariaAfter = btn0After ? btn0After.getAttribute('aria-expanded') : null;
      const firstName = ST.editList[0].name;
      const upDis = !!document.querySelector('#de-list .de-mv-up')?.disabled;
      const dn = document.querySelector('#de-list .de-mv-dn');
      dn.click();
      const movedDown = ST.editList[1].name === firstName;
      const focusedRow1 = !!(document.activeElement && document.activeElement.closest('.de-row-wrap') === gid('de-list').children[1]);
      const liveText = (gid('de-live')?.textContent || '').trim();
      const movedUp = (document.querySelector('#de-list .de-mv-up').click(), ST.editList[0].name === firstName);
      closeDayEdit();
      return { isBtn, h, ariaBefore, ariaAfter, upDis, movedDown, focusedRow1, liveText, movedUp };
    });
    check(`${tag} D1 A1 (${lang}): day editor title button, move up/down, focus & live announce`, a1.isBtn && a1.h >= 44 && a1.ariaBefore === 'false' && a1.ariaAfter === 'true' && a1.upDis && a1.movedDown && a1.focusedRow1 && a1.liveText.length > 0 && a1.movedUp, a1);

    // A2: Climb strength & body summary and Show data sheet
    const a2 = await page.evaluate(() => {
      const ago = (n) => dkey(new Date(Date.now() - n * 864e5));
      ST.history = [
        { cid: 1, day: 'push', dayName: 'Push', dk: ago(14), mk: ago(14).slice(0, 7), date: ago(14), dur: '30m', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 60, r: 8 }] }] },
        { cid: 2, day: 'push', dayName: 'Push', dk: ago(7), mk: ago(7).slice(0, 7), date: ago(7), dur: '30m', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 65, r: 8 }] }] },
      ];
      ST.bw = [{ dk: ago(14), date: ago(14), w: 75 }, { dk: ago(7), date: ago(7), w: 74.5 }];
      stab('ch'); chSeg('strength');
      const sSum = (gid('ch-summary')?.textContent || '').trim();
      const sBtnH = Math.round(gid('ch-data-btn').getBoundingClientRect().height);
      openChartData('strength');
      const sRows = document.querySelectorAll('#chdata-body tr').length;
      const hasTh = document.querySelectorAll('#chdata-sheet thead th[scope="col"]').length === 2;
      const readable = getComputedStyle(document.querySelector('#chdata-body td')).color === getComputedStyle(gid('chdata-title')).color; // was black on dark
      closeChartData();
      chSeg('body');
      const bSum = (gid('bw-summary')?.textContent || '').trim();
      const bBtnH = Math.round(gid('bw-data-btn').getBoundingClientRect().height);
      openChartData('body');
      const bRows = document.querySelectorAll('#chdata-body tr').length;
      closeChartData();
      return { sSum, sBtnH, sRows, hasTh, readable, bSum, bBtnH, bRows };
    });
    check(`${tag} D1 A2 (${lang}): Climb charts expose summary line and Show data table sheet`, a2.sSum.length > 0 && a2.sBtnH >= 44 && a2.sRows === 2 && a2.hasTh && a2.readable && a2.bSum.length > 0 && a2.bBtnH >= 44 && a2.bRows === 2, a2);

    // A3: weight & reps hit boxes at 320/360/375/390 and no overflow at 320
    const a3 = {};
    for (const w of [320, 360, 375, 390]) {
      await page.setViewportSize({ width: w, height: 640 });
      a3[w] = await page.evaluate(() => {
        CFG.startingWeights = 'manual'; ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now();
        ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: false }], sugDone: true }];
        ss('wo'); renderEx();
        const wi = document.querySelector('#ex-area .sr .wi'), ri = document.querySelector('#ex-area .sr .ri'), rx = document.querySelector('#ex-area .sr .sr-x');
        const wr = wi.getBoundingClientRect(), rr = ri.getBoundingClientRect();
        if (rx) rx.click();
        return { ww: Math.round(wr.width), wh: Math.round(wr.height), rw: Math.round(rr.width), rh: Math.round(rr.height), oneLine: new Set([...document.querySelectorAll('#ex-area .sr > *')].filter((x) => x.getClientRects().length).map((x) => { const q = x.getBoundingClientRect(); return Math.round((q.top + q.bottom) / 20); })).size === 1, overflow: document.documentElement.scrollWidth - innerWidth };
      });
    }
    check(`${tag} D1 A3 (${lang}): weight/reps >=44px tall, >=40px wide at 360+, no overflow at 320`, a3[320].overflow <= 0 && a3[320].oneLine && [360, 375, 390].every((w) => a3[w].wh >= 44 && a3[w].rh >= 44 && a3[w].ww >= 40 && a3[w].rw >= 40 && a3[w].overflow <= 0), a3);

    // A4: radiogroup states and My gym aria-pressed
    const a4 = await page.evaluate(() => {
      openSettings();
      const langChecked = [...document.querySelectorAll('#s-settings [role="radio"][aria-checked="true"]')].length === 1;
      ss('setprefs');
      const prefGroups = [...document.querySelectorAll('#s-setprefs [role="radiogroup"]')].every((g) => g.querySelectorAll('[role="radio"][aria-checked="true"]').length === 1);
      ss('setequip');
      const plateChips = [...document.querySelectorAll('#set-plate-inv .chip-tog')];
      const chipsPressed = plateChips.length > 0 && plateChips.every((c) => c.hasAttribute('aria-pressed'));
      openDataSettings();
      const bkChecked = document.querySelectorAll('#s-setdata [role="radio"][aria-checked="true"]').length === 1;
      ss('feedback');
      setFBType('Bug report');
      const fbChecked = gid('fb-bug').getAttribute('aria-checked') === 'true' && gid('fb-feat').getAttribute('aria-checked') === 'false';
      return { langChecked, prefGroups, chipsPressed, bkChecked, fbChecked };
    });
    check(`${tag} D1 A4 (${lang}): radio groups and My gym chips expose selected state`, a4.langChecked && a4.prefGroups && a4.chipsPressed && a4.bkChecked && a4.fbChecked, a4);

    // A5: calendar distinct marks, multi-session mark, accessible day name with workout names & count
    const a5 = await page.evaluate(() => {
      const mk = '2026-10';
      ST.history = [
        { cid: 1, day: 'push', dayName: getDayName('push'), dk: '2026-10-02', mk, date: 'Oct 2, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 2, day: 'pull', dayName: getDayName('pull'), dk: '2026-10-04', mk, date: 'Oct 4, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 3, day: 'legs', dayName: getDayName('legs'), dk: '2026-10-06', mk, date: 'Oct 6, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 4, day: 'upper', dayName: getDayName('upper'), dk: '2026-10-08', mk, date: 'Oct 8, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 5, day: 'lower', dayName: getDayName('lower'), dk: '2026-10-10', mk, date: 'Oct 10, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 6, day: 'push', dayName: getDayName('push'), dk: '2026-10-12', mk, date: 'Oct 12, 2026', dur: '30m', sets: 1, exercises: [] },
        { cid: 7, day: 'pull', dayName: getDayName('pull'), dk: '2026-10-12', mk, date: 'Oct 12, 2026', dur: '30m', sets: 1, exercises: [] },
      ];
      ST.calMonth = mk; ST.calSel = null;
      ss('home'); stab('cal'); renderCal();
      const legMarks = [...document.querySelectorAll('#h-cal .cal-leg .cal-dot')].map((el) => el.textContent.trim());
      const distinct = new Set(legMarks).size === legMarks.length && legMarks.every((m) => m.length > 0);
      const cellMarks = [...document.querySelectorAll('#h-cal button.cal-on .cal-mark')].length === 6;
      const multiBtn = document.querySelector('#h-cal button.cal-on[onclick*="2026-10-12"]');
      const multiAria = multiBtn ? multiBtn.getAttribute('aria-label') || '' : '';
      const hasNamesAndCount = multiAria.includes('2') && multiAria.includes(getDayName('push')) && multiAria.includes(getDayName('pull'));
      return { legMarks, distinct, cellMarks, multiAria, hasNamesAndCount };
    });
    check(`${tag} D1 A5 (${lang}): calendar marks are distinct and day names include workouts & count`, a5.distinct && a5.cellMarks && a5.hasNamesAndCount, a5);

    // B2: backup reminder stacks at <=375px with 44px buttons
    await page.setViewportSize({ width: 375, height: 667 });
    const b2 = await page.evaluate(() => {
      window.isIOS = () => false; window.isStandalone = () => true;
      window.checkBackupNudge = () => true; window.sessionsSinceBackup = () => 3;
      ss('home'); stab('wk'); renderHomeBanners();
      const msg = document.querySelector('#prt-h .prt-msg'), acts = document.querySelector('#prt-h .prt-acts');
      const btns = [...document.querySelectorAll('#prt-h .prt-acts button')];
      return {
        stacked: !!(msg && acts && msg.getBoundingClientRect().bottom <= acts.getBoundingClientRect().top + 1),
        btns44: btns.length === 2 && btns.every((b) => Math.round(b.getBoundingClientRect().height) >= 44),
        shortText: !/back up now\?/i.test(msg?.textContent || ''),
      };
    });
    check(`${tag} D1 B2 (${lang}): backup reminder stacks with 44px buttons at 375px`, b2.stacked && b2.btns44 && b2.shortText, b2);

    // B5: sheet downward drag closes after >=64px and ignores scrolled content / 3D viewer
    const b5 = await page.evaluate(() => {
      showWhatsNew();
      const sh = gid('whatsnew-sheet'), hd = sh.querySelector('[data-sheet-head]');
      hd.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 130, bubbles: true }));
      const moved = sh.style.transform === 'translateY(30px)';
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: 100, clientY: 130, bubbles: true }));
      hd.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 220, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
      const stayedOpen = getComputedStyle(sh).display !== 'none'; // after a 30 px twitch and an interrupted 120 px drag
      hd.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 180, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: 100, clientY: 180, bubbles: true }));
      const closed = getComputedStyle(sh).display === 'none';
      return { moved, stayedOpen, closed };
    });
    check(`${tag} D1 B5 (${lang}): sheet header drag follows finger, cancels early, closes at >=64px`, b5.moved && b5.stayedOpen && b5.closed, b5);

    check(`${tag} D1 (${lang}): no page errors`, errors.length === 0, errors);
    await browser.close();
  }
}
async function d2Tests(engine, tag) {
  const { browser, page, errors } = await boot(engine, 'en', { width: 320, height: 640 });
  // 1. Move up / Move down preserves superset membership, plans, focus via data- attr, and works mid-workout keeping logged sets
  const m1 = await page.evaluate(() => {
    const a = { name: 'Barbell bench press', mg: 'chest', baseW: 20, linkNext: true, plannedW: 80 };
    const b = { name: 'Barbell bent over row', mg: 'back', baseW: 20, linkNext: false, plannedW: 60 };
    const c = { name: 'Barbell squat', mg: 'quads', baseW: 20, linkNext: false, plannedW: 100 };
    openDayEdit('push');
    ST.editList = [a, b, c]; DE_EXPANDED = 0; DE_UNDO = { idx: 0, ex: a }; renderDayEdit();
    document.querySelector('[data-de-row="0"] [data-mv="dn"]').click();
    const afterIn = ST.editList.map((e) => [e.name, !!e.linkNext, e.plannedW]);
    const focusIn = !!(document.activeElement && document.activeElement.matches('[data-de-row="1"] [data-mv="dn"]'));
    const undoCleared = DE_UNDO === null;
    document.querySelector('[data-de-row="1"] [data-mv="dn"]').click();
    const afterEdge = ST.editList.map((e) => [e.name, !!e.linkNext, e.plannedW]);
    const focusEdge = !!(document.activeElement && document.activeElement.matches('[data-de-row="2"] [data-mv="up"]'));
    closeDayEdit();
    // Mid-workout move keeping logged sets
    ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now();
    ST.sd = [
      { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, linkNext: true }, sets: [{ w: 80, r: 8, t: 'x', done: false }] },
      { ex: { name: 'Barbell bent over row', mg: 'back', baseW: 20, linkNext: false }, sets: [{ w: 60, r: 8, t: 'x', done: true }] },
      { ex: { name: 'Barbell squat', mg: 'quads', baseW: 20, linkNext: false }, sets: [{ w: 100, r: 5, t: 'x', done: false }] },
    ];
    openMidWorkoutEdit();
    document.querySelector('[data-de-row="1"] [data-mv="dn"]').click();
    const midOrder = ST.editList.map((e) => [e.name, !!e.linkNext]);
    commitDayEdit();
    const rowItem = ST.sd.find((it) => it.ex.name === 'Barbell bent over row');
    const keptLogged = !!(rowItem && rowItem.sets.some((s) => s.done && s.w === 60 && s.r === 8));
    ST.day = null; ST.sd = []; clearInProgress();
    return { afterIn, focusIn, undoCleared, afterEdge, focusEdge, midOrder, keptLogged };
  });
  check(`${tag} D2 #1: move up/down preserves supersets, plans, focus and mid-workout logged sets`,
    m1.afterIn[0][0] === 'Barbell bent over row' && m1.afterIn[0][1] === true && m1.afterIn[1][0] === 'Barbell bench press' && m1.afterIn[1][1] === false && m1.afterIn[1][2] === 80 &&
    m1.focusIn && m1.undoCleared &&
    m1.afterEdge[0][0] === 'Barbell squat' && m1.afterEdge[0][1] === false && m1.afterEdge[1][1] === true && m1.afterEdge[2][1] === false &&
    m1.focusEdge && m1.midOrder[0][0] === 'Barbell squat' && m1.midOrder[1][1] === true && m1.keptLogged, m1);

  // 2. Sheet swipe: single pointer id, pointercancel, lostpointercapture, close cleanup, inner scroller check
  const m2 = await page.evaluate(() => {
    const rows = Array.from({ length: 40 }, (_, i) => ['Day ' + i, i + ' kg']);
    CH_DATA.strength = { title: 'Vol', col: 'Volume', rows };
    openChartData('strength');
    const sh = gid('chdata-sheet'), hd = sh.querySelector('[data-sheet-head]'), sc = gid('chdata-scroll');
    // Ignore second pointer
    hd.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 100, clientY: 130, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, clientX: 100, clientY: 220, bubbles: true }));
    const ignoredMove = sh.style.transform === 'translateY(30px)';
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, clientX: 100, clientY: 220, bubbles: true }));
    const ignoredUp = getComputedStyle(sh).display !== 'none';
    document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
    const afterCancel = getComputedStyle(sh).display !== 'none' && !sh._gpDragCleanup;
    // lostpointercapture ends and resets
    hd.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, clientX: 100, clientY: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: 100, clientY: 180, bubbles: true }));
    sh.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 3, bubbles: true }));
    const afterLost = getComputedStyle(sh).display !== 'none' && !sh._gpDragCleanup;
    // Closing another way cleans up
    hd.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, clientX: 100, clientY: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, clientX: 100, clientY: 150, bubbles: true }));
    closeChartData();
    const afterClose = !sh._gpDragCleanup && sh.style.transform === '';
    // Scrolled content scroller blocks drag on header
    openChartData('strength');
    sc.scrollTop = 100;
    hd.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, clientX: 100, clientY: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 5, clientX: 100, clientY: 200, bubbles: true }));
    const blockedByScroll = sh.style.transform === '' && !sh._gpDragCleanup;
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 5, clientX: 100, clientY: 200, bubbles: true }));
    closeChartData();
    return { ignoredMove, ignoredUp, afterCancel, afterLost, afterClose, blockedByScroll };
  });
  check(`${tag} D2 #2: sheet swipe tracks one pointer, handles cancel/lostcapture/close and scrolled content`,
    m2.ignoredMove && m2.ignoredUp && m2.afterCancel && m2.afterLost && m2.afterClose && m2.blockedByScroll, m2);

  // 3. Radio groups: Home on selected does nothing, same freq keeps manual split, rebuilt radio keeps focus
  const m3 = await page.evaluate(() => {
    CFG.setup = false; OB.step = 3; OB.exp = 'intermediate'; OB.freq = 2; OB.split = 'ppl';
    document.querySelectorAll('#s-ob .ob-step').forEach((e) => e.classList.remove('active'));
    gid('ob-3').classList.add('active'); ss('ob');
    setFreq(2);
    const keptAfterSet = OB.split === 'ppl';
    const f2 = gid('freq-2'); f2.focus();
    f2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    const keptAfterHome = OB.split === 'ppl';
    const curSplit = document.querySelector('#split-opts [role="radio"][aria-checked="true"]');
    curSplit.focus();
    curSplit.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const ae = document.activeElement;
    const focusKept = !!(ae && ae.closest('#split-opts') && ae.getAttribute('role') === 'radio' && ae.getAttribute('aria-checked') === 'true' && ae.getAttribute('data-value') === OB.split);
    CFG.setup = true; ss('home');
    return { keptAfterSet, keptAfterHome, focusKept, split: OB.split };
  });
  check(`${tag} D2 #3: radio groups ignore selected target, preserve manual split, restore focus after rebuild`,
    m3.keptAfterSet && m3.keptAfterHome && m3.focusKept, m3);

  // 4. Chart table and summary use full volume precision and same format
  const m4 = await page.evaluate(() => {
    const ago = (n) => dkey(new Date(Date.now() - n * 864e5));
    ST.history = [
      { cid: 1, day: 'push', dayName: 'Push', dk: ago(14), mk: ago(14).slice(0, 7), date: ago(14), dur: '30m', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 100, r: 10 }] }] },
      { cid: 2, day: 'push', dayName: 'Push', dk: ago(7), mk: ago(7).slice(0, 7), date: ago(7), dur: '30m', sets: 1, exercises: [{ name: 'Barbell bench press', sets: [{ done: true, t: 'x', w: 104, r: 10 }] }] },
    ];
    stab('ch'); chSeg('strength');
    gid('ch-sel').value = 'Barbell bench press'; gid('ch-metric').value = 'v';
    drawChart();
    const sum = (gid('ch-summary')?.textContent || '').trim();
    openChartData('strength');
    const cells = [...document.querySelectorAll('#chdata-body td:last-child')].map((td) => td.textContent.trim());
    closeChartData();
    return { sum, cells };
  });
  check(`${tag} D2 #4: volume summary and table show full precision (1,000 kg / 1,040 kg)`,
    m4.sum.includes('1,000 kg') && m4.sum.includes('1,040 kg') && m4.sum.includes('+40 kg') && !m4.sum.includes('1k kg') &&
    m4.cells.includes('1,000 kg') && m4.cells.includes('1,040 kg'), m4);

  // 5. Calendar multi-session marks (up to 3 colored, or 2 + "+n") and deleted custom day legend uses saved dayName
  const m5 = await page.evaluate(() => {
    const mk = '2026-10';
    CFG.customProgram = null;
    ST.history = [
      { cid: 1, day: 'push', dayName: 'Push', dk: '2026-10-12', mk, date: 'Oct 12, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 2, day: 'pull', dayName: 'Pull', dk: '2026-10-12', mk, date: 'Oct 12, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 3, day: 'push', dayName: 'Push', dk: '2026-10-14', mk, date: 'Oct 14, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 4, day: 'pull', dayName: 'Pull', dk: '2026-10-14', mk, date: 'Oct 14, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 5, day: 'legs', dayName: 'Legs', dk: '2026-10-14', mk, date: 'Oct 14, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 6, day: 'upper', dayName: 'Upper', dk: '2026-10-14', mk, date: 'Oct 14, 2026', dur: '30m', sets: 1, exercises: [] },
      { cid: 7, day: 'cd_gone', dayName: 'Legacy leg day', dk: '2026-10-16', mk, date: 'Oct 16, 2026', dur: '30m', sets: 1, exercises: [] },
    ];
    ST.calMonth = mk; ST.calSel = null; ss('home'); stab('cal'); renderCal();
    const b2 = document.querySelector('#h-cal button.cal-on[onclick*="2026-10-12"]');
    const b4 = document.querySelector('#h-cal button.cal-on[onclick*="2026-10-14"]');
    const chips2 = b2 ? [...b2.querySelectorAll('.cal-mm')] : [];
    const chips4 = b4 ? [...b4.querySelectorAll('.cal-mm')] : [];
    const legText = (document.querySelector('#h-cal .cal-foot')?.textContent || '').trim();
    return {
      isMulti2: !!b2 && b2.classList.contains('cal-multi'),
      count2: chips2.length,
      distinctColor2: chips2.length === 2 && chips2[0].style.background !== chips2[1].style.background,
      count4: chips4.length,
      more4: chips4.length === 3 ? chips4[2].textContent.trim() : '',
      legHasName: legText.includes('Legacy leg day'),
      legNoRaw: !legText.includes('cd_gone'),
    };
  });
  check(`${tag} D2 #5: calendar shows colored multi-session marks (+n over 3) and saved dayName for deleted custom day`,
    m5.isMulti2 && m5.count2 === 2 && m5.distinctColor2 && m5.count4 === 3 && m5.more4 === '+2' && m5.legHasName && m5.legNoRaw, m5);

  check(`${tag} D2: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// A rest that ends pulls the user back to the workout from every tab and from
// Settings (the user's decision, 2026-12-29), but never out of a history edit.
async function restEndTests(engine, tag) {
  const { browser, page, errors } = await boot(engine);
  await page.evaluate(() => {
    window.navState = () => {
      const tabs = (f) => ['wk', 'cal', 'ch', 'pr'].filter((x) => f(gid('bn-' + x))).join();
      return { scr: document.querySelector('.screen.active')?.id, on: tabs((b) => b.classList.contains('on')), current: tabs((b) => b.getAttribute('aria-current') === 'page'), rows: document.querySelectorAll('#s-wo.active .log').length };
    };
  });
  // Starts a real rest, goes elsewhere, then lets the running countdown reach zero.
  const restEndsOn = async (go) => {
    const before = await page.evaluate((go) => {
      clearInterval(ST.rt); ST.restEnd = null; ST.restInfo = null;
      CFG.startingWeights = 'manual';
      startDay('push', [{ name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }]);
      ST.sd[0].sets[0].done = true;
      startRest(ST.sd[0].ex, 0, ST.sd[0].sets[0], ST.sd[0].sets[1], null);
      new Function(go)();
      ST.restEnd = Date.now() + 300;
      return navState();
    }, go);
    await page.waitForFunction(() => !ST.restEnd, null, { timeout: 5000 });
    return { before, after: await page.evaluate(() => navState()) };
  };
  for (const [name, go, from, tab] of [['Days', "bnav('cal')", 's-home', 'cal'], ['Climb', "bnav('ch')", 's-home', 'ch'], ['PRs', "bnav('pr')", 's-home', 'pr'], ['Settings', "ss('settings')", 's-settings', '']]) {
    const r = await restEndsOn(go);
    check(`${tag} rest end: pulls back to the workout from ${name}`, r.before.scr === from && r.before.on === tab && r.before.current === tab && r.after.scr === 's-wo' && r.after.on === 'wk' && r.after.current === 'wk' && r.after.rows > 0, r);
  }
  const sh = await restEndsOn("bnav('pr');ST.prs['Barbell bench press']={w:100,r:5,date:'Jan 1, 2026'};showPRGroup('chest')");
  const open = await page.evaluate(() => MODAL_STACK.length);
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => ({ stack: MODAL_STACK.length, inert: !!gid('s-wo').closest('[inert]'), scr: document.querySelector('.screen.active')?.id, lock: getComputedStyle(document.body).overflow }));
  await page.locator('#s-wo .log').first().click({ timeout: 3000, trial: true }).catch((e) => { closed.click = String(e).slice(0, 200); });
  check(`${tag} rest end: with a sheet open, closing it leaves a usable workout screen`, sh.after.scr === 's-wo' && open === 1 && closed.stack === 0 && !closed.inert && closed.scr === 's-wo' && closed.lock !== 'hidden' && !closed.click, { sh, open, closed });
  const ed = await restEndsOn("ST.history=[{cid:1,day:'push',dayName:'Push',dk:'2026-12-01',mk:'2026-12',date:'Dec 1, 2026',dur:'30m',sets:1,exercises:[{name:'Barbell bench press',mg:'chest',sets:[{w:60,r:5,done:true}]}]}];openSession(0);ST.editSessionData.exercises[0].sets[0].w=77.5");
  const draft = await page.evaluate(() => ({ draft: ST.editSessionData?.exercises[0].sets[0].w, saved: ST.history[0].exercises[0].sets[0].w, rows: gid('s-session').querySelectorAll('input').length }));
  check(`${tag} rest end: a history edit is not interrupted and keeps its unsaved change`, ed.after.scr === 's-session' && draft.draft === 77.5 && draft.saved === 60 && draft.rows > 0, { ed, draft });
  check(`${tag} rest end: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// The Facebook line under the summary buttons: one line, tappable, no overflow.
async function summaryLineTests(engine, tag) {
  const TEXT = { en: 'Tips and updates on Facebook', ja: 'トレーニングのコツと最新情報はFacebookで', ko: '운동 팁과 앱 소식은 Facebook에서' };
  for (const lang of ['en', 'ja', 'ko']) {
    const { browser, page, errors } = await boot(engine, lang, { width: 320, height: 640 });
    await page.evaluate(() => {
      CFG.startingWeights = 'manual';
      startDay('push', [{ name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }]);
      ST.sd[0].sets[0].done = true; ST.pendingRec = buildRec(); submitFeel('good');
    });
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const m = await page.evaluate(() => {
        const a = gid('su-fb'), b = a.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(a);
        const tr = r.getBoundingClientRect();
        return { active: gid('s-sum').classList.contains('active'), text: a.textContent, href: a.href, h: b.height, lines: new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size, left: tr.left, right: tr.right, sw: document.documentElement.scrollWidth, w: innerWidth, below: b.top >= document.querySelector('#s-sum .bp').getBoundingClientRect().bottom };
      });
      check(`${tag} ${lang} summary at ${width}px: Facebook is one 44px line below the buttons`, m.active && m.text === TEXT[lang] && m.href === 'https://www.facebook.com/profile.php?id=61594331834438' && m.h >= 44 && m.lines === 1 && m.left >= 0 && m.right <= m.w && m.sw <= m.w && m.below, m);
      if (process.env.A11Y_SHOTS) await page.screenshot({ path: path.join(process.env.A11Y_SHOTS, `sum-${tag}-${lang}-${width}.png`) });
    }
    check(`${tag} ${lang} summary: no page errors`, errors.length === 0, errors);
    await browser.close();
  }
}
// T2: #s-wo must never scroll at 375x667, 390x844, 393x852 (sat 59/sab 34) and 360x640
// in en/ja/ko, in both the worst case and a simple case.
async function woFitTests(engine, tag) {
  const sizes = [
    [375, 667, 0, 0],
    [390, 844, 0, 0],
    [393, 852, 59, 34],
    [360, 640, 0, 0],
  ];
  const setupWorst = () => {
    CFG.startingWeights = 'ai';
    CFG.unit = 'kg';
    CFG.gymPlates = {};
    CFG.gymDumbbells = [];
    ST.mw = { 'Super long plate-loaded machine incline chest press': 20 };
    const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return dkey(x); };
    const exObj = { name: 'Super long plate-loaded machine incline chest press', mg: 'chest', machine: true, baseW: 40, equip: 'machine', linkNext: true };
    ST.history = [{
      cid: 99, dk: ago(7), mk: ago(7).slice(0, 7), date: 'Dec 1, 2026', day: 'push', dayName: 'Push', dur: '40:00', sets: 3, feel: 'easy',
      exercises: [{ name: exObj.name, exFeel: 'easy', note: 'Seat at pin 4, slow eccentric down', sets: [{ w: 60, r: 8, t: 'x', done: true }] }]
    }];
    ST.day = 'push'; ST.wid = 'wfit'; ST.exi = 0; ST.t0 = Date.now(); ST.deload = false;
    ST.sd = [
      {
        u: 'wf1', ex: exObj, tipText: 'Keep your shoulder blades pinned to the pad and drive through your elbows for every rep.',
        sets: [
          { u: 's0', w: 30, r: 10, t: 'w', done: true },
          { u: 's1', w: 45, r: 6, t: 'w', done: true },
          { u: 's2', w: 60, r: 8, t: 'x', done: true },
          { u: 's3', w: 60, r: 8, t: 'x', done: false },
          { u: 's4', w: 60, r: 8, t: 'x', done: false },
          { u: 's5', w: 60, r: 8, t: 'x', done: false },
          { u: 's6', w: 60, r: 8, t: 'x', done: false },
          { u: 's7', w: 60, r: 8, t: 'x', done: false },
          { u: 's8', w: 60, r: 8, t: 'x', done: false },
          { u: 's9', w: 60, r: 8, t: 'x', done: false },
          { u: 's10', w: 42.5, r: 10, t: 'd', done: false },
        ],
        sugDone: false,
      },
      { u: 'wf2', ex: { name: 'Barbell bent over row', mg: 'back', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ u: 'b1', w: 50, r: 8, t: 'x', done: false }] },
      { u: 'wf3', ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ u: 'c1', w: 12, r: 10, t: 'x', done: false }] },
    ];
    ss('wo'); renderEx();
  };
  const setupSimple = () => {
    CFG.startingWeights = 'manual'; ST.history = []; ST.mw = {};
    ST.day = 'push'; ST.wid = 'wsim'; ST.exi = 0; ST.t0 = Date.now(); ST.deload = false;
    ST.sd = [{
      u: 'ws1', ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' },
      sets: [
        { u: 'ss1', w: 60, r: 8, t: 'x', done: false },
        { u: 'ss2', w: 60, r: 8, t: 'x', done: false },
        { u: 'ss3', w: 60, r: 8, t: 'x', done: false },
      ],
      sugDone: true,
    }];
    ss('wo'); renderEx();
  };
  const measureWo = (page) => page.evaluate(() => {
    const navTop = Math.round(gid('bnav').getBoundingClientRect().top);
    let maxBot = 0;
    const small = [];
    document.querySelectorAll('#s-wo *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') return;
      if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.classList.contains('card') || el.classList.contains('wo-notice')) {
        maxBot = Math.max(maxBot, Math.round(r.bottom));
      }
      if (el.tagName === 'BUTTON' && !el.disabled && !el.classList.contains('hide') && el.getAttribute('tabindex') !== '-1') {
        if (r.width < 39.5 || r.height < 39.5) small.push([el.id || el.className, Math.round(r.width), Math.round(r.height)]);
      }
    });
    const active = document.querySelector('#ex-area .sr.active');
    const activeVis = !!(active && !active.classList.contains('wo-fold-hid') && active.getBoundingClientRect().height > 0 && active.getBoundingClientRect().bottom <= navTop);
    const over = Math.round(document.documentElement.scrollHeight - innerHeight);
    return { over, maxBot, navTop, activeVis, small };
  });

  for (const lang of ['en', 'ja', 'ko']) {
    for (const [w, h, sat, sab] of sizes) {
      const { browser, page, errors } = await boot(engine, lang, { width: w, height: h });
      await page.evaluate(([a, b]) => {
        document.documentElement.style.setProperty('--sat', a + 'px');
        document.documentElement.style.setProperty('--sab', b + 'px');
        localStorage.setItem('gp_ios_warn_dismissed', new Date().toISOString());
      }, [sat, sab]);
      // Simple case
      await page.evaluate(setupSimple);
      await page.waitForTimeout(100);
      const ms = await measureWo(page);
      check(`${tag} woFit ${w}x${h} ${lang} (simple): no scroll, clears tab bar, active visible, >=40x40`,
        ms.over <= 1 && ms.maxBot <= ms.navTop && ms.activeVis && ms.small.length === 0, ms);
      if ([360, 375, 390].includes(w)) {
        await page.evaluate(() => {
          ST.sd = [{ ex: { name: 'Weighted plank', mg: 'core', baseW: 10, equip: 'barbell', holdSecs: true }, sets: [{ w: 10, r: 0, t: 'x', done: false }, { w: 10, r: 0, t: 'x', done: false }], sugDone: true }];
          renderEx();
        });
        await page.waitForTimeout(60);
        const mh = await measureWo(page);
        check(`${tag} woFit ${w}x${h} ${lang} (weighted hold): no scroll, clears tab bar, active visible, >=40x40`,
          mh.over <= 1 && mh.maxBot <= mh.navTop && mh.activeVis && mh.small.length === 0, mh);
      }
      // Worst case (note: suggestion only shows when no sets are done, so also check worst with 0 done + suggestion)
      await page.evaluate(setupWorst);
      await page.waitForTimeout(100);
      const mw = await measureWo(page);
      check(`${tag} woFit ${w}x${h} ${lang} (worst): no scroll, clears tab bar, active visible, >=40x40`,
        mw.over <= 1 && mw.maxBot <= mw.navTop && mw.activeVis && mw.small.length === 0, mw);
      // Nothing logged yet: the suggestion line, its whole buttons and its text all inside the 44px line
      await page.evaluate(() => { ST.sd[0].sets.forEach((x) => { x.done = false; }); ST.sd[0].sugDone = false; renderEx(); });
      const mz = await measureWo(page);
      const line = await page.evaluate(() => {
        const n = document.querySelector('#ex-area .wo-notice'), L = n.getBoundingClientRect();
        const inside = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= L.top - 1 && r.bottom <= L.bottom + 1 && r.left >= L.left - 1 && r.right <= L.right + 1; };
        const hit = (el) => { const r = el.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === el || el.contains(h)); };
        const btns = [...n.querySelectorAll('.wo-notice-acts button')], txt = n.querySelector('.wo-notice-txt');
        return { h: L.height, btns: btns.map((b) => [b.textContent, inside(b), hit(b)]), txt: inside(txt), txtW: Math.round(txt.getBoundingClientRect().width) };
      });
      check(`${tag} woFit ${w}x${h} ${lang} (suggestion): no scroll, text and both buttons whole and tappable`,
        mz.over <= 1 && mz.maxBot <= mz.navTop && mz.activeVis && mz.small.length === 0 && line.btns.length === 2 && line.btns.every((b) => b[1] && b[2]) && line.txt && line.txtW >= 100, { mz, line });
      await page.evaluate(setupWorst);
      // Interactive checks on 360x640 en
      if (w === 360 && lang === 'en') {
        // Unfold done sets -> still fits, can edit a done set
        await page.evaluate(() => { const b = gid('wo-fold-top').querySelector('.wo-fold-btn'); if (b) b.click(); });
        await page.waitForTimeout(60);
        const mu = await measureWo(page);
        check(`${tag} woFit 360x640 en: unfolding done sets still fits and keeps active visible`,
          mu.over <= 1 && mu.maxBot <= mu.navTop && mu.activeVis, mu);
        // Edit a visible done set (first visible done row)
        const edited = await page.evaluate(() => {
          const row = [...document.querySelectorAll('#ex-area .sr.done')].find((r) => !r.classList.contains('wo-fold-hid'));
          if (!row) return false;
          const wi = row.querySelector('input.wi');
          if (!wi) return false;
          wi.value = '55';
          wi.onchange({ target: wi });
          return ST.sd[0].sets[Number(row.dataset.seti)].w === 75 || ST.sd[0].sets[Number(row.dataset.seti)].w === 55;
        });
        check(`${tag} woFit 360x640 en: unfolded done set can be edited`, edited);
        // Collapse back, test focused input survives resize without refolding
        await page.evaluate(() => {
          WO_FOLD.unfold = null; renderEx();
          const wi = document.querySelector('#ex-area .sr.active input.wi');
          wi.focus();
          window.dispatchEvent(new Event('resize'));
        });
        const focusKept = await page.evaluate(() => {
          const ae = document.activeElement;
          return !!(ae && ae.classList.contains('wi') && !ae.closest('.wo-fold-hid'));
        });
        check(`${tag} woFit 360x640 en: focused input survives resize without refolding`, focusKept);
        // Notice line + #exnotes-sheet with suggestion (0 sets done) + Apply from line and from sheet
        await page.evaluate(() => {
          ST.sd[0].sets.forEach((s) => { s.done = false; });
          ST.sd[0].sugDone = false;
          renderEx();
        });
        const noticeInfo = await page.evaluate(() => {
          const line = document.querySelector('#ex-area .wo-notice');
          const cnt = line?.querySelector('.wo-notice-cnt')?.textContent?.trim() || '';
          const applyLine = !!line?.querySelector('.wo-notice-acts button.ok');
          return { exists: !!line, h: line ? Math.round(line.getBoundingClientRect().height) : 0, cnt, applyLine };
        });
        check(`${tag} woFit 360x640 en: notice line is 44px with count and inline Apply`,
          noticeInfo.exists && noticeInfo.h === 44 && Number(noticeInfo.cnt) >= 2 && noticeInfo.applyLine, noticeInfo);
        // Open sheet, verify all notices + circuit banner + note editor reachable
        await page.evaluate(() => openExNotesSheet());
        const shInfo = await page.evaluate(() => {
          const txt = gid('exnotes-notices').innerText;
          return {
            open: getComputedStyle(gid('exnotes-sheet')).display !== 'none',
            hasCircuit: !!gid('exnotes-notices').querySelector('.en-ss'),
            hasLast: txt.includes('Seat at pin 4'),
            hasTip: txt.includes('shoulder blades pinned'),
            hasEditor: !!gid('ex-note-inp'),
            hasApply: !!gid('exnotes-notices').querySelector('.en-item-acts button.ok'),
          };
        });
        check(`${tag} woFit 360x640 en: #exnotes-sheet lists circuit, last note, tip, Apply and note editor`,
          shInfo.open && shInfo.hasCircuit && shInfo.hasLast && shInfo.hasTip && shInfo.hasEditor && shInfo.hasApply, shInfo);
        // Apply from sheet
        await page.evaluate(() => gid('exnotes-notices').querySelector('.en-item-acts button.ok').click());
        const appliedSheet = await page.evaluate(() => ST.sd[0].sugDone === true && !gid('exnotes-notices').querySelector('.en-item-acts button.ok'));
        check(`${tag} woFit 360x640 en: Apply inside #exnotes-sheet works and updates sheet`, appliedSheet);
        await page.evaluate(() => closeExNotesSheet());
        // Apply from notice line
        await page.evaluate(() => { ST.sd[0].sugDone = false; renderEx(); document.querySelector('#ex-area .wo-notice-acts button.ok').click(); });
        const appliedLine = await page.evaluate(() => ST.sd[0].sugDone === true);
        check(`${tag} woFit 360x640 en: Apply from notice line works`, appliedLine);
      }
      if (w === 360 && lang === 'en') {
        // The watch moves a superset on while someone types: the text stays with its exercise.
        await page.evaluate(() => { ST.exi = 0; renderEx(); openExNote(); });
        await page.keyboard.type('Slow');
        await page.evaluate(() => { ST.exi = 1; renderEx(); });
        await page.keyboard.type(' down');
        const kept = await page.evaluate(() => ({ a: ST.sd[0].userNote, b: ST.sd[1].userNote || '', val: gid('ex-note-inp').value }));
        await page.evaluate(() => document.activeElement.blur());
        await page.waitForTimeout(50);
        await page.waitForTimeout(350);
        const moved = await page.evaluate(() => gid('ex-note-inp').value);
        // A tap on Done straight after typing must reach it (leaving the field must not redraw the sheet).
        await page.evaluate(() => { openExNote(); });
        await page.keyboard.type('Row note');
        await page.locator('#exnotes-editor .bp').click();
        const done = await page.evaluate(() => ({ open: getComputedStyle(gid('exnotes-sheet')).display !== 'none', b: ST.sd[1].userNote }));
        check(`${tag} woFit: Done right after typing closes the sheet and keeps the note`, !done.open && done.b === 'Row note', done);
        await page.evaluate(() => { ST.sd[1].userNote = ''; });
        await page.evaluate(() => { closeExNote(); ST.exi = 0; renderEx(); });
        const shown = await page.evaluate(() => document.querySelector('.wo-notice').textContent.includes('Slow down') || !!document.querySelector('.wo-notice-cnt'));
        check(`${tag} woFit: a note being typed stays with its exercise when the workout moves on`, kept.a === 'Slow down' && kept.b === '' && kept.val === 'Slow down' && moved === '' && shown, { kept, moved, shown });
        // Very little room: every unfolded page still shows a set of its own.
        await page.evaluate(() => { ST.sd[0].sets.forEach((x, i) => { x.done = i < 5; }); WO_FOLD.unfold = null; });
        for (const vh of [560, 520, 480]) {
          await page.setViewportSize({ width: 360, height: vh });
          const pages = await page.evaluate(() => {
            renderEx(); WO_FOLD.unfold = 'done'; WO_FOLD.donePage = 0; fitWoSets();
            const out = [];
            for (let k = 0; k < 6; k++) {
              out.push([...document.querySelectorAll('#ex-area .sr.done')].filter((x) => x.offsetHeight).map((x) => x.dataset.seti));
              const nx = [...gid('wo-fold-top').querySelectorAll('.wo-fold-pg')].at(-1);
              if (!nx || nx.disabled) break;
              nx.click();
            }
            return out;
          });
          check(`${tag} woFit 360x${vh}: paging through the done sets reaches every one`, new Set(pages.flat()).size === 5, pages);
        }
      }
      check(`${tag} woFit ${w}x${h} ${lang}: no page errors`, errors.length === 0, errors);
      await browser.close();
    }
  }
}

async function profileFitTests(engine, tag) {
  for (const [w, h] of [[375, 667], [393, 852]]) {
    for (const lang of ['en', 'ja', 'ko']) {
      const { browser, page, errors } = await boot(engine, lang, { width: w, height: h });
      const res = await page.evaluate(() => {
        window.GP_NATIVE = true;
        CFG.ht = 171; CFG.bw = 71; CFG.bf = 24.1;
        ST.bw = [
          { dk: '2026-04-28', date: 'Apr 28, 2026', w: 71, fat: 24.1, bmi: 24.3, lean: 53.7, waist: 89, src: { w: 'hk', fat: 'hk', bmi: 'hk', lean: 'hk', waist: 'hk' } },
          { dk: '2026-12-29', date: 'Dec 29, 2026', w: 75, src: { w: 'setup' } }
        ];
        localStorage.setItem('gp_hk_body', JSON.stringify({ htMeta: { src: 'hk', dk: '2026-04-28', at: 1777334400000 } }));
        openSettings();
        ss('setprofile');
        const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        const rows = [...document.querySelectorAll('#prof-ro-wrap .prof-ro-row')];
        const unnamedRows = rows.filter(r => {
          const lb = (r.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)).filter(Boolean);
          return !(lb.length && lb.map(n => n.textContent.trim()).join(' ').trim());
        }).length;
        const linkBtn = document.querySelector('#s-setprofile .prof-body-link');
        const linkH = linkBtn ? Math.round(linkBtn.getBoundingClientRect().height) : 0;
        const bwSrc = gid('set-bw-src') ? gid('set-bw-src').textContent.trim() : '';
        return { overflow, rowCount: rows.length, unnamedRows, linkH, bwVal: gid('set-bw').value, bwSrc };
      });
      check(`${tag} T9 Profile ${w}x${h} ${lang}: no overflow, 3 named read-only rows, link >= 40px, shows 71 kg`,
        !res.overflow && res.rowCount === 3 && res.unnamedRows === 0 && res.linkH >= 40 && res.bwVal === '71' && res.bwSrc.length > 0, res);
      check(`${tag} T9 Profile ${w}x${h} ${lang}: no page errors`, errors.length === 0, errors);
      await browser.close();
    }
  }
}

const run = (fn, ...a) => (!only || only.split(',').includes(fn.name) ? fn(...a) : null);
for (const [engine, tag] of [[chromium, 'chromium'], [webkit, 'webkit']]) {
  if (onlyEngine && onlyEngine !== tag) continue;
  await run(sheetTests, engine, tag);
  await run(profileFitTests, engine, tag);
  await run(d1Tests, engine, tag);
  await run(d2Tests, engine, tag);
  await run(f1Tests, engine, tag);
  await run(backButtonTests, engine, tag);
  await run(restEndTests, engine, tag);
  await run(summaryLineTests, engine, tag);
  await run(viewer3dTests, engine, tag);
  await run(chartFailTests, engine, tag);
  for (const lang of ['en', 'ja', 'ko']) await run(setRowTests, engine, tag, lang);
  await run(exImageTests, engine, tag);
  await run(howtoScrollTests, engine, tag);
  await run(noScrollTests, engine, tag);
  await run(woFitTests, engine, tag);
  await run(fitTests, engine, tag);
  await run(homeTests, engine, tag);
  await run(tapTargetTests, engine, tag);
  await run(miscTests, engine, tag);
  await run(g2Tests, engine, tag);
  await run(gameTests, engine, tag);
  await run(iosComplianceTests, engine, tag);
  for (const lang of ['ja', 'ko']) await run(langTests, engine, tag, lang);
}
if (!results.length) check(`A11Y_ONLY=${only} A11Y_ENGINE=${onlyEngine} matched a test`, false);
server.close();
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass || r.detail === undefined ? '' : '\n      ' + JSON.stringify(r.detail).slice(0, 4000)}`);
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed.`);
process.exit(failed ? 1 : 0);
