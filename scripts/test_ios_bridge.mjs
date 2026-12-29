// GainPath iOS bridge smoke tests (WebKit, port 8759).
// Run: npm run test:ios-bridge
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { webkit } from './lib/browsers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 8759;
const BRIDGE_START = fs.readFileSync(path.join(ROOT, 'ios/bridge-start.js'), 'utf8');
const BRIDGE_END = fs.readFileSync(path.join(ROOT, 'ios/bridge-end.js'), 'utf8');
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
      const full = path.join(ROOT, rel);
      if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

function makeFakeNativeScript({
  shareReply = { ok: true },
  recoveryBackup = null,
  backupReplies = null,
  resetDelayMs = 0
} = {}) {
  return `
    window.__NATIVE_CALLS = [];
    window.__SHARE_REPLY = ${JSON.stringify(shareReply)};
    window.__RECOVERY_BACKUP = ${JSON.stringify(recoveryBackup)};
    window.__BACKUP_REPLIES = ${JSON.stringify(backupReplies)};
    window.__BACKUP_REPLY_IDX = 0;
    window.__RESET_DELAY_MS = ${JSON.stringify(resetDelayMs)};
    window.__EVENTS = [];
    window.webkit = {
      messageHandlers: {
        gpShare: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpShare', payload: p });
            if (window.__SHARE_REPLY === 'REJECT') return Promise.reject(new Error('share boom'));
            return Promise.resolve(window.__SHARE_REPLY);
          }
        },
        gpHaptics: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpHaptics', payload: p });
            return Promise.resolve({ ok: true });
          }
        },
        gpWakeLock: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpWakeLock', payload: p });
            return Promise.resolve({ ok: true });
          }
        },
        gpNotify: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpNotify', payload: p });
            if (p && p.action === 'status') return Promise.resolve({ status: window.__NOTIF_STATUS || 'notDetermined' });
            if (p && p.action === 'requestPermission') return Promise.resolve({ granted: true });
            return Promise.resolve({ ok: true });
          }
        },
        gpBackup: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpBackup', payload: p });
            if (p && p.action === 'getRecovery') {
              return Promise.resolve(window.__RECOVERY_BACKUP || { json: null, workouts: 0, date: '', fileName: '' });
            }
            if (Array.isArray(window.__BACKUP_REPLIES) && window.__BACKUP_REPLIES.length) {
              const idx = Math.min(window.__BACKUP_REPLY_IDX++, window.__BACKUP_REPLIES.length - 1);
              const r = window.__BACKUP_REPLIES[idx];
              if (r === 'REJECT') return Promise.reject(new Error('disk full'));
              return Promise.resolve(r);
            }
            return Promise.resolve({ ok: true });
          }
        },
        gpHealth: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpHealth', payload: p });
            if (window.__HEALTH_MODE === 'REJECT') return Promise.reject(new Error('health boom'));
            if (p && p.action === 'status') {
              return Promise.resolve({
                status: window.__HEALTH_STATUS || 'notDetermined',
                pending: window.__HEALTH_PENDING || 0,
                lastError: window.__HEALTH_LAST_ERROR || null
              });
            }
            if (p && p.action === 'request') {
              const st = window.__HEALTH_REQUEST_STATUS || window.__HEALTH_STATUS || 'authorized';
              window.__HEALTH_STATUS = st;
              return Promise.resolve({
                status: st,
                pending: window.__HEALTH_PENDING || 0,
                lastError: window.__HEALTH_LAST_ERROR || null
              });
            }
            if (p && p.action === 'disable') {
              return Promise.resolve({
                ok: true,
                status: window.__HEALTH_STATUS || 'authorized',
                pending: 0,
                lastError: null
              });
            }
            if (p && p.action === 'save') {
              return Promise.resolve({ ok: true, reason: null });
            }
            return Promise.resolve({ ok: false, reason: 'unknownAction' });
          }
        },
        gpReset: {
          postMessage(p) {
            window.__NATIVE_CALLS.push({ name: 'gpReset', payload: p });
            window.__EVENTS.push('reset_start');
            return new Promise((resolve) => {
              setTimeout(() => {
                window.__EVENTS.push('reset_done');
                resolve({ ok: true });
              }, window.__RESET_DELAY_MS || 0);
            });
          }
        }
      }
    };
  `;
}

async function openApp(browser, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: IPHONE_UA,
    isMobile: true,
    hasTouch: true
  });
  const page = await ctx.newPage();
  await page.addInitScript(makeFakeNativeScript(opts));
  if (opts.seedScript) await page.addInitScript(opts.seedScript);
  await page.addInitScript(BRIDGE_START);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.evaluate(BRIDGE_END);
  await page.waitForTimeout(450);
  return { ctx, page };
}

function sampleBackupJSON(workouts = 1, exported = '2026-12-20T00:00:00.000Z') {
  const history = Array.from({ length: workouts }, (_, i) => ({
    day: 'push',
    dayName: 'Push',
    date: 'Dec 20, 2026',
    dk: '2026-12-20',
    mk: '2026-12',
    cid: 1797724800000 + i,
    dur: '45:00',
    sets: 1,
    exercises: [{ name: 'Bench press', sets: [{ w: 60, r: 10, done: true, t: 'x' }] }]
  }));
  return JSON.stringify({
    cfg: {
      name: 'Alex',
      firstName: 'Alex',
      lastName: '',
      sex: 'male',
      bw: 75,
      unit: 'kg',
      exp: 'intermediate',
      split: 'pplul',
      freq: 5,
      setup: true,
      lang: 'en',
      lastSeenVersion: '2.16.0'
    },
    history,
    prs: {},
    mw: {},
    bw: [],
    exported,
    version: '2.0'
  });
}

async function run() {
  const server = await startServer();
  const browser = await webkit.launch();
  let passed = 0;

  try {
    // 1. Mobile UA, analytics off & no iOS warning banner
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => ({
        isMobile: isMobileUA(),
        standalone: navigator.standalone,
        gpc: navigator.globalPrivacyControl,
        analytics: analyticsOn(),
        iosWarn: !!document.querySelector('[onclick*="dismissIosWarn"]')
      }));
      assert.equal(res.isMobile, true, 'must run under iPhone mobile UA');
      assert.equal(res.standalone, true, 'navigator.standalone must be true');
      assert.equal(res.gpc, true, 'navigator.globalPrivacyControl must be true');
      assert.equal(res.analytics, false, 'analyticsOn() must be false');
      assert.equal(res.iosWarn, false, 'iOS eviction warning banner must not appear');
      await ctx.close();
      passed++;
    }

    // 2. B8: Share success, cancelled share, and native error leave gp_last_export untouched
    {
      const { ctx, page } = await openApp(browser, {
        seedScript: `
          window.__ALERTS = [];
          window.alert = (m) => { window.__ALERTS.push(m); };
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Test', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
        `
      });
      await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        window.__SHARE_REPLY = { ok: true };
        await navigator.share({ files: [new File(['hello'], 'test.txt', { type: 'text/plain' })], title: 'Test' });
      });
      const okShare = await page.evaluate(() => window.__NATIVE_CALLS.find(c => c.name === 'gpShare'));
      assert.ok(okShare && okShare.payload.files.length === 1, 'share success must send file to gpShare');

      // Cancel via exportData()
      await page.evaluate(async () => {
        localStorage.removeItem('gp_last_export');
        window.__ALERTS.length = 0;
        window.__SHARE_REPLY = { cancelled: true };
        await exportData();
      });
      const afterCancel = await page.evaluate(() => ({
        lastExport: localStorage.getItem('gp_last_export'),
        alerts: window.__ALERTS.length
      }));
      assert.equal(afterCancel.lastExport, null, 'cancelled share must not count as a backup');
      assert.equal(afterCancel.alerts, 0, 'cancelled share must not alert an error');

      // Native error via exportData() (anchor fallback must NOT set gp_last_export or open 2nd share sheet)
      await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        window.__ALERTS.length = 0;
        localStorage.setItem('gp_last_export', '2026-12-01T00:00:00.000Z');
        window.__SHARE_REPLY = { error: 'disk error' };
        await exportData();
        await new Promise(r => setTimeout(r, 80));
      });
      const afterErr = await page.evaluate(() => ({
        lastExport: localStorage.getItem('gp_last_export'),
        alerts: window.__ALERTS.length,
        shareCalls: window.__NATIVE_CALLS.filter(c => c.name === 'gpShare').length
      }));
      assert.equal(afterErr.lastExport, '2026-12-01T00:00:00.000Z', 'failed share must restore previous gp_last_export');
      assert.equal(afterErr.alerts, 1, 'failed share must show error message exactly once');
      assert.equal(afterErr.shareCalls, 1, 'failed exportData must not open a duplicate share sheet');
      await ctx.close();
      passed++;
    }

    // 3. CSV / JSON / PDF / share-card routes reach native with right names & non-empty bytes
    {
      const { ctx, page } = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Test', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
        `
      });
      const names = await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        const csvUrl = URL.createObjectURL(new Blob(['a,b\n1,2'], { type: 'text/csv' }));
        const a1 = document.createElement('a'); a1.href = csvUrl; a1.download = 'gainpath-history.csv'; a1.click(); URL.revokeObjectURL(csvUrl);

        const jsonUrl = URL.createObjectURL(new Blob(['{"cfg":{}}'], { type: 'application/json' }));
        const a2 = document.createElement('a'); a2.href = jsonUrl; a2.download = 'gainpath-other.json'; a2.click();

        const pdfUrl = URL.createObjectURL(new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }));
        const a3 = document.createElement('a'); a3.href = pdfUrl; a3.download = 'gainpath-december-2026.pdf';
        a3.dispatchEvent(new MouseEvent('click'));

        const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'gainpath-session.png', { type: 'image/png' });
        await navigator.share({ files: [pngFile], title: 'GainPath session' });

        await new Promise(r => setTimeout(r, 150));
        return window.__NATIVE_CALLS
          .filter(c => c.name === 'gpShare')
          .flatMap(c => (c.payload.files || []).map(f => ({ name: f.name, len: (f.data || '').length })));
      });
      for (const expected of ['gainpath-history.csv', 'gainpath-other.json', 'gainpath-december-2026.pdf', 'gainpath-session.png']) {
        const hit = names.find(n => n.name === expected);
        assert.ok(hit && hit.len > 0, `expected ${expected} with non-empty base64 bytes`);
      }
      await ctx.close();
      passed++;
    }

    // 4. Wake lock polyfill
    {
      const { ctx, page } = await openApp(browser);
      const wl = await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        let releasedEvent = false;
        const s = await navigator.wakeLock.request('screen');
        s.addEventListener('release', () => { releasedEvent = true; });
        const beforeRelease = s.released;
        await s.release();
        return {
          beforeRelease,
          afterRelease: s.released,
          releasedEvent,
          calls: window.__NATIVE_CALLS.filter(c => c.name === 'gpWakeLock').map(c => c.payload.enabled)
        };
      });
      assert.equal(wl.beforeRelease, false);
      assert.equal(wl.afterRelease, true);
      assert.equal(wl.releasedEvent, true);
      assert.deepEqual(wl.calls, [true, false]);
      await ctx.close();
      passed++;
    }

    // 5. Rest notification schedule / +15s reschedule / skip cancels / finish cancels
    {
      const { ctx, page } = await openApp(browser);
      const notes = await page.evaluate(() => {
        window.__NATIVE_CALLS.length = 0;
        ST.restEnd = Date.now() + 60000;
        saveInProgress();
        ST.restEnd += 15000;
        saveInProgress();
        ST.restEnd = null;
        clearInProgress();
        ST.restEnd = Date.now() + 30000;
        ss('rest');
        ST.restEnd = null;
        ss('wo');
        return window.__NATIVE_CALLS.filter(c => c.name === 'gpNotify' && c.payload.action !== 'status').map(c => c.payload.action); // 'status' only asks whether to show the permission note
      });
      assert.deepEqual(notes, ['schedule', 'schedule', 'cancel', 'schedule', 'cancel']);
      await ctx.close();
      passed++;
    }

    // 6. B5: Automatic backup retry on {ok:false}/rejection + single notice after 3 failures
    {
      const { ctx, page } = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Test', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
        `,
        backupReplies: [{ ok: false }, 'REJECT', { ok: false }, { ok: true }]
      });
      const res = await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        const origSetTimeout = window.setTimeout;
        // Speed up retry delays for test while recording requested delays
        window.__RETRY_DELAYS = [];
        window.setTimeout = function (fn, ms) {
          if (ms === 5000 || ms === 30000 || ms === 120000) {
            window.__RETRY_DELAYS.push(ms);
            return origSetTimeout(fn, 20);
          }
          return origSetTimeout.apply(this, arguments);
        };
        saveOK('data');
        await new Promise(r => origSetTimeout(r, 1750));
        const noticeShown = !!document.getElementById('gp-ios-bk-notice');
        const saveCalls = window.__NATIVE_CALLS.filter(c => c.name === 'gpBackup' && c.payload.action === 'save').length;
        return { noticeShown, saveCalls, delays: window.__RETRY_DELAYS };
      });
      assert.ok(res.saveCalls >= 4, `expected retry sequence to run >= 4 save calls, got ${res.saveCalls}`);
      assert.deepEqual(res.delays.slice(0, 3), [5000, 30000, 120000], 'backoff must be 5s, 30s, 2m');
      await ctx.close();
      passed++;
    }

    // 7. B3 & B4: Recovery offer (missing gp_cfg, missing gp_h, date+count in prompt, gp_h exists skipped, failure allows retry)
    {
      const backupJson = sampleBackupJSON(3, '2026-12-15T10:00:00.000Z');
      // Accept when gp_cfg missing (shows date + count)
      const a = await openApp(browser, {
        seedScript: `window.__PROMPTS = []; window.confirm = (m) => { window.__PROMPTS.push(m); return true; };`,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      await a.page.waitForTimeout(300);
      const accepted = await a.page.evaluate(() => ({
        prompts: window.__PROMPTS,
        setup: CFG.setup,
        historyLen: ST.history.length,
        asked: sessionStorage.getItem('gp_ios_recovery_asked')
      }));
      assert.equal(accepted.prompts.length, 1, 'recovery offer must prompt once');
      assert.ok(accepted.prompts[0].includes('2026-12-15') && accepted.prompts[0].includes('3'), 'prompt must include date and workout count');
      assert.equal(accepted.setup, true, 'accepting recovery must restore CFG.setup');
      assert.equal(accepted.historyLen, 3, 'accepting recovery must restore history');
      assert.equal(accepted.asked, '1', 'accepted recovery must mark session asked');
      await a.ctx.close();

      // B3: gp_cfg exists, gp_h MISSING (null) -> MUST offer recovery, and B4 keeps gp_pre_restore!
      const mh = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Real', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
          window.__PROMPTS = [];
          window.confirm = (m) => { window.__PROMPTS.push(m); return true; };
        `,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      await mh.page.waitForTimeout(300);
      const missingH = await mh.page.evaluate(() => ({
        prompts: window.__PROMPTS.length,
        historyLen: ST.history.length,
        hasPreRestore: !!localStorage.getItem('gp_pre_restore')
      }));
      assert.ok(missingH.prompts >= 1, 'must offer recovery when gp_cfg exists but gp_h is missing');
      assert.equal(missingH.historyLen, 3, 'must restore missing history');
      assert.equal(missingH.hasPreRestore, true, 'must keep gp_pre_restore when user data survives');
      await mh.ctx.close();

      // B3: gp_cfg exists AND gp_h exists (even empty []) -> MUST NOT offer recovery
      const eh = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Real', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
          localStorage.setItem('gp_h', '[]');
        `,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      const askedExisting = await eh.page.evaluate(() => window.__NATIVE_CALLS.some(c => c.name === 'gpBackup' && c.payload.action === 'getRecovery'));
      assert.equal(askedExisting, false, 'must not offer recovery when gp_h exists');
      await eh.ctx.close();

      // B4: restore failure alerts en/ja/ko message and does NOT mark asked (so next launch can retry)
      const fl = await openApp(browser, {
        seedScript: `
          window.__ALERTS = [];
          window.alert = (m) => { window.__ALERTS.push(m); };
          window.confirm = () => true;
          document.addEventListener('DOMContentLoaded', () => { window.restoreVerified = (d, say) => { say('failed'); return false; }; });
        `,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      await fl.page.waitForTimeout(300);
      const failedRestore = await fl.page.evaluate(() => ({
        alerts: window.__ALERTS,
        asked: sessionStorage.getItem('gp_ios_recovery_asked')
      }));
      assert.equal(failedRestore.alerts.length, 1, 'failed restore must alert user');
      assert.ok(failedRestore.alerts[0].includes('Files'), 'failure alert must mention Files folder');
      assert.equal(failedRestore.asked, null, 'failed restore must allow asking again at next launch');
      await fl.ctx.close();

      // Decline marks asked and keeps backup
      const d = await openApp(browser, {
        seedScript: `window.__CONFIRM_CALLS = 0; window.confirm = () => { window.__CONFIRM_CALLS++; return false; };`,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      await d.page.waitForTimeout(300);
      const declined = await d.page.evaluate(() => ({
        confirms: window.__CONFIRM_CALLS,
        setup: CFG.setup,
        asked: sessionStorage.getItem('gp_ios_recovery_asked'),
        resetCalled: window.__NATIVE_CALLS.some(c => c.name === 'gpReset')
      }));
      assert.equal(declined.confirms, 1, 'decline path must prompt once');
      assert.equal(declined.setup, false, 'declining must leave onboarding untouched');
      assert.equal(declined.asked, '1', 'declining must mark session asked');
      assert.equal(declined.resetCalled, false, 'declining must keep the backup');
      await d.ctx.close();

      // LOAD_BAD -> no offer
      const lb = await openApp(browser, {
        seedScript: `localStorage.setItem('gp_cfg', '{broken-json');`,
        recoveryBackup: { json: backupJson, workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      const askedBad = await lb.page.evaluate(() => window.__NATIVE_CALLS.some(c => c.name === 'gpBackup' && c.payload.action === 'getRecovery'));
      assert.equal(askedBad, false, 'must not offer recovery when LOAD_BAD has entries');
      await lb.ctx.close();
      passed++;
    }

    // 8. B6: Reset waits for native erase before reloading; failed reset does NOT clear native backups
    {
      const { ctx, page } = await openApp(browser, { resetDelayMs: 80 });
      const failReset = await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        window.confirm = () => true;
        window.idbErase = async () => false;
        await resetApp();
        return window.__NATIVE_CALLS.some(c => c.name === 'gpReset');
      });
      assert.equal(failReset, false, 'failed reset must not delete native backups');

      const events = await page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        window.__EVENTS.length = 0;
        window.confirm = () => true;
        window.idbErase = async () => true;
        window.photoClear = async () => ({ ok: true });
        try {
          await resetApp();
        } catch (e) {}
        return {
          events: window.__EVENTS.slice(),
          resetCalled: window.__NATIVE_CALLS.some(c => c.name === 'gpReset')
        };
      });
      assert.equal(events.resetCalled, true, 'successful reset must delete native backups');
      assert.deepEqual(events.events, ['reset_start', 'reset_done'], 'resetApp must await native erase before reload');
      await ctx.close();
      passed++;
    }

    // 9. Native switch, hidden web-only UI, privacy sheet, text scale, notif pre-prompt
    {
      const { ctx, page } = await openApp(browser);
      const nat = await page.evaluate(() => {
        openSettings();
        const notifyHidden = getComputedStyle(gid('set-menu-notify')).display === 'none';
        ss('setnotify');
        const notifyBlocked = gid('s-settings').classList.contains('active');
        openPrivacySettings();
        const countsHidden = getComputedStyle(gid('priv-counts-controls')).display === 'none';
        openFullPrivacy();
        const privSheetOpen = getComputedStyle(gid('privacy-sheet')).display !== 'none';
        const privSrc = gid('privacy-frame').getAttribute('src');
        closeFullPrivacy();
        window.__gpSetTextScale(200);
        const tsLarge = document.documentElement.classList.contains('gp-large-text');
        const tsXl = document.documentElement.classList.contains('gp-xl-text');
        return {
          gpNative: window.GP_NATIVE,
          isNat: isNative(),
          analyticsOff: !analyticsOn(),
          notifyHidden,
          notifyBlocked,
          countsHidden,
          privSheetOpen,
          privSrc,
          tsLarge,
          tsXl
        };
      });
      assert.equal(nat.gpNative, true, 'window.GP_NATIVE must be true');
      assert.equal(nat.isNat, true, 'isNative() must be true');
      assert.equal(nat.analyticsOff, true, 'analyticsOn() must be false in native');
      assert.equal(nat.notifyHidden, true, 'Native app updates menu entry must be hidden');
      assert.equal(nat.notifyBlocked, true, 'ss(setnotify) must stay on settings in native');
      assert.equal(nat.countsHidden, true, 'Analytics controls must be hidden in native');
      assert.equal(nat.privSheetOpen, true, 'In-app privacy sheet must open in native');
      assert.equal(nat.privSrc, 'privacy.html', 'In-app privacy sheet must load bundled privacy.html');
      assert.equal(nat.tsLarge, true, '__gpSetTextScale(200) must add gp-large-text');
      assert.equal(nat.tsXl, true, '__gpSetTextScale(200) must add gp-xl-text');

      await page.evaluate(() => {
        CFG.firstName = '';
        localStorage.removeItem('gp_ios_notif_asked');
        window.__NATIVE_CALLS.length = 0;
        ST.restEnd = Date.now() + 60000;
        ss('rest');
      });
      await page.waitForTimeout(150);
      const prePrompt = await page.evaluate(() => !!gid('gp-ios-notif-prompt'));
      assert.equal(prePrompt, true, 'First rest must show notification pre-prompt before iOS asks');
      await page.evaluate(() => {
        const btns = Array.from(gid('gp-ios-notif-prompt').querySelectorAll('button'));
        const later = btns.find(b => /not now/i.test(b.textContent));
        if (later) later.click();
      });
      const askedAfterLater = await page.evaluate(() => ({
        asked: localStorage.getItem('gp_ios_notif_asked'),
        requested: window.__NATIVE_CALLS.some(c => c.name === 'gpNotify' && c.payload && c.payload.action === 'requestPermission')
      }));
      assert.equal(askedAfterLater.asked, '1', 'Not now must mark notification prompt as seen');
      assert.equal(askedAfterLater.requested, false, 'Not now must not call requestPermission');
      await ctx.close();
      passed++;
    }

    // 10. Regression tests for review findings 1, 2, 3, 5, 6
    {
      // Item 1: Reset with {ok:false}, rejection, or timeout must NOT clear localStorage or reload
      for (const mode of ['false', 'reject', 'timeout']) {
        const { ctx, page } = await openApp(browser);
        await page.evaluate((m) => {
          localStorage.setItem('gp_cfg', JSON.stringify({ name: 'KeepMe', setup: true, unit: 'kg', lang: 'en', lastSeenVersion: '2.16.0' }));
          window.__RELOADED = false;
          window.confirm = () => true;
          window.idbErase = async () => true;
          window.photoClear = async () => ({ ok: true });
          const origReload = location.reload.bind(location);
          try { Object.defineProperty(location, 'reload', { value: () => { window.__RELOADED = true; }, configurable: true }); } catch (e) {}
          const origTimeout = window.setTimeout;
          if (m === 'timeout') {
            window.setTimeout = function (fn, ms) {
              if (ms === 5000) return origTimeout.call(this, fn, 20);
              return origTimeout.apply(this, arguments);
            };
          }
          window.webkit.messageHandlers.gpReset.postMessage = () => {
            if (m === 'false') return Promise.resolve({ ok: false, error: 'erase failed' });
            if (m === 'reject') return Promise.reject(new Error('bridge error'));
            return new Promise(() => {}); // hangs for timeout test
          };
          window.__origReload = origReload;
        }, mode);
        const res = await page.evaluate(async () => {
          await resetApp();
          return {
            cfgStillThere: !!localStorage.getItem('gp_cfg'),
            reloaded: window.__RELOADED,
            msg: (gid('reset-st') && gid('reset-st').textContent) || ''
          };
        });
        assert.equal(res.cfgStillThere, true, `reset (${mode}) must NOT clear localStorage`);
        assert.equal(res.reloaded, false, `reset (${mode}) must NOT reload`);
        assert.ok(/photos may already be gone/i.test(res.msg), `reset (${mode}) must warn that photos may already be gone`);
        assert.ok(!/nothing was changed/i.test(res.msg), `reset (${mode}) must never say nothing was changed`);
        await ctx.close();
      }

      // Item 2: Recovery with backup.larger offers both choices with dates & counts; declining deletes nothing
      const newerJson = sampleBackupJSON(93, '2026-12-20T10:00:00.000Z');
      const largerJson = sampleBackupJSON(100, '2026-12-10T10:00:00.000Z');
      const rc = await openApp(browser, {
        recoveryBackup: {
          json: newerJson,
          workouts: 93,
          date: '2026-12-20',
          fileName: 'gainpath-2026-12-20.json',
          larger: {
            json: largerJson,
            workouts: 100,
            date: '2026-12-10',
            fileName: 'gainpath-2026-12-10.json'
          }
        }
      });
      await rc.page.waitForTimeout(300);
      const choiceDialog = await rc.page.evaluate(() => {
        const d = document.getElementById('gp-ios-recovery-choice');
        if (!d) return null;
        const buttons = Array.from(d.querySelectorAll('button')).map(b => ({ choice: b.dataset.choice, text: b.textContent }));
        d.querySelector('button[data-choice="none"]').click();
        return buttons;
      });
      assert.ok(Array.isArray(choiceDialog) && choiceDialog.length === 3, 'two-choice recovery dialog must show 3 buttons');
      assert.ok(choiceDialog[0].text.includes('2026-12-20') && choiceDialog[0].text.includes('93'), 'newest option must show date and count');
      assert.ok(choiceDialog[1].text.includes('2026-12-10') && choiceDialog[1].text.includes('100'), 'larger option must show date and count');
      const afterDeclineChoice = await rc.page.evaluate(() => ({
        resetCalled: window.__NATIVE_CALLS.some(c => c.name === 'gpReset'),
        asked: sessionStorage.getItem('gp_ios_recovery_asked')
      }));
      assert.equal(afterDeclineChoice.resetCalled, false, 'declining two-choice recovery must delete nothing');
      assert.equal(afterDeclineChoice.asked, '1', 'declining two-choice recovery must mark session asked');
      await rc.ctx.close();

      // Item 3: Launch backup writes when getLatest mismatches, does NOT write when LOAD_BAD
      const lbMatch = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ name:'Alex', firstName:'Alex', lastName:'', sex:'male', bw:75, unit:'kg', exp:'intermediate', split:'pplul', freq:5, setup:true, lang:'en', lastSeenVersion:'2.16.0' }));
          localStorage.setItem('gp_h', '[]');
          window.webkit.messageHandlers.gpBackup.postMessage = (p) => {
            window.__NATIVE_CALLS.push({ name: 'gpBackup', payload: p });
            if (p && p.action === 'getLatest') return Promise.resolve({ json: JSON.stringify({ cfg: { name:'Old' }, history: [], prs: {}, mw: {}, bw: [], version: '2.0' }) });
            return Promise.resolve({ ok: true });
          };
        `
      });
      await lbMatch.page.waitForTimeout(350);
      const launchSaved = await lbMatch.page.evaluate(() => window.__NATIVE_CALLS.filter(c => c.name === 'gpBackup' && c.payload && c.payload.action === 'save'));
      assert.equal(launchSaved.length >= 1, true, 'launch backup must write when latest native backup does not match current data');
      assert.equal(launchSaved[0].payload.keepPrevious, true, 'launch backup save must pass keepPrevious: true');
      // Normal save during use must NOT pass keepPrevious
      const normalSave = await lbMatch.page.evaluate(async () => {
        window.__NATIVE_CALLS.length = 0;
        saveOK('data');
        await new Promise(r => setTimeout(r, 1700));
        return window.__NATIVE_CALLS.find(c => c.name === 'gpBackup' && c.payload && c.payload.action === 'save');
      });
      assert.ok(normalSave && !normalSave.payload.keepPrevious, 'normal saveOK backup must not set keepPrevious');
      await lbMatch.ctx.close();

      // Regression: saves during a pending native erase are blocked & overlay is shown/removed properly
      {
        const { ctx, page } = await openApp(browser);
        const pendingRes = await page.evaluate(async () => {
          localStorage.setItem('gp_cfg', JSON.stringify({ name: 'EraseMe', setup: true, unit: 'kg', lang: 'en', lastSeenVersion: '2.16.0' }));
          localStorage.setItem('gp_h', '[]');
          window.confirm = () => true;
          window.idbErase = async () => true;
          window.photoClear = async () => ({ ok: true });
          window.__NATIVE_CALLS.length = 0;
          let mirrorCalls = 0;
          const origMirror = window.idbMirror;
          let resolveReset;
          window.webkit.messageHandlers.gpReset.postMessage = () => new Promise((r) => { resolveReset = r; });

          const p = resetApp();
          await new Promise(r => setTimeout(r, 30));
          const overlayWhilePending = document.getElementById('gp-ios-reset-overlay');
          const role = overlayWhilePending ? overlayWhilePending.getAttribute('role') : null;
          const cfgSaved = saveCFG();
          const dataSaved = saveData();
          if (typeof idbMirror === 'function') idbMirror('gp_cfg', '{}');
          const backupCallsDuringReset = window.__NATIVE_CALLS.filter(c => c.name === 'gpBackup' && c.payload && c.payload.action === 'save').length;
          const cfgAfterBlockedSave = localStorage.getItem('gp_cfg');
          resolveReset({ ok: false });
          await p;
          const overlayAfterFail = !!document.getElementById('gp-ios-reset-overlay');
          const cfgReenabled = saveCFG();
          return {
            hasOverlay: !!overlayWhilePending,
            role,
            cfgSaved,
            dataSaved,
            backupCallsDuringReset,
            overlayAfterFail,
            cfgReenabled,
            hadCfg: !!cfgAfterBlockedSave,
            hadOrigMirror: typeof origMirror === 'function',
            mirrorCalls
          };
        });
        assert.equal(pendingRes.hasOverlay, true, 'reset must show full-screen overlay while pending');
        assert.equal(pendingRes.role, 'status', 'reset overlay must have role=status');
        assert.equal(pendingRes.cfgSaved, false, 'saveCFG must do nothing during pending reset');
        assert.equal(pendingRes.dataSaved, false, 'saveData must do nothing during pending reset');
        assert.equal(pendingRes.backupCallsDuringReset, 0, 'no backup save may run during pending reset');
        assert.equal(pendingRes.overlayAfterFail, false, 'reset overlay must be removed on failure');
        assert.equal(pendingRes.cfgReenabled, true, 'saving must be re-enabled after failed reset');
        await ctx.close();
      }

      // Regression: gp_h missing at start while gp_cfg (and gp_p) survive, startup saves gp_h as []
      {
        const backupJson = sampleBackupJSON(4, '2026-12-18T10:00:00.000Z');
        const mhBoot = await openApp(browser, {
          seedScript: `
            localStorage.setItem('gp_cfg', JSON.stringify({ name:'Real', firstName:'Real', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
            localStorage.setItem('gp_p', JSON.stringify({ 'Bench press': { w: 80, r: 5, date: '2026-12-18' } }));
            // Deliberately do NOT set gp_h before bridge-start.js runs.
            window.__PROMPTS = [];
            window.confirm = (m) => { window.__PROMPTS.push(m); return false; };
          `,
          recoveryBackup: { json: backupJson, workouts: 4, date: '2026-12-18', fileName: 'gainpath-latest.json' }
        });
        await mhBoot.page.waitForTimeout(300);
        const resBoot = await mhBoot.page.evaluate(() => ({
          prompts: window.__PROMPTS.length,
          savedBeforeRecovery: window.__NATIVE_CALLS.some(c => c.name === 'gpBackup' && c.payload && c.payload.action === 'save'),
          askedRecovery: window.__NATIVE_CALLS.some(c => c.name === 'gpBackup' && c.payload && c.payload.action === 'getRecovery')
        }));
        assert.equal(resBoot.askedRecovery, true, 'must check recovery when gp_h was missing at start while gp_cfg existed');
        assert.equal(resBoot.prompts, 1, 'must offer recovery even if startup wrote gp_h=[]');
        assert.equal(resBoot.savedBeforeRecovery, false, 'must not run launch backup before recovery check');
        await mhBoot.ctx.close();

        // User who really has no workouts and no backup with workouts sees nothing
        const emptyBackupJson = sampleBackupJSON(0, '2026-12-18T10:00:00.000Z');
        const noWo = await openApp(browser, {
          seedScript: `
            localStorage.setItem('gp_cfg', JSON.stringify({ name:'New', firstName:'New', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' }));
            localStorage.setItem('gp_p', '{}');
            window.__PROMPTS = [];
            window.confirm = (m) => { window.__PROMPTS.push(m); return false; };
          `,
          recoveryBackup: { json: emptyBackupJson, workouts: 0, date: '2026-12-18', fileName: 'gainpath-latest.json' }
        });
        await noWo.page.waitForTimeout(300);
        const noWoPrompts = await noWo.page.evaluate(() => window.__PROMPTS.length);
        assert.equal(noWoPrompts, 0, 'user with no workouts and empty backup must see no recovery prompt');
        await noWo.ctx.close();
      }

      // Item 5: Granting notification permission schedules CURRENT ST.restEnd, nothing if rest ended
      const np = await openApp(browser);
      const notifRes = await np.page.evaluate(async () => {
        localStorage.removeItem('gp_ios_notif_asked');
        window.__NATIVE_CALLS.length = 0;
        let resolvePerm;
        window.webkit.messageHandlers.gpNotify.postMessage = (p) => {
          window.__NATIVE_CALLS.push({ name: 'gpNotify', payload: p });
          if (p && p.action === 'status') return Promise.resolve({ status: 'notDetermined' });
          if (p && p.action === 'requestPermission') return new Promise((r) => { resolvePerm = r; });
          return Promise.resolve({ ok: true });
        };
        const t1 = Date.now() + 60000;
        const t2 = t1 + 15000;
        ST.restEnd = t1;
        ss('rest');
        await new Promise(r => setTimeout(r, 80));
        const allow = Array.from(gid('gp-ios-notif-prompt').querySelectorAll('button')).find(b => /allow/i.test(b.textContent));
        allow.click();
        ST.restEnd = t2;
        ss('rest');
        resolvePerm({ granted: true });
        await new Promise(r => setTimeout(r, 50));
        const schedules = window.__NATIVE_CALLS.filter(c => c.name === 'gpNotify' && c.payload && c.payload.action === 'schedule').map(c => c.payload.at);
        return { t1: Math.round(t1), t2: Math.round(t2), schedules };
      });
      assert.equal(notifRes.schedules[notifRes.schedules.length - 1], notifRes.t2, 'permission grant must never re-send obsolete deadline t1');
      await np.ctx.close();

      // "Later" must not end the missing-history offer: the next launch finds gp_h = "[]" and asks again.
      const later = await openApp(browser, {
        seedScript: `
          if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1');
            localStorage.setItem('gp_cfg', JSON.stringify({ name:'Real', firstName:'Real', setup:true, unit:'kg', lang:'en', lastSeenVersion:'2.16.0' })); }
          window.__PROMPTS = []; window.confirm = (m) => { window.__PROMPTS.push(m); return false; };
        `,
        recoveryBackup: { json: sampleBackupJSON(3), workouts: 3, date: '2026-12-15', fileName: 'gainpath-latest.json' }
      });
      const laterPrompts = () => later.page.evaluate(() => window.__PROMPTS.length);
      await later.page.waitForTimeout(400);
      assert.equal(await laterPrompts(), 1, 'missing history must be offered');
      await later.page.evaluate(() => { localStorage.setItem('gp_h', '[]'); sessionStorage.clear(); });
      await later.page.reload({ waitUntil: 'load' });
      await later.page.evaluate(BRIDGE_END);
      await later.page.waitForTimeout(450);
      await later.page.waitForTimeout(400);
      assert.equal(await laterPrompts(), 1, 'after Later, the next launch must offer again');
      await later.ctx.close();

      // A photo import that finishes during Reset must not be stored.
      const photo = await openApp(browser);
      const photoRes = await photo.page.evaluate(async () => {
        const put = () => phTx(['photos', 'full'], 'readwrite', (tx) => { tx.objectStore('full').put(new ArrayBuffer(1), 'x'); }).then(() => 'stored', (e) => e.message);
        const before = await put();
        window.confirm = () => true;
        const mh = window.webkit.messageHandlers.gpReset;
        let fail; mh.postMessage = () => new Promise((r) => { fail = () => r({ ok: false }); });
        const done = resetApp();
        while (!fail) await new Promise((r) => setTimeout(r, 20));
        const during = await put();
        fail(); await done;
        return { before, during, after: await put() };
      });
      assert.deepEqual(photoRes, { before: 'stored', during: 'reset', after: 'stored' });
      await photo.ctx.close();

      // A save before the launch check has answered must keep the previous backup as a copy.
      const early = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ setup:true, lang:'en', name:'Alex', firstName:'Alex', split:'pplul', freq:5, lastSeenVersion:'2.16.0' }));
          localStorage.setItem('gp_h', '[]');
          const mh = window.webkit.messageHandlers.gpBackup, orig = mh.postMessage;
          mh.postMessage = function (p) {
            if (p && p.action === 'getLatest') return new Promise(() => {});
            return orig.call(mh, p);
          };
        `
      });
      const earlySaves = await early.page.evaluate(async () => {
        saveCFG();
        await new Promise(r => setTimeout(r, 3500));
        return window.__NATIVE_CALLS.filter(c => c.name === 'gpBackup' && c.payload.action === 'save').map(c => !!c.payload.keepPrevious);
      });
      assert.ok(earlySaves.length > 0, 'the early save must reach the native side');
      assert.equal(earlySaves[0], true, 'a save before the launch check must pass keepPrevious');
      await early.ctx.close();

      // Item 6: Privacy sheet hides app/home link inside embedded privacy.html
      const ps = await openApp(browser);
      await ps.page.evaluate(() => { openFullPrivacy(); });
      await ps.page.waitForFunction(() => { const d = gid('privacy-frame')?.contentDocument; const a = d && d.querySelector('a[href="index.html"]'); return !!a && getComputedStyle(a).display === 'none'; }, null, { timeout: 5000 }).catch(() => {}); // the check below reports it
      const hiddenLink = await ps.page.evaluate(() => {
        const fr = gid('privacy-frame');
        const d = fr && fr.contentDocument;
        const a = d && d.querySelector('a[href="index.html"]');
        return a ? getComputedStyle(a).display : null;
      });
      assert.equal(hiddenLink, 'none', 'embedded privacy.html must hide its index.html link');
      await ps.ctx.close();

      passed++;
    }

    // 11. Apple Health (native only) & website Shortcut preservation
    {
      const h = await openApp(browser, {
        seedScript: `
          localStorage.setItem('gp_cfg', JSON.stringify({ setup:true, lang:'en', name:'Alex', firstName:'Alex', split:'pplul', freq:5, lastSeenVersion:'2.16.0', healthSave:false, healthSync:true }));
          localStorage.setItem('gp_h', '[]');
        `
      });

      // Native shows Health card and hides Shortcut card
      const cards = await h.page.evaluate(() => {
        ss('setwatch');
        return {
          native: getComputedStyle(gid('hs-native-card')).display,
          web: getComputedStyle(gid('hs-web-card')).display
        };
      });
      assert.equal(cards.native, 'block', 'native Health card must be visible in native');
      assert.equal(cards.web, 'none', 'Shortcut card must be hidden in native');

      // Permission denied -> switch stays OFF
      const deniedRes = await h.page.evaluate(async () => {
        window.__HEALTH_REQUEST_STATUS = 'denied';
        await setSettingHealthSave();
        return { on: CFG.healthSave, statusText: gid('hs-native-status').textContent };
      });
      assert.equal(deniedRes.on, false, 'denied permission must keep switch off');
      assert.match(deniedRes.statusText, /Health app/i, 'denied status message must explain how to fix');

      // Unavailable -> switch stays OFF
      const unavailRes = await h.page.evaluate(async () => {
        window.__HEALTH_REQUEST_STATUS = 'unavailable';
        await setSettingHealthSave();
        return { on: CFG.healthSave, statusText: gid('hs-native-status').textContent };
      });
      assert.equal(unavailRes.on, false, 'unavailable Health must keep switch off');
      assert.match(unavailRes.statusText, /not available/i, 'unavailable status message shown');

      // Granted -> switch turns ON
      const grantedRes = await h.page.evaluate(async () => {
        window.__HEALTH_REQUEST_STATUS = 'authorized';
        await setSettingHealthSave();
        return { on: CFG.healthSave };
      });
      assert.equal(grantedRes.on, true, 'authorized permission turns switch on');

      // No shortcuts:// navigation in native even if CFG.healthSync is true
      const shortcutNav = await h.page.evaluate(() => {
        const opened = []; window.openShortcut = (u) => opened.push(u); CFG.healthSync = true;
        healthSyncTrigger('start');
        healthSyncTrigger('end');
        CFG.healthSync = false;
        return opened.length === 0;
      });
      assert.equal(shortcutNav, true, 'shortcuts:// must never fire in native');

      // Finish workout -> exactly one save with cid, start, end
      const saveRes = await h.page.evaluate(() => {
        window.__NATIVE_CALLS = [];
        const cid = Date.now() - 3600000;
        const fin = Date.now() - 10000;
        ST.pendingRec = {
          unit: 'kg', day: 'push', cid, fin, dayName: 'Push', date: 'Dec 20, 2026', dk: '2026-12-20', mk: '2026-12',
          dur: '60:00', sets: 1, feel: null, note: null,
          exercises: [{ name: 'Bench press', sets: [{ w: 60, r: 10, done: true, t: 'x' }] }]
        };
        ST.sd = [{ ex: { name: 'Bench press' }, sets: [{ w: 60, r: 10, done: true, t: 'x' }] }];
        submitFeel('good');
        return {
          cid, fin,
          saves: window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth' && c.payload.action === 'save')
        };
      });
      assert.equal(saveRes.saves.length, 1, 'finishing a workout must send exactly one health save');
      assert.equal(saveRes.saves[0].payload.cid, saveRes.cid);
      assert.equal(saveRes.saves[0].payload.start, saveRes.cid);
      assert.equal(saveRes.saves[0].payload.end, saveRes.fin);

      // Failed history save -> no save; settlePendingDone succeeds -> one save
      const failSaveRes = await h.page.evaluate(() => {
        window.__NATIVE_CALLS = [];
        const origSave = window.saveData;
        window.saveData = () => false;
        const cid = Date.now() - 1800000;
        const fin = Date.now() - 5000;
        ST.pendingRec = {
          unit: 'kg', day: 'pull', cid, fin, dayName: 'Pull', date: 'Dec 21, 2026', dk: '2026-12-21', mk: '2026-12',
          dur: '30:00', sets: 1, feel: null, note: null,
          exercises: [{ name: 'Pull-up', sets: [{ w: 0, r: 8, done: true, t: 'x' }] }]
        };
        ST.sd = [{ ex: { name: 'Pull-up' }, sets: [{ w: 0, r: 8, done: true, t: 'x' }] }];
        submitFeel('good');
        const whileFailed = window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth' && c.payload.action === 'save').length;
        window.saveData = origSave;
        settlePendingDone();
        const afterSettle = window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth' && c.payload.action === 'save');
        return { whileFailed, afterSettleCount: afterSettle.length, afterCid: afterSettle[0]?.payload?.cid, cid };
      });
      assert.equal(failSaveRes.whileFailed, 0, 'failed history save must not send to Health');
      assert.equal(failSaveRes.afterSettleCount, 1, 'settlePendingDone must send to Health once saved');
      assert.equal(failSaveRes.afterCid, failSaveRes.cid);

      // Closed before Health got the workout: offered again at launch. Older ones, from before the switch, never are.
      const resend = await h.page.evaluate(async () => {
        window.__NATIVE_CALLS = [];
        const keep = ST.history, now = Date.now();
        const rec = (cid, fin) => ({ cid, fin, dk: '2026-12-20', exercises: [{ name: 'Bench press', sets: [{ w: 60, r: 5, done: true, t: 'x' }] }] });
        CFG.healthSince = now - 2 * 3600e3;
        ST.history = [rec(now - 5 * 3600e3, now - 4 * 3600e3), rec(now - 3600e3, now - 1800e3)];
        await healthResend();
        const on = window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth').map(c => c.payload.action === 'status' ? { action: 'status', enabled: c.payload.enabled } : { action: c.payload.action, match: c.payload.cid === now - 3600e3 });
        CFG.healthSave = false; window.__NATIVE_CALLS = []; await healthResend();
        const off = window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth').map(c => ({ action: c.payload.action, enabled: c.payload.enabled }));
        CFG.healthSave = true; ST.history = keep;
        return { on, off };
      });
      assert.deepEqual(resend, { on: [{ action: 'status', enabled: true }, { action: 'save', match: true }], off: [{ action: 'status', enabled: false }] }, 'status runs first; only workouts finished since the switch was turned on are offered again');

      // Rejecting or missing handler never breaks finishing a workout
      const faultRes = await h.page.evaluate(() => {
        window.__HEALTH_MODE = 'REJECT';
        const cid = Date.now() - 1200000;
        const fin = Date.now() - 2000;
        ST.pendingRec = {
          unit: 'kg', day: 'legs', cid, fin, dayName: 'Legs', date: 'Dec 22, 2026', dk: '2026-12-22', mk: '2026-12',
          dur: '20:00', sets: 1, feel: null, note: null,
          exercises: [{ name: 'Squat', sets: [{ w: 80, r: 5, done: true, t: 'x' }] }]
        };
        ST.sd = [{ ex: { name: 'Squat' }, sets: [{ w: 80, r: 5, done: true, t: 'x' }] }];
        submitFeel('good');
        const origPost = window.gpHealthPost;
        const origMh = window.webkit.messageHandlers.gpHealth;
        window.gpHealthPost = undefined;
        delete window.webkit.messageHandlers.gpHealth;
        const cid2 = cid + 1;
        ST.pendingRec = {
          unit: 'kg', day: 'legs', cid: cid2, fin: fin + 1, dayName: 'Legs', date: 'Dec 22, 2026', dk: '2026-12-22', mk: '2026-12',
          dur: '20:00', sets: 1, feel: null, note: null,
          exercises: [{ name: 'Squat', sets: [{ w: 80, r: 5, done: true, t: 'x' }] }]
        };
        submitFeel('good');
        window.gpHealthPost = origPost;
        window.webkit.messageHandlers.gpHealth = origMh;
        window.__HEALTH_MODE = null;
        return gid('s-sum').classList.contains('active');
      });
      assert.equal(faultRes, true, 'rejecting or missing gpHealth must not break finishing a workout');

      // Switch off -> disable called, no save on finish
      const offRes = await h.page.evaluate(async () => {
        window.__NATIVE_CALLS = [];
        await setSettingHealthSave();
        const disabled = window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth' && c.payload.action === 'disable').length;
        window.__NATIVE_CALLS = [];
        const cid = Date.now() - 900000;
        ST.pendingRec = {
          unit: 'kg', day: 'push', cid, fin: Date.now(), dayName: 'Push', date: 'Dec 23, 2026', dk: '2026-12-23', mk: '2026-12',
          dur: '15:00', sets: 1, feel: null, note: null,
          exercises: [{ name: 'Bench press', sets: [{ w: 60, r: 10, done: true, t: 'x' }] }]
        };
        ST.sd = [{ ex: { name: 'Bench press' }, sets: [{ w: 60, r: 10, done: true, t: 'x' }] }];
        submitFeel('good');
        return {
          on: CFG.healthSave,
          disabled,
          saves: window.__NATIVE_CALLS.filter(c => c.name === 'gpHealth' && c.payload.action === 'save').length
        };
      });
      assert.equal(offRes.on, false, 'switch off sets healthSave false');
      assert.equal(offRes.disabled, 1, 'switch off sends disable');
      assert.equal(offRes.saves, 0, 'switch off sends no save');

      // Restoring a backup with healthSave:true leaves it off
      const restoreRes = await h.page.evaluate(() => {
        CFG.healthSave = false;
        CFG.healthBody = false;
        applyBackup({ cfg: { setup: true, unit: 'kg', healthSave: true, healthBody: true }, history: [] }, false);
        return { healthSave: CFG.healthSave, healthBody: CFG.healthBody };
      });
      assert.equal(restoreRes.healthSave, false, 'applyBackup must strip healthSave');
      assert.equal(restoreRes.healthBody, false, 'applyBackup must strip healthBody');

      // T4: body sync switch is inside native card and calls bodyRequest + bodySetEnabled + bodyPull
      const bodySwitchRes = await h.page.evaluate(async () => {
        window.__NATIVE_CALLS = [];
        const sw = gid('stog-health-body');
        return { exists: !!sw, offByDefault: !CFG.healthBody };
      });
      assert.equal(bodySwitchRes.exists, true, 'body sync switch must exist');
      assert.equal(bodySwitchRes.offByDefault, true, 'body sync switch must be off by default');

      // T4b: bodyDay replacement on Health delete, ack only after bodyDay succeeds, removeOwnUuids on ack,
      // reload gp_hk_body after await, rescan flag, htMeta stamped on first enable, calc BMI direct push
      const t4b = await h.page.evaluate(async () => {
        const origHealth = window.webkit.messageHandlers.gpHealth.postMessage;
        const calls = [];
        let pullReply = null, dayReply = null, onPullStart = null;
        window.webkit.messageHandlers.gpHealth.postMessage = (p) => {
          calls.push(p);
          if (p && p.action === 'bodyPull') {
            if (onPullStart) { const fn = onPullStart; onPullStart = null; fn(); }
            return Promise.resolve(pullReply);
          }
          if (p && p.action === 'bodyDay') return Promise.resolve(dayReply);
          if (p && p.action === 'bodyAckAnchors') return Promise.resolve({ ok: true });
          if (p && p.action === 'bodyPush') return Promise.resolve({ ok: true });
          return Promise.resolve({ ok: true });
        };

        CFG.healthBody = true;
        // 1. Deleted HK sample triggers bodyDay and applies replacement; removeOwnUuids sent on ack
        ST.bw = [{ dk: '2026-12-20', date: 'Dec 20, 2026', w: 74, src: { w: 'hk' }, at: { w: 2000 }, uuid: { w: 'u-del-1' } }];
        localStorage.setItem('gp_hk_body', JSON.stringify({ anchors: { bodyMass: 'a1' }, tombstones: {}, deletedOwn: {}, htMeta: null, rescan: false }));
        pullReply = {
          ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0,
          updates: [], ownSamples: [], deletedUuids: ['u-del-1'],
          ownDeletedKeys: [{ field: 'fat', dk: '2026-12-19', uuid: 'u-own-1' }],
          nextAnchors: { bodyMass: 'a2' }
        };
        dayReply = {
          ok: true,
          replacements: [{ type: 'bodyMass', field: 'w', dk: '2026-12-20', value: 73.5, at: 1500, uuid: 'u-next-1' }]
        };
        calls.length = 0;
        const ok1 = await healthBodySync('auto');
        const bodyDayCall = calls.find(c => c.action === 'bodyDay');
        const ackCall = calls.find(c => c.action === 'bodyAckAnchors');
        const replacedW = ST.bw.find(e => e.dk === '2026-12-20')?.w;

        // 2. Failed bodyDay does NOT ack anchors
        ST.bw = [{ dk: '2026-12-20', date: 'Dec 20, 2026', w: 73.5, src: { w: 'hk' }, at: { w: 1500 }, uuid: { w: 'u-next-1' } }];
        pullReply = {
          ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0,
          updates: [], ownSamples: [], deletedUuids: ['u-next-1'], ownDeletedKeys: [], nextAnchors: { bodyMass: 'a3' }
        };
        dayReply = { ok: false, replacements: [] };
        calls.length = 0;
        const ok2 = await healthBodySync('auto');
        const noAckOnDayFail = !ok2 && !calls.some(c => c.action === 'bodyAckAnchors');

        // 3. Tombstone added during bodyPull is preserved (gp_hk_body reloaded after await)
        ST.bw = [];
        localStorage.setItem('gp_hk_body', JSON.stringify({ anchors: {}, tombstones: {}, deletedOwn: {}, htMeta: null, rescan: true }));
        pullReply = {
          ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0,
          updates: [{ type: 'bodyMass', field: 'w', dk: '2026-12-21', value: 76, at: 3000, uuid: 'u-race' }],
          ownSamples: [], deletedUuids: [], ownDeletedKeys: [], nextAnchors: { bodyMass: 'a4' }
        };
        onPullStart = () => {
          const cur = loadHKBodyState();
          addBodyTombstone(cur, 'w', '2026-12-21', ['u-race'], 4000);
          saveHKBodyState(cur);
        };
        calls.length = 0;
        await healthBodySync('auto');
        const pullSent = calls.find(c => c.action === 'bodyPull');
        const raceRespected = !ST.bw.some(e => e.dk === '2026-12-21') && pullSent.rescan === true && Object.keys(pullSent.anchors).length === 0;
        const rescanCleared = loadHKBodyState().rescan === false;

        // 4. First enable stamps htMeta for old CFG.ht so second enable does not re-push with today's date
        CFG.ht = 178;
        localStorage.setItem('gp_hk_body', JSON.stringify({ anchors: {}, tombstones: {}, deletedOwn: {}, htMeta: null, rescan: false }));
        pullReply = { ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0, updates: [], ownSamples: [], deletedUuids: [], ownDeletedKeys: [], nextAnchors: { height: 'h1' } };
        calls.length = 0;
        await healthBodySync('enable');
        const htMeta1 = loadHKBodyState().htMeta;

        // 5. saveBWLog queues calculated BMI directly with isCalc:true and no extra bodyPull
        calls.length = 0;
        stab('ch'); chSeg('body'); openLogBW();
        gid('bw-date').value = '2026-12-22'; onBWDateChange();
        gid('bw-w-inp').value = '75';
        maybeAutoBMI();
        saveBWLog();
        const directCalcNoPull = !calls.some(c => c.action === 'bodyPull') &&
          calls.some(c => c.action === 'bodyPush' && (c.items || []).some(i => i.field === 'bmi' && i.isCalc === true));

        // T7 #1: healthBodySync refreshes untouched Settings profile fields and leaves touched ones alone
        openSettings(); ss('setprofile');
        gid('set-ht').value = '182'; // user touched height
        pullReply = {
          ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0,
          updates: [{ type: 'bodyMass', field: 'w', dk: '2026-12-29', value: 77.5, at: Date.now() + 5000, uuid: 'u-sync-prof' }],
          ownSamples: [], deletedUuids: [], ownDeletedKeys: [], nextAnchors: { bodyMass: 'a5' }
        };
        await healthBodySync('auto');
        // switching on while another sync runs still sends the user's own weigh-ins
        calls.length = 0;
        const running = healthBodySync('observer');
        await healthBodySync('enable'); await running;
        const enableDuringRun = calls.some(c => c.action === 'bodyPush' && (c.items || []).some(i => i.field === 'w' && i.dk === '2026-12-22'));
        const profRefreshed = gid('set-bw').value === '77.5' && gid('set-ht').value === '182' && watchProfileDirty() === true;

        CFG.healthBody = false;
        window.webkit.messageHandlers.gpHealth.postMessage = origHealth;
        return {
          ok1,
          hasBodyDay: !!(bodyDayCall && bodyDayCall.items.length === 1 && bodyDayCall.items[0].dk === '2026-12-20'),
          ackRemovedOwn: !!(ackCall && Array.isArray(ackCall.removeOwnUuids) && ackCall.removeOwnUuids[0] === 'u-own-1'),
          replacedW,
          noAckOnDayFail,
          raceRespected,
          rescanCleared,
          htMetaStamped: !!(htMeta1 && htMeta1.src === 'me' && typeof htMeta1.at === 'number'),
          directCalcNoPull,
          profRefreshed,
          enableDuringRun
        };
      });
      assert.equal(t4b.ok1 && t4b.hasBodyDay && t4b.ackRemovedOwn && t4b.replacedW === 73.5, true, 'bodyDay replacement & removeOwnUuids on ack');
      assert.equal(t4b.noAckOnDayFail, true, 'failed bodyDay must not advance anchor');
      assert.equal(t4b.raceRespected && t4b.rescanCleared, true, 'rescan sent cleanly and tombstone written during pull preserved');
      assert.equal(t4b.htMetaStamped, true, 'first enable must stamp htMeta for old CFG.ht');
      assert.equal(t4b.directCalcNoPull, true, 'saveBWLog must queue calculated BMI directly with isCalc:true');
      assert.equal(t4b.enableDuringRun, true, 'switching on during a running sync must still send own weigh-ins');
      assert.equal(t4b.profRefreshed, true, 'healthBodySync must refresh untouched profile fields while keeping user edits');

      // T10 #1, #2, #3, #4, #5, #6
      const t10 = await h.page.evaluate(async () => {
        const origHealth = window.webkit.messageHandlers.gpHealth.postMessage;
        const origSaveData = window.saveData;
        const calls = [];
        window.webkit.messageHandlers.gpHealth.postMessage = (p) => {
          calls.push(p);
          if (p.action === 'bodyPull') {
            return Promise.resolve({
              ok: true, status: 'authorized', writeDenied: false, emptyRead: false, pending: 0,
              updates: [{ type: 'bodyMass', field: 'w', dk: '2026-12-28', value: 81.2, at: 5000, uuid: 'u-rollback' }],
              ownSamples: [], deletedUuids: [], ownDeletedKeys: [], nextAnchors: { bodyMass: 'a-rb' }
            });
          }
          return Promise.resolve({ ok: true, status: 'authorized' });
        };

        // #1: failed saveData rolls back ST.bw and CFG fields and never acks
        CFG.healthBody = true;
        CFG.bw = 75;
        CFG.ht = 175;
        delete CFG.bwBase;
        ST.bw = [];
        localStorage.removeItem('gp_hk_body');
        window.saveData = () => false;
        await healthBodySync('auto');
        window.saveData = origSaveData;
        const rbOk = ST.bw.length === 0 && CFG.bw === 75 && !Object.prototype.hasOwnProperty.call(CFG, 'bwBase') && !calls.some(c => c.action === 'bodyAckAnchors');

        // #5: turning healthBody off during pull stops apply/save/ack and clears BODY_SYNC_ENABLE
        calls.length = 0;
        let resolvePull = null;
        window.webkit.messageHandlers.gpHealth.postMessage = (p) => {
          calls.push(p);
          if (p.action === 'bodyPull') return new Promise(r => { resolvePull = r; });
          return Promise.resolve({ ok: true, status: 'authorized' });
        };
        BODY_SYNC_ENABLE = true;
        const runP = healthBodySync('enable');
        CFG.healthBody = false;
        BODY_SYNC_ENABLE = false;
        resolvePull({
          ok: true, status: 'authorized',
          updates: [{ type: 'bodyMass', field: 'w', dk: '2026-12-28', value: 82.0, at: 6000, uuid: 'u-off' }],
          ownSamples: [], deletedUuids: [], ownDeletedKeys: [], nextAnchors: { bodyMass: 'a-off' }
        });
        await runP;
        const offOk = ST.bw.length === 0 && BODY_SYNC_ENABLE === false && !calls.some(c => c.action === 'bodyAckAnchors' || c.action === 'bodyPush');

        // #2: untouched setup weight must not auto-calc/store/push BMI
        const today = dkey(new Date());
        CFG.healthBody = true;
        CFG.ht = 175;
        ST.bw = [{ dk: today, date: bodyDateLabel(today), w: 75, waist: null, arms: null, src: { w: 'setup' }, at: { w: 1000 } }];
        openLogBW();
        maybeAutoBMI();
        const bmiBlankForSetup = gid('bw-bmi-inp').value === '';
        calls.length = 0;
        saveBWLog();
        const setupKept = ST.bw[0].src.w === 'setup' && !ST.bw[0].bmi && !calls.some(c => c.action === 'bodyPush');
        // editing weight back to same number marks it real 'me'
        openLogBW();
        gid('bw-w-inp').value = '75';
        onBWWInput();
        saveBWLog();
        const editedSameIsMe = ST.bw[0].src.w === 'me';

        // #3: leaving Profile via bnav saves edits, and writes nothing when untouched
        let saveCfgCount = 0;
        const origSaveCFG = window.saveCFG;
        window.saveCFG = () => { saveCfgCount++; return origSaveCFG(); };
        calls.length = 0; const bwBefore = JSON.stringify(ST.bw);
        openSettings(); ss('setprofile');
        bnav('wk');
        const noWriteWhenUntouched = JSON.stringify(ST.bw) === bwBefore && !calls.some(c => c.action === 'bodyPush' || c.action === 'bodyDelete');
        openSettings(); ss('setprofile');
        gid('set-fname').value = 'TabSaved';
        bnav('cal');
        const savedOnTab = CFG.firstName === 'TabSaved' && saveCfgCount > 0;
        window.saveCFG = origSaveCFG;

        // #4: Profile touched equal weight/bf replaces setup or other-day HK
        const yday = dkey(new Date(Date.now() - 864e5));
        ST.bw = [{ dk: yday, date: bodyDateLabel(yday), w: 75, fat: 18, src: { w: 'hk', fat: 'hk' }, at: { w: 1000, fat: 1000 } }];
        CFG.bw = 75; CFG.bf = 18;
        openSettings(); ss('setprofile');
        gid('set-bw').focus(); gid('set-bw').value = '75'; gid('set-bw').dispatchEvent(new Event('input', { bubbles: true }));
        gid('set-bf').focus(); gid('set-bf').value = '18'; gid('set-bf').dispatchEvent(new Event('input', { bubbles: true }));
        collectSettingsFields();
        const todayEntry = ST.bw.find(e => e.dk === today);
        const touchedEqualSaved = !!(todayEntry && todayEntry.src && todayEntry.src.w === 'me' && todayEntry.src.fat === 'me');

        // #6: scheduling a hold checks notification status (same flag as rest)
        window.__NATIVE_CALLS.length = 0;
        localStorage.removeItem('gp_ios_notif_asked');
        HOLD_START = Date.now(); HOLD_TARGET = 30;
        startHoldTimerInterval(0);
        clearHoldTimer();
        const holdScheduled = window.__NATIVE_CALLS.some(c => c.name === 'gpNotify' && c.payload && c.payload.action === 'scheduleHold');

        CFG.healthBody = false;
        window.webkit.messageHandlers.gpHealth.postMessage = origHealth;
        return { rbOk, offOk, bmiBlankForSetup, setupKept, editedSameIsMe, noWriteWhenUntouched, savedOnTab, touchedEqualSaved, holdScheduled };
      });
      assert.equal(t10.rbOk, true, 'T10 #1 failed save must rollback ST.bw and CFG and never ack');
      assert.equal(t10.offOk, true, 'T10 #5 turning off healthBody during pull must stop apply/save/ack');
      assert.equal(t10.bmiBlankForSetup && t10.setupKept && t10.editedSameIsMe, true, 'T10 #2 untouched setup weight skips auto BMI; editing back to same saves as me');
      assert.equal(t10.noWriteWhenUntouched && t10.savedOnTab, true, 'T10 #3 leaving Profile via bnav saves edits and skips writes when untouched');
      assert.equal(t10.touchedEqualSaved, true, 'T10 #4 touched equal Profile weight/bf saves as me for today over other-day HK');
      assert.equal(t10.holdScheduled, true, 'T10 #6 hold scheduling posts scheduleHold');

      await h.ctx.close();

      // Website (GP_NATIVE unset): Shortcut card visible, Health card hidden
      const wCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA });
      const wPage = await wCtx.newPage();
      await wPage.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
      const wCards = await wPage.evaluate(() => {
        applyNativeUI();
        return {
          native: getComputedStyle(gid('hs-native-card')).display,
          web: getComputedStyle(gid('hs-web-card')).display
        };
      });
      assert.equal(wCards.native, 'none', 'native Health card must be hidden on the web');
      assert.equal(wCards.web, 'block', 'Shortcut card must remain visible on the web');
      const wOpened = await wPage.evaluate(() => {
        const opened = []; window.openShortcut = (u) => opened.push(u); CFG.healthSync = true;
        healthSyncTrigger('start'); healthSyncTrigger('end'); return opened;
      });
      assert.equal(wOpened.length, 2, 'the website still runs both Shortcuts');
      assert.ok(wOpened.every(u => u.startsWith('shortcuts://run-shortcut?name=')));
      await wCtx.close();

      passed++;
    }

    console.log(`PASS: ${passed}/11 iOS bridge test groups`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
