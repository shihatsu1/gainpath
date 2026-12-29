// GainPath Apple Watch companion bridge tests (Chromium + WebKit, port 8761).
// Run: npm run test:watch
// Export Swift fixtures: UPDATE_FIXTURES=1 npm run test:watch
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from './lib/browsers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 8761;
const UPDATE_FIXTURES = process.env.UPDATE_FIXTURES === '1';
const FIXTURE_PATH = path.join(ROOT, 'scripts/fixtures/watch-flow.json');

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

function makeNativeStub({ native = true, watchOn = true, healthSave = true } = {}) {
  return `
    window.GP_NATIVE = ${JSON.stringify(native)};
    window.__WATCH_CALLS = [];
    window.__WATCH_QUEUE = [];
    window.__WATCH_ACKED = [];
    window.__WATCH_STATES = [];
    window.__WATCH_EVENTS = [];
    window.__HEALTH_CALLS = [];
    window.__CONFIRMS = 0;
    window.__ALERTS = 0;
    window.__ORIG_CONFIRM = window.confirm;
    window.__ORIG_ALERT = window.alert;
    window.confirm = () => { window.__CONFIRMS++; return false; };
    window.alert = () => { window.__ALERTS++; };
    if (window.GP_NATIVE) {
      window.webkit = {
        messageHandlers: {
          gpWatch: {
            postMessage(p) {
              window.__WATCH_CALLS.push(p);
              if (p && p.action === 'state') {
                window.__WATCH_STATES.push(p.state);
                return Promise.resolve({ ok: true });
              }
              if (p && p.action === 'start') {
                window.__WATCH_EVENTS.push(p);
                return Promise.resolve({ ok: true });
              }
              if (p && p.action === 'ended') {
                window.__WATCH_EVENTS.push(p);
                return Promise.resolve({ ok: true });
              }
              if (p && p.action === 'status') {
                return Promise.resolve({ supported: true, paired: true, installed: true });
              }
              if (p && p.action === 'pull') {
                return Promise.resolve({ cmds: window.__WATCH_QUEUE.slice() });
              }
              if (p && p.action === 'done') {
                const ids = (p.ids || []);
                window.__WATCH_ACKED.push(...ids);
                const idSet = new Set(ids);
                window.__WATCH_QUEUE = window.__WATCH_QUEUE.filter(c => !idSet.has(c.id));
                return Promise.resolve({ ok: true });
              }
              return Promise.resolve({ ok: true });
            }
          },
          gpHealth: {
            postMessage(p) {
              window.__HEALTH_CALLS.push(p);
              if (p && p.action === 'status') return Promise.resolve({ status: 'authorized', pending: 0, lastError: null });
              if (p && p.action === 'metrics') {
                return Promise.resolve(window.__HEALTH_METRICS || { kcal: null, hrAvg: null, hrMax: null });
              }
              return Promise.resolve({ ok: true });
            }
          }
        }
      };
    }
    const baseCfg = {
      name: 'Test', firstName: 'Test', lastName: '', sex: 'male', bw: 75,
      unit: 'kg', exp: 'intermediate', split: 'ppl', freq: 3, setup: true,
      lang: 'en', warmup: false, prefSets: 2, prefReps: 8, prefRest: 90,
      setStyle: 'straight', startingWeights: 'ai',
      watchOn: ${JSON.stringify(watchOn)},
      healthSave: ${JSON.stringify(healthSave)},
      healthSince: 1,
      lastSeenVersion: '2.16.0'
    };
    if (!localStorage.getItem('gp_cfg')) {
      localStorage.setItem('gp_cfg', JSON.stringify(baseCfg));
    }
    localStorage.setItem('gp_ios_warn_dismissed', new Date().toISOString());
    localStorage.setItem('gp_a2hs_dismissed', 'true');
  `;
}

async function openApp(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.addInitScript(makeNativeStub(opts));
  if (opts.seedScript) await page.addInitScript(opts.seedScript);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForTimeout(450);
  return { ctx, page };
}

function makeFixtureEx(name, extra = {}) {
  return { name, mg: 'chest', equip: 'barbell', baseW: 60, ...extra };
}

async function captureFlowFixtures(browser) {
  const fixtures = {};
  const specs = [
    {
      key: 'normal',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60 }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'warmup',
      cfg: { warmup: true, wuSteps: 1, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60, doWU: true })]
    },
    {
      key: 'superset',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'superset_drop',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'pyramid',
      cfg: { warmup: false, prefSets: 3, prefReps: 10, setStyle: 'pyramid' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    }
  ];

  for (const sp of specs) {
    const { ctx, page } = await openApp(browser);
    const steps = await page.evaluate(async (spec) => {
      Object.assign(CFG, spec.cfg);
      saveCFG();
      startDay('push', spec.ex);
      const src = 'fix-src';
      let n = 0;
      const out = [];
      const baseAt = Date.now();
      const send = async (cmd) => {
        const before = watchState();
        const full = { id: 'fix-' + spec.key + '-' + (++n), src, n, wid: ST.wid, at: baseAt + n * 1000, unit: CFG.unit, ...cmd };
        window.__WATCH_QUEUE.push(full);
        await window.gpWatchWake();
        const after = ST.day ? watchState() : null;
        out.push({ state: before, command: full, stateAfter: after });
      };
      const items = ST.sd.slice();
      if (spec.key === 'pyramid') {
        const it = items[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w + 5, r: it.sets[0].r });
        await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: it.sets[1].w, r: it.sets[1].r });
        await send({ kind: 'skip', ref: it.sets[1].u });
        await send({ kind: 'log', item: it.u, set: it.sets[2].u, w: it.sets[2].w, r: it.sets[2].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'superset_drop') {
        // Trigger a drop set on A's first work set (iPhone's behaviour is the rule).
        addDropSet(0);
        const [a, b] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: a.sets[1].w, r: a.sets[1].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[1].u });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[0].u });
        await send({ kind: 'log', item: a.u, set: a.sets[2].u, w: a.sets[2].w, r: a.sets[2].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[2].u });
        await send({ kind: 'log', item: b.u, set: b.sets[1].u, w: b.sets[1].w, r: b.sets[1].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        await send({ kind: 'rate', item: b.u, feel: 'good' });
      } else {
        for (const it of items) {
          for (const s of it.sets) {
            await send({ kind: 'log', item: it.u, set: s.u, w: s.w, r: s.r });
            if (ST.restEnd) await send({ kind: 'skip', ref: s.u });
          }
          await send({ kind: 'rate', item: it.u, feel: 'good' });
        }
      }
      await send({ kind: 'finish', feel: 'good' });
      return out;
    }, sp);
    fixtures[sp.key] = steps;
    await ctx.close();
  }
  return fixtures;
}

async function runEngine(engineName, launcher) {
  const browser = await launcher.launch();
  let passed = 0;
  try {
    // 1. Inert when watchOn is false or not native
    {
      for (const cfg of [{ native: false, watchOn: true }, { native: true, watchOn: false }]) {
        const { ctx, page } = await openApp(browser, cfg);
        const calls = await page.evaluate(async () => {
          startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
          saveInProgress();
          window.__WATCH_QUEUE.push({ id: 'inert-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: ST.sd[0].u, set: ST.sd[0].sets[0].u, w: 60, r: 8 });
          await window.gpWatchWake();
          await new Promise(r => setTimeout(r, 220));
          return {
            watchCalls: window.__WATCH_CALLS.length,
            done: ST.sd[0].sets[0].done
          };
        });
        assert.equal(calls.watchCalls, 0, `${engineName}: must be inert when native=${cfg.native} watchOn=${cfg.watchOn}`);
        assert.equal(calls.done, false, `${engineName}: must not apply commands when inert`);
        await ctx.close();
      }
      passed++;
    }

    // 2. Full workout via commands only + kcal + no wid/u in history + no confirm/alert
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const wid = ST.wid;
        const src = 'w1';
        let n = 0;
        const t0 = Date.now();
        const pushCmd = async (c) => {
          window.__WATCH_QUEUE.push({ id: 'c-' + (++n), src, n, wid, at: t0 + n * 5000, unit: 'kg', ...c });
          await window.gpWatchWake();
        };
        for (const it of ST.sd.slice()) {
          for (const s of it.sets) {
            await pushCmd({ kind: 'log', item: it.u, set: s.u, w: s.w, r: s.r });
            await pushCmd({ kind: 'skip', ref: s.u });
          }
          await pushCmd({ kind: 'rate', item: it.u, feel: 'good' });
        }
        await pushCmd({ kind: 'finish', feel: 'good', kcal: 245.5 });
        const hist = ST.history[ST.history.length - 1];
        const healthSave = window.__HEALTH_CALLS.find(c => c.action === 'save');
        const hasWidOrU = JSON.stringify(hist).includes('"wid"') || JSON.stringify(hist).includes('"u"');
        return {
          day: ST.day,
          histLen: ST.history.length,
          setsDone: hist ? hist.sets : 0,
          feel: hist ? hist.feel : null,
          hasWidOrU,
          healthHasKcal: !!(healthSave && 'kcal' in healthSave),
          histHasKcal: !!(hist && 'kcal' in hist),
          ended: window.__WATCH_EVENTS.some(e => e.action === 'ended' && e.wid === wid && e.how === 'saved'),
          confirms: window.__CONFIRMS,
          alerts: window.__ALERTS
        };
      });
      assert.equal(res.day, null, `${engineName}: workout should be finished`);
      assert.equal(res.histLen, 1, `${engineName}: one history record saved`);
      assert.equal(res.setsDone, 4, `${engineName}: all 4 sets logged`);
      assert.equal(res.feel, 'good', `${engineName}: overall feel recorded`);
      assert.equal(res.hasWidOrU, false, `${engineName}: history must not contain wid or u`);
      assert.equal(res.healthHasKcal, false, `${engineName}: kcal must not be in gpHealth save payload`);
      assert.equal(res.histHasKcal, false, `${engineName}: kcal must not be in history`);
      assert.equal(res.ended, true, `${engineName}: ended:saved posted`);
      assert.equal(res.confirms, 0, `${engineName}: confirm() never called`);
      assert.equal(res.alerts, 0, `${engineName}: alert() never called`);
      await ctx.close();
      passed++;
    }

    // 3. Repeated id/n (dup), repeated log with new id (never un-logs), old wid (stale), unknown set (gone)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const wid = ST.wid, it = ST.sd[0], s0 = it.sets[0];
        const t = Date.now();
        // First log
        window.__WATCH_QUEUE.push({ id: 'd1', src: 's1', n: 1, wid, at: t, unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 });
        await window.gpWatchWake();
        // Repeated n<=done.n
        window.__WATCH_QUEUE.push({ id: 'd2', src: 's1', n: 1, wid, at: t + 100, unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 });
        await window.gpWatchWake();
        const stillDoneAfterDup = ST.sd[0].sets[0].done;
        // Repeated log with NEW id and higher n must NOT un-log
        window.__WATCH_QUEUE.push({ id: 'd3', src: 's1', n: 2, wid, at: t + 200, unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 });
        await window.gpWatchWake();
        const stillDoneAfterNewId = ST.sd[0].sets[0].done;
        // Old wid -> stale
        const staleRes = watchApply({ id: 'd4', src: 's1', n: 3, wid: 'old-wid', at: t + 300, unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 });
        // Unknown set -> gone
        const goneRes = watchApply({ id: 'd5', src: 's1', n: 4, wid, at: t + 400, unit: 'kg', kind: 'log', item: it.u, set: 'no-such-set', w: 60, r: 8 });
        return { stillDoneAfterDup, stillDoneAfterNewId, staleRes, goneRes };
      });
      assert.equal(res.stillDoneAfterDup, true);
      assert.equal(res.stillDoneAfterNewId, true, `${engineName}: duplicate log with new id must never un-log`);
      assert.equal(res.staleRes, 'stale');
      assert.equal(res.goneRes, 'gone');
      await ctx.close();
      passed++;
    }

    // 4. Set deleted and set added between commands
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        const delU = it.sets[1].u;
        delSet(1);
        addWorkSet();
        const addedSet = it.sets[it.sets.length - 1];
        const goneRes = watchApply({ id: 'x1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: delU, w: 60, r: 8 });
        const okRes = watchApply({ id: 'x2', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: addedSet.u, w: 60, r: 8 });
        const uniqueU = new Set(it.sets.map(s => s.u)).size === it.sets.length;
        return { goneRes, okRes, addedDone: addedSet.done, uniqueU };
      });
      assert.equal(res.goneRes, 'gone');
      assert.equal(res.okRes, 'ok');
      assert.equal(res.addedDone, true);
      assert.equal(res.uniqueU, true, `${engineName}: every set must have a unique u`);
      await ctx.close();
      passed++;
    }

    // 5. Pause & resume between commands + finish from yesterday keeps yesterday's date
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        ST.es = 120;
        ST.t0 = Date.now() - 120000;
        toggleWoPause();
        toggleWoPause();
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        yest.setHours(14, 0, 0, 0);
        const yestDk = dkey(yest);
        ST.t0 = yest.getTime() - 600000;
        ST.paused = false;
        window.__WATCH_QUEUE.push({ id: 'y1', src: 's', n: 1, wid: ST.wid, at: yest.getTime(), unit: 'kg', kind: 'finish', feel: 'hard', kcal: 100 });
        await window.gpWatchWake();
        const rec = ST.history[ST.history.length - 1];
        return { recDk: rec.dk, yestDk, dur: rec.dur };
      });
      assert.equal(res.recDk, res.yestDk, `${engineName}: finish from yesterday must keep yesterday's dk`);
      assert.equal(res.dur, '10:00', `${engineName}: dur must be computed from finish at`);
      await ctx.close();
      passed++;
    }

    // 6. Late log whose rest is over, +15 tapped before rest ended, late skip does not end newer rest
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0], s0 = it.sets[0], s1 = it.sets[1];
        const oldAt = Date.now() - 120000;
        // Log set 0 two minutes ago, and +15 tapped 30s after set 0 (before 90s rest ended), delivered now
        window.__WATCH_QUEUE.push(
          { id: 'r1', src: 's', n: 1, wid: ST.wid, at: oldAt, unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 },
          { id: 'r2', src: 's', n: 2, wid: ST.wid, at: oldAt + 30000, unit: 'kg', kind: 'add', ref: s0.u, secs: 15 }
        );
        await window.gpWatchWake();
        const restAfterLate = ST.restEnd;
        const totalAfterAdd = ST.restTotal;
        // Start a fresh rest on set 1, then send a late skip referencing set 0
        window.__WATCH_QUEUE.push(
          { id: 'r3', src: 's', n: 3, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s1.u, w: 60, r: 8 },
          { id: 'r4', src: 's', n: 4, wid: ST.wid, at: Date.now() + 1000, unit: 'kg', kind: 'skip', ref: s0.u }
        );
        await window.gpWatchWake();
        return {
          restAfterLate,
          totalAfterAdd,
          newerRestStillRunning: !!ST.restEnd && ST.restInfo && ST.restInfo.setU === s1.u
        };
      });
      assert.equal(res.restAfterLate, null, `${engineName}: late rest already over must be ended`);
      assert.equal(res.totalAfterAdd, 105, `${engineName}: +15 tapped before rest ended must extend restTotal`);
      assert.equal(res.newerRestStillRunning, true, `${engineName}: late skip must not end a newer rest`);
      await ctx.close();
      passed++;
    }

    // 7. Superset order
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const [a, b] = ST.sd;
        const t = Date.now();
        watchApply({ id: 'ss1', src: 's', n: 1, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: a.u, set: a.sets[0].u, w: 60, r: 8 });
        const afterA0 = { exi: ST.exi, rest: !!ST.restEnd };
        watchApply({ id: 'ss2', src: 's', n: 2, wid: ST.wid, at: t + 1000, unit: 'kg', kind: 'log', item: b.u, set: b.sets[0].u, w: 12, r: 8 });
        const afterB0 = { exi: ST.exi, rest: !!ST.restEnd, ssReturn: ST.restInfo ? ST.restInfo.ssReturn : null };
        return { afterA0, afterB0 };
      });
      assert.deepEqual(res.afterA0, { exi: 1, rest: false }, `${engineName}: superset goes to B with no rest`);
      assert.deepEqual(res.afterB0, { exi: 1, rest: true, ssReturn: 0 }, `${engineName}: after B, rest back to A`);
      await ctx.close();
      passed++;
    }

    // 8. pendingRec case (log and rate keep old fin, no navigation)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const fixedFin = Date.now() - 60000;
        finishWo(fixedFin);
        const it = ST.sd[0];
        const beforeFin = ST.pendingRec.fin;
        watchApply({ id: 'p1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 65, r: 9 });
        watchApply({ id: 'p2', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'rate', item: it.u, feel: 'hard' });
        return {
          scr: watchActiveScreen(),
          finUnchanged: ST.pendingRec.fin === beforeFin,
          setDone: ST.pendingRec.exercises[0].sets[0].done,
          exFeel: ST.pendingRec.exercises[0].exFeel
        };
      });
      assert.equal(res.scr, 'feel', `${engineName}: pendingRec must not navigate away`);
      assert.equal(res.finUnchanged, true, `${engineName}: pendingRec fin must stay unchanged`);
      assert.equal(res.setDone, true);
      assert.equal(res.exFeel, 'hard');
      await ctx.close();
      passed++;
    }

    // 9. Blocker returns later and keeps order; clearing blocker drains queue
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        openMidWorkoutEdit();
        window.__WATCH_QUEUE.push(
          { id: 'b1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 },
          { id: 'b2', src: 's', n: 2, wid: ST.wid, at: Date.now() + 1000, unit: 'kg', kind: 'skip', ref: it.sets[0].u }
        );
        await window.gpWatchWake();
        const whileBlocked = { done: it.sets[0].done, acked: window.__WATCH_ACKED.length, queueLen: window.__WATCH_QUEUE.length };
        closeDayEdit();
        await new Promise(r => setTimeout(r, 100));
        return { whileBlocked, afterUnblock: { done: ST.sd[0].sets[0].done, acked: window.__WATCH_ACKED.length, queueLen: window.__WATCH_QUEUE.length } };
      });
      assert.deepEqual(res.whileBlocked, { done: false, acked: 0, queueLen: 2 }, `${engineName}: blocker must leave queue untouched`);
      assert.equal(res.afterUnblock.done, true, `${engineName}: clearing blocker must drain queue`);
      assert.equal(res.afterUnblock.acked, 2);
      await ctx.close();
      passed++;
    }

    // 10. Failed gp_wip storage acknowledges nothing
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        const origLsSave = window.lsSave;
        window.lsSave = (k, v) => { if (k === 'gp_wip') throw new Error('quota'); return origLsSave(k, v); };
        window.__WATCH_QUEUE.push({ id: 'f1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 });
        await window.gpWatchWake();
        window.lsSave = origLsSave;
        return { acked: window.__WATCH_ACKED.length, queueLen: window.__WATCH_QUEUE.length };
      });
      assert.equal(res.acked, 0, `${engineName}: failed gp_wip write must acknowledge nothing`);
      assert.equal(res.queueLen, 1);
      await ctx.close();
      passed++;
    }

    // 11. Both gp_h and gp_done writes failing -> finish NOT acknowledged, ST.day kept
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const origLsSave = window.lsSave, origGpSet = window.gpSetItem;
        window.lsSave = (k, v) => { if (k === 'gp_h') throw new Error('full'); return origLsSave(k, v); };
        window.gpSetItem = (k, v) => { if (k === 'gp_done') throw new Error('full'); return origGpSet(k, v); };
        window.__WATCH_QUEUE.push({ id: 'fin-fail', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'finish', feel: 'good' });
        await window.gpWatchWake();
        window.lsSave = origLsSave; window.gpSetItem = origGpSet;
        return { dayKept: !!ST.day, acked: window.__WATCH_ACKED.length, histLen: ST.history.length };
      });
      assert.equal(res.dayKept, true, `${engineName}: failed finish must keep ST.day`);
      assert.equal(res.acked, 0, `${engineName}: failed finish must not acknowledge`);
      assert.equal(res.histLen, 0);
      await ctx.close();
      passed++;
    }

    // 12. Late log delivered after iPhone finished lands in history via gp_watch_last
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const wid = ST.wid, it = ST.sd[0], s0 = it.sets[0];
        finishWo();
        while (!ST.pendingRec) await new Promise((r) => setTimeout(r, 10)); // the iPhone finish first drains the watch queue
        submitFeel('good');
        window.__WATCH_QUEUE.push({ id: 'late-1', src: 's', n: 1, wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 62.5, r: 10 });
        await window.gpWatchWake();
        const rec = ST.history[ST.history.length - 1];
        return { done: rec.exercises[0].sets[0].done, w: rec.exercises[0].sets[0].w, r: rec.exercises[0].sets[0].r };
      });
      assert.deepEqual(res, { done: true, w: 62.5, r: 10 }, `${engineName}: late log must land in saved history`);
      await ctx.close();
      passed++;
    }

    // 13. kg/lb change between tap and delivery, pyramid ramp, manual setup
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        CFG.setStyle = 'pyramid'; CFG.prefSets = 3;
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        const firstW = it.sets[0].w;
        // Change first pyramid set weight via command
        watchApply({ id: 'pyr-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: firstW + 5, r: it.sets[0].r });
        const secondW = it.sets[1].w;
        // Convert phone to lbs while command was tapped in kg
        convertUnits('kg', 'lbs');
        const beforeLbs = it.sets[2].w;
        watchApply({ id: 'unit-1', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[2].u, w: 70, r: 6 });
        const afterLbs = it.sets[2].w;
        // Manual first weight -> setup:true
        CFG.startingWeights = 'manual';
        startDay('push', [{ name: 'Barbell overhead press', mg: 'shoulders', equip: 'barbell', baseW: 40 }]);
        const setupFlag = watchState().items[0].setup;
        return { firstW, secondW, beforeLbs, afterLbs, setupFlag };
      });
      assert.ok(res.secondW > res.firstW + 5, `${engineName}: changed first pyramid set must ramp later set`);
      assert.ok(Math.abs(res.afterLbs - Math.round(70 * 2.20462 * 10) / 10) < 0.2, `${engineName}: kg command delivered in lbs mode must convert`);
      assert.equal(res.setupFlag, true, `${engineName}: manual first weight must set setup:true`);
      await ctx.close();
      passed++;
    }

    // 14. Relaunch mid-workout preserves wid, watchDone, and u IDs
    {
      const { ctx, page } = await openApp(browser);
      const before = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        watchApply({ id: 'rl1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: ST.sd[0].u, set: ST.sd[0].sets[0].u, w: 60, r: 8 });
        saveInProgress();
        return { wid: ST.wid, watchDone: ST.watchDone, setU: ST.sd[0].sets[0].u };
      });
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(450);
      const after = await page.evaluate(() => ({ wid: ST.wid, watchDone: ST.watchDone, setU: ST.sd[0].sets[0].u, done: ST.sd[0].sets[0].done }));
      assert.deepEqual(after, { ...before, done: true }, `${engineName}: relaunch must preserve wid, watchDone and set u`);
      await ctx.close();
      passed++;
    }

    // 15. Simulated crash replay adds nothing twice
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0], cmd = { id: 'cr1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 };
        window.__WATCH_QUEUE.push(cmd);
        await window.gpWatchWake();
        // Simulate crash before ack reached watch: re-deliver same command
        window.__WATCH_QUEUE.push(cmd);
        await window.gpWatchWake();
        const doneCount = ST.sd[0].sets.filter(s => s.done).length;
        return { doneCount, firstDone: ST.sd[0].sets[0].done };
      });
      assert.equal(res.doneCount, 1);
      assert.equal(res.firstDone, true);
      await ctx.close();
      passed++;
    }

    // 16. State posted in the same gpWatchWake run without timers
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        window.__WATCH_STATES = [];
        const watchPushTimers = [];
        const origSetTimeout = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => {
          if (fn === window.watchPushNow || ms === 150) watchPushTimers.push(ms);
          return origSetTimeout(fn, ms, ...rest);
        };
        window.__WATCH_QUEUE.push({ id: 'sync-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 });
        await window.gpWatchWake();
        window.setTimeout = origSetTimeout;
        return {
          statesPosted: window.__WATCH_STATES.length,
          doneInState: window.__WATCH_STATES[0] && window.__WATCH_STATES[0].items[0].sets[0].done,
          watchPushTimers
        };
      });
      assert.ok(res.statesPosted >= 1, `${engineName}: State must be posted inside gpWatchWake`);
      assert.equal(res.doneInState, true, `${engineName}: posted State must reflect applied command`);
      assert.equal(res.watchPushTimers.length, 0, `${engineName}: gpWatchWake must not use timers to post State`);
      await ctx.close();
      passed++;
    }

    // 17. Throwing watchApply reports final gone after 3 failed runs and never blocks queue
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        const origApply = window.watchApply;
        window.watchApply = (cmd) => {
          if (cmd && cmd.id === 'boom-1') throw new Error('boom');
          return origApply(cmd);
        };
        window.__WATCH_QUEUE.push(
          { id: 'boom-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 },
          { id: 'after-boom', src: 's', n: 2, wid: ST.wid, at: Date.now() + 1000, unit: 'kg', kind: 'log', item: it.u, set: it.sets[1].u, w: 60, r: 8 }
        );
        await window.gpWatchWake();
        const after1 = { acked: window.__WATCH_ACKED.length, queueLen: window.__WATCH_QUEUE.length };
        await window.gpWatchWake();
        const after2 = { acked: window.__WATCH_ACKED.length, queueLen: window.__WATCH_QUEUE.length };
        await window.gpWatchWake();
        const after3 = { acked: window.__WATCH_ACKED.slice(), queueLen: window.__WATCH_QUEUE.length };
        await window.gpWatchWake();
        const after4 = { set1Done: ST.sd[0].sets[1].done, queueLen: window.__WATCH_QUEUE.length };
        window.watchApply = origApply;
        return { after1, after2, after3, after4 };
      });
      assert.equal(res.after1.acked, 0, `${engineName}: 1st throw must not ack`);
      assert.equal(res.after2.acked, 0, `${engineName}: 2nd throw must not ack`);
      assert.ok(res.after3.acked.includes('boom-1'), `${engineName}: 3rd throw must ack as gone`);
      assert.equal(res.after4.set1Done, true, `${engineName}: queue must continue after poisoned command`);
      await ctx.close();
      passed++;
    }

    // 18. Measured metrics shown live, hidden when null, absent from saved data & backup, refused permission
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        window.__HEALTH_METRICS = { kcal: 210, hrAvg: 112, hrMax: 148 };
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        dset(0);
        finishWo();
        while (!ST.pendingRec) await new Promise((r) => setTimeout(r, 10)); // the iPhone finish first drains the watch queue
        submitFeel('good');
        await new Promise(r => setTimeout(r, 80));
        const sumText = gid('su-metrics').textContent;
        const sumVisible = gid('su-metrics').style.display !== 'none';
        const bpStr = JSON.stringify(backupPayload());
        const histStr = localStorage.getItem('gp_h') || '';
        const cfgStr = localStorage.getItem('gp_cfg') || '';
        const hasMetricsStored = bpStr.includes('hrAvg') || bpStr.includes('hrMax') || bpStr.includes('gp_watch_last') || histStr.includes('hrAvg') || histStr.includes('kcal') || cfgStr.includes('hrAvg');
        // Now simulate refused / empty permission
        window.__HEALTH_METRICS = { kcal: null, hrAvg: null, hrMax: null };
        openSession(ST.history.length - 1);
        await new Promise(r => setTimeout(r, 80));
        const seHiddenWhenNull = gid('se-metrics').style.display === 'none' && gid('se-metrics').textContent === '';
        clearSumMetricsTimers();
        return { sumText, sumVisible, hasMetricsStored, seHiddenWhenNull };
      });
      assert.equal(res.sumVisible, true, `${engineName}: metrics line must show when Health returns numbers`);
      assert.ok(res.sumText.includes('112') && res.sumText.includes('148') && res.sumText.includes('210'), `${engineName}: unexpected metrics line: ${res.sumText}`);
      assert.equal(res.hasMetricsStored, false, `${engineName}: metrics and gp_watch_last must never be stored in saved data or backup`);
      assert.equal(res.seHiddenWhenNull, true, `${engineName}: metrics line must stay hidden when null / permission refused`);
      await ctx.close();
      passed++;
    }

    // 19. startDay resets stale session fields; submitFeel & cancel clear pendingRec
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        ST.pendingRec = { fake: true };
        ST.restInfo = { setU: 'old' };
        ST.restEnd = Date.now() + 99999;
        ST.restRated = true;
        ST.feelQueue = [1];
        ST.feelTarget = 1;
        ST.ssGroupEnd = 2;
        ST.plateIdx = 0;
        ST.pauses = [{ at: 1, ms: 2 }];
        ST.pausedAt = 123;
        ST.restExpired = { setU: 'x', end: 1, total: 90, isLastSet: false, ssReturn: null, exi: 0 };
        ST.rt = setInterval(() => {}, 10000);
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const afterStart = {
          pendingRec: ST.pendingRec, restInfo: ST.restInfo, restEnd: ST.restEnd,
          restRated: ST.restRated, feelQueueLen: ST.feelQueue.length, feelTarget: ST.feelTarget,
          ssGroupEnd: ST.ssGroupEnd, plateIdx: ST.plateIdx, pausesLen: ST.pauses.length,
          pausedAt: ST.pausedAt, restExpired: ST.restExpired, rt: ST.rt
        };
        finishWo(Date.now());
        submitFeel('good');
        const pendingAfterSubmit = ST.pendingRec;
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        ST.pendingRec = { fake: true };
        openMidWorkoutEdit();
        openCancelWorkoutSheet();
        doCancelWorkout();
        const pendingAfterCancel = ST.pendingRec;
        return { afterStart, pendingAfterSubmit, pendingAfterCancel };
      });
      assert.deepEqual(res.afterStart, {
        pendingRec: null, restInfo: null, restEnd: null, restRated: false,
        feelQueueLen: 0, feelTarget: null, ssGroupEnd: null, plateIdx: null,
        pausesLen: 0, pausedAt: null, restExpired: null, rt: null
      }, `${engineName}: startDay must reset stale workout fields`);
      assert.equal(res.pendingAfterSubmit, null, `${engineName}: submitFeel must clear pendingRec`);
      assert.equal(res.pendingAfterCancel, null, `${engineName}: cancel must clear pendingRec`);
      await ctx.close();
      passed++;
    }

    // 20. WATCH_READY gate + RESTORE_STUCK/LOAD_BAD never drain
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        WATCH_READY = false; WATCH_READY_WAIT = null; WATCH_READY_RESOLVE = null;
        window.__WATCH_QUEUE.push({ id: 'boot-q1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 });
        const p1 = window.gpWatchWake();
        const p2 = window.gpWatchWake();
        const samePromise = p1 === p2;
        const beforeReadyDone = it.sets[0].done;
        watchMarkReady();
        await p1;
        const afterReadyDone = ST.sd[0].sets[0].done;
        // LOAD_BAD prevents draining
        LOAD_BAD.gp_h = '{bad';
        window.__WATCH_QUEUE.push({ id: 'bad-q', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[1].u, w: 60, r: 8 });
        await window.gpWatchWake();
        const drainedWithLoadBad = ST.sd[0].sets[1].done;
        delete LOAD_BAD.gp_h;
        // RESTORE_STUCK prevents draining
        const prevStuck = RESTORE_STUCK;
        RESTORE_STUCK = true;
        await window.gpWatchWake();
        const drainedWithStuck = ST.sd[0].sets[1].done;
        RESTORE_STUCK = prevStuck;
        return { samePromise, beforeReadyDone, afterReadyDone, drainedWithLoadBad, drainedWithStuck };
      });
      assert.equal(res.samePromise, true, `${engineName}: wakes before ready must share one promise`);
      assert.equal(res.beforeReadyDone, false, `${engineName}: must not drain before WATCH_READY`);
      assert.equal(res.afterReadyDone, true, `${engineName}: must drain once WATCH_READY`);
      assert.equal(res.drainedWithLoadBad, false, `${engineName}: LOAD_BAD must never drain`);
      assert.equal(res.drainedWithStuck, false, `${engineName}: RESTORE_STUCK must never drain`);
      await ctx.close();
      passed++;
    }

    // 21. settlePendingDone clears matching gp_wip; gp_done clears gp_wip only if written
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        // Matching wid
        const cid1 = 1000;
        const done1 = { unit: 'kg', day: 'push', cid: cid1, wid: 'w-a', fin: 2000, dayName: 'Push', date: 'Dec 29, 2026', dk: '2026-12-29', mk: '2026-12', dur: '1:00', sets: 1, feel: 'good', note: null, exercises: [{ name: 'Barbell bench press', sets: [{ w: 60, r: 8, done: true, t: 'x' }] }] };
        localStorage.setItem('gp_done', JSON.stringify(done1));
        localStorage.setItem('gp_wip', JSON.stringify({ day: 'push', wid: 'w-a', exi: 0, sd: [{ ex: { name: 'Barbell bench press' }, sets: [] }] }));
        settlePendingDone();
        const wipClearedSameWid = localStorage.getItem('gp_wip') === null;
        // Different wid must NOT clear gp_wip
        const cid2 = 3000;
        const done2 = { ...done1, cid: cid2, wid: 'w-b' };
        localStorage.setItem('gp_done', JSON.stringify(done2));
        localStorage.setItem('gp_wip', JSON.stringify({ day: 'push', wid: 'w-other', exi: 0, sd: [{ ex: { name: 'Barbell bench press' }, sets: [] }] }));
        settlePendingDone();
        const wipKeptOtherWid = localStorage.getItem('gp_wip') !== null;
        // Fallback by cid for older record without wid
        const cid3 = 5000;
        const done3 = { ...done1, cid: cid3 };
        delete done3.wid;
        localStorage.setItem('gp_done', JSON.stringify(done3));
        localStorage.setItem('gp_wip', JSON.stringify({ day: 'push', exi: 0, pendingRec: { cid: cid3 }, sd: [{ ex: { name: 'Barbell bench press' }, sets: [] }] }));
        settlePendingDone();
        const wipClearedByCid = localStorage.getItem('gp_wip') === null;
        // submitFeel writes gp_done and clears gp_wip only when gp_done succeeds
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        finishWo(Date.now());
        const origLsSave = window.lsSave;
        window.lsSave = (k, v) => { if (k === 'gp_h') throw new Error('full'); return origLsSave(k, v); };
        submitFeel('good');
        const wipAfterGpDoneOk = localStorage.getItem('gp_wip') === null && localStorage.getItem('gp_done') !== null;
        window.lsSave = origLsSave;
        localStorage.removeItem('gp_done');
        return { wipClearedSameWid, wipKeptOtherWid, wipClearedByCid, wipAfterGpDoneOk };
      });
      assert.equal(res.wipClearedSameWid, true, `${engineName}: settlePendingDone must clear matching wid gp_wip`);
      assert.equal(res.wipKeptOtherWid, true, `${engineName}: settlePendingDone must keep different wid gp_wip`);
      assert.equal(res.wipClearedByCid, true, `${engineName}: settlePendingDone must clear older matching cid gp_wip`);
      assert.equal(res.wipAfterGpDoneOk, true, `${engineName}: submitFeel clears gp_wip when gp_done succeeds`);
      await ctx.close();
      passed++;
    }

    // 22. Editing a finished session blocks late log/rate with 'later' and wakes on close/save
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const wid = ST.wid, it = ST.sd[0], s0 = it.sets[0];
        finishWo(Date.now());
        submitFeel('good');
        const idx = ST.history.length - 1;
        openSession(idx);
        const lateCmd = { id: 'ed-1', src: 's', n: 1, wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 70, r: 9 };
        const whileOpen = watchApply(lateCmd);
        window.__WATCH_QUEUE.push(lateCmd);
        closeSession();
        await new Promise(r => setTimeout(r, 80));
        const afterCloseDone = ST.history[idx].exercises[0].sets[0].done;
        const afterCloseW = ST.history[idx].exercises[0].sets[0].w;
        // Also verify saveSessionEdit wakes for rate
        openSession(idx);
        const rateCmd = { id: 'ed-2', src: 's', n: 2, wid, at: Date.now(), unit: 'kg', kind: 'rate', item: it.u, feel: 'hard' };
        const rateWhileOpen = watchApply(rateCmd);
        window.__WATCH_QUEUE.push(rateCmd);
        saveSessionEdit();
        await new Promise(r => setTimeout(r, 80));
        const afterSaveFeel = ST.history[idx].exercises[0].exFeel;
        return { whileOpen, afterCloseDone, afterCloseW, rateWhileOpen, afterSaveFeel };
      });
      assert.equal(res.whileOpen, 'later');
      assert.equal(res.afterCloseDone, true);
      assert.equal(res.afterCloseW, 70);
      assert.equal(res.rateWhileOpen, 'later');
      assert.equal(res.afterSaveFeel, 'hard');
      await ctx.close();
      passed++;
    }

    // 23. restoreInProgress / watchSyncBoot with watchOn always posts State even with empty inbox
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        saveInProgress();
        window.__WATCH_STATES = [];
        window.__WATCH_QUEUE = [];
        watchSyncBoot();
        return { statesPosted: window.__WATCH_STATES.length, wid: window.__WATCH_STATES[0] && window.__WATCH_STATES[0].wid, stWid: ST.wid };
      });
      assert.ok(res.statesPosted >= 1, `${engineName}: watchSyncBoot with active workout must post State even with empty inbox`);
      assert.equal(res.wid, res.stWid);
      await ctx.close();
      passed++;
    }

    // 24. Failed gp_wip write posts no State until write succeeds
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        window.__WATCH_STATES = [];
        const origLsSave = window.lsSave;
        window.lsSave = (k, v) => { if (k === 'gp_wip') throw new Error('quota'); return origLsSave(k, v); };
        window.__WATCH_QUEUE.push({ id: 'nos-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 });
        await window.gpWatchWake();
        const statesWhileFailed = window.__WATCH_STATES.length;
        window.lsSave = origLsSave;
        await window.gpWatchWake();
        const statesAfterOk = window.__WATCH_STATES.length;
        return { statesWhileFailed, statesAfterOk };
      });
      assert.equal(res.statesWhileFailed, 0, `${engineName}: must post no State when gp_wip save failed`);
      assert.ok(res.statesAfterOk >= 1, `${engineName}: must post State once gp_wip save succeeds`);
      await ctx.close();
      passed++;
    }

    // 25. finishWo awaits drain when watchOn (stops if finish applied), synchronous when watchOn off
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        window.__WATCH_QUEUE.push({ id: 'wf-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'finish', feel: 'hard' });
        finishWo();
        const syncPendingWhileWatchOn = !!ST.pendingRec;
        await new Promise(r => setTimeout(r, 100));
        const histAfterDrain = ST.history.length;
        const feelAfterDrain = ST.history[0] && ST.history[0].feel;
        // watchOn off -> synchronous
        CFG.watchOn = false;
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        finishWo();
        const syncPendingWhenOff = !!ST.pendingRec;
        return { syncPendingWhileWatchOn, histAfterDrain, feelAfterDrain, syncPendingWhenOff };
      });
      assert.equal(res.syncPendingWhileWatchOn, false, `${engineName}: finishWo with watchOn must await drain`);
      assert.equal(res.histAfterDrain, 1, `${engineName}: watch finish applied during drain must stop phone finishWo`);
      assert.equal(res.feelAfterDrain, 'hard');
      assert.equal(res.syncPendingWhenOff, true, `${engineName}: finishWo with watchOn off must stay synchronous`);
      await ctx.close();
      passed++;
    }

    // 26. woElapsed(at): pause before, after, during, resumed (shared by buildRec & watchRedateRec)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        ST.t0 = 100000;
        ST.paused = false;
        ST.pausedAt = null;
        ST.pauses = [{ at: 100000 + 100000, ms: 50000 }]; // paused at +100s for 50s
        ST.t0 += 50000; // shifted as toggleWoPause does on resume
        const beforePause = woElapsed(100000 + 60000);   // 60s
        const duringPause = woElapsed(100000 + 120000);  // 100s
        const afterResume = woElapsed(100000 + 200000);  // 150s
        ST.paused = true;
        ST.pausedAt = 100000 + 250000; // paused again at active 200s
        const whilePaused = woElapsed(100000 + 300000);  // 200s
        const rec = {};
        watchRedateRec(rec, 100000 + 300000);
        return { beforePause, duringPause, afterResume, whilePaused, redatedDur: rec.dur };
      });
      assert.deepEqual(res, {
        beforePause: 60, duringPause: 100, afterResume: 150, whilePaused: 200, redatedDur: '3:20'
      }, `${engineName}: woElapsed must handle before/during/after/currently-paused`);
      await ctx.close();
      passed++;
    }

    // 27. add after rest naturally expired on iPhone
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0], s0 = it.sets[0];
        const end = Date.now() - 2000;
        ST.restEnd = end; ST.restTotal = 90;
        ST.restInfo = { si: 0, done: s0, next: it.sets[1], isLastSet: false, ssReturn: null, setU: s0.u };
        endRest(true);
        const savedExpired = !!ST.restExpired && ST.restExpired.setU === s0.u;
        // add with at <= end, newEnd in future -> re-opens rest
        watchApply({ id: 'ae-1', src: 's', n: 1, wid: ST.wid, at: end - 1000, unit: 'kg', kind: 'add', ref: s0.u, secs: 15 });
        const reopened = !!ST.restEnd && ST.restTotal === 105 && ST.restExpired === null;
        // skip clears expired and ignores later add
        ST.restEnd = null; ST.restInfo = null;
        ST.restExpired = { setU: s0.u, end: Date.now() - 1000, total: 90, isLastSet: false, ssReturn: null, exi: 0 };
        watchApply({ id: 'ae-2', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'skip', ref: s0.u });
        const clearedOnSkip = ST.restExpired === null;
        return { savedExpired, reopened, clearedOnSkip };
      });
      assert.equal(res.savedExpired, true, `${engineName}: natural rest expiry must record restExpired`);
      assert.equal(res.reopened, true, `${engineName}: add with at<=end must reopen rest if new end is in future`);
      assert.equal(res.clearedOnSkip, true, `${engineName}: skip must clear restExpired`);
      await ctx.close();
      passed++;
    }

    // 28. gone/dup log does not suppress normal rest transition
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0], s0 = it.sets[0];
        s0.done = true;
        ST.restEnd = Date.now() - 5000;
        ST.restInfo = { si: 0, done: s0, next: it.sets[1], isLastSet: false, ssReturn: null, setU: s0.u };
        ss('rest', true);
        const r = watchApply({ id: 'gd-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 60, r: 8 });
        return { r, restCleared: ST.restEnd === null, scr: watchActiveScreen() };
      });
      assert.equal(res.r, 'dup');
      assert.equal(res.restCleared, true, `${engineName}: dup log must advance expired rest normally`);
      assert.equal(res.scr, 'wo', `${engineName}: dup log must navigate back to wo when rest ended`);
      await ctx.close();
      passed++;
    }

    // 29. Bodyweight lifts apply signed, unit-converted weight on live, pendingRec, and late paths
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        CFG.unit = 'kg';
        startDay('push', [{ name: 'Pull-up', mg: 'back', equip: 'bodyweight', note: 'bodyweight', baseW: 0 }]);
        const it = ST.sd[0];
        // Live path: assisted -10 lbs -> ~ -4.5 kg
        watchApply({ id: 'bw-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'lbs', kind: 'log', item: it.u, set: it.sets[0].u, w: -10, r: 8 });
        const liveW = it.sets[0].w;
        // pendingRec path: added +20 lbs -> ~ +9.1 kg
        finishWo(Date.now());
        watchApply({ id: 'bw-2', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'lbs', kind: 'log', item: it.u, set: it.sets[1].u, w: 20, r: 6 });
        const pendingW = ST.pendingRec.exercises[0].sets[1].w;
        // Save and test late history path on a 3rd set
        const wid = ST.wid;
        it.sets.push({ t: 'x', w: 0, r: 8, done: false, u: newWatchId() });
        const s2u = it.sets[2].u;
        watchRebuildPending();
        submitFeel('good');
        watchApply({ id: 'bw-3', src: 's', n: 3, wid, at: Date.now(), unit: 'lbs', kind: 'log', item: it.u, set: s2u, w: -15, r: 5 });
        const lateW = ST.history[ST.history.length - 1].exercises[0].sets[2].w;
        return { liveW, pendingW, lateW };
      });
      assert.ok(Math.abs(res.liveW - (-4.5)) < 0.2, `${engineName}: live BW weight mismatch: ${res.liveW}`);
      assert.ok(Math.abs(res.pendingW - 9.1) < 0.2, `${engineName}: pendingRec BW weight mismatch: ${res.pendingW}`);
      assert.ok(Math.abs(res.lateW - (-6.8)) < 0.2, `${engineName}: late BW weight mismatch: ${res.lateW}`);
      await ctx.close();
      passed++;
    }

    // 30. setSettingWatchOn off posts block:"phone"; watchEnded posts even when watchOn off; turning on posts fresh State
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        window.__WATCH_STATES = [];
        window.__WATCH_EVENTS = [];
        await setSettingWatchOn(); // turns OFF
        const offState = window.__WATCH_STATES[window.__WATCH_STATES.length - 1];
        const blockWhileOff = offState && offState.block;
        watchEnded(ST.wid, 'cancelled');
        const endedPostedWhileOff = window.__WATCH_EVENTS.some(e => e.action === 'ended' && e.how === 'cancelled');
        window.__WATCH_STATES = [];
        await setSettingWatchOn(); // turns ON
        const freshPostedOnEnable = window.__WATCH_STATES.length >= 1 && window.__WATCH_STATES[0].block === null;
        return { blockWhileOff, endedPostedWhileOff, freshPostedOnEnable };
      });
      assert.equal(res.blockWhileOff, 'phone', `${engineName}: turning watchOn off must post final block:phone State`);
      assert.equal(res.endedPostedWhileOff, true, `${engineName}: watchEnded must post whenever native even if watchOn is off`);
      assert.equal(res.freshPostedOnEnable, true, `${engineName}: turning watchOn back on must post fresh State`);
      await ctx.close();
      passed++;
    }

    // 31. watchStrings().not_saved in en/ja/ko without exclamation marks + updated copy
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        const out = {};
        for (const lang of ['en', 'ja', 'ko']) {
          const d = STRINGS[lang];
          out[lang] = {
            notSaved: d.watch_not_saved,
            healthIntro: d.health_intro,
            privLocal: d.priv_local_b_native,
            watchNote: d.health_watch_note
          };
        }
        return { out, inWatchStrings: watchStrings().not_saved };
      });
      for (const lang of ['en', 'ja', 'ko']) {
        assert.ok(res.out[lang].notSaved && !/[!！]/.test(res.out[lang].notSaved), `${engineName}: ${lang} watch_not_saved invalid`);
      }
      assert.equal(res.inWatchStrings, 'Not saved. Try again.');
      await ctx.close();
      passed++;
    }

    // 32. gp_done keeps multiple parked workouts (single object, multiple array) and settles all safely
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        const mk = (cid, wid, w) => ({
          unit: 'kg', day: 'push', cid, wid, fin: cid + 60000, dayName: 'Push',
          date: 'Dec 29, 2026', dk: '2026-12-29', mk: '2026-12', dur: '1:00',
          sets: 1, feel: 'good', note: null,
          exercises: [{ name: 'Barbell bench press', sets: [{ w, r: 8, done: true, t: 'x' }] }]
        });
        localStorage.removeItem('gp_done');
        const r1 = mk(10001, 'wd-1', 60);
        const r2 = mk(10002, 'wd-2', 70);
        const r3 = mk(10003, 'wd-3', 80);
        // First park -> stored as a single object
        parkDoneRecord(r1);
        const rawOne = JSON.parse(localStorage.getItem('gp_done'));
        const singleIsObj = !Array.isArray(rawOne) && rawOne.cid === 10001;
        // Second park -> both kept as an array
        parkDoneRecord(r2);
        const rawTwo = JSON.parse(localStorage.getItem('gp_done'));
        const twoIsArr = Array.isArray(rawTwo) && rawTwo.length === 2;
        // Duplicate cid already in history is skipped
        ST.history.push(historyRecord(r3));
        parkDoneRecord(r3);
        // Failing saveData keeps gp_done intact
        const origSave = window.saveData;
        window.saveData = () => false;
        const failedSettle = settlePendingDone();
        const keptAfterFail = localStorage.getItem('gp_done') !== null;
        window.saveData = origSave;
        // Successful settle saves r1 & r2, skips duplicate r3, removes gp_done
        const okSettle = settlePendingDone();
        const clearedAfterOk = localStorage.getItem('gp_done') === null;
        const cids = ST.history.map(h => h.cid);
        return { singleIsObj, twoIsArr, failedSettle, keptAfterFail, okSettle, clearedAfterOk, histLen: ST.history.length, hasAll: [10001, 10002, 10003].every(c => cids.includes(c)) };
      });
      assert.equal(res.singleIsObj, true, `${engineName}: single parked gp_done must stay an object`);
      assert.equal(res.twoIsArr, true, `${engineName}: multiple parked gp_done must be an array`);
      assert.equal(res.failedSettle, false);
      assert.equal(res.keptAfterFail, true, `${engineName}: failed save must keep gp_done`);
      assert.equal(res.okSettle, true);
      assert.equal(res.clearedAfterOk, true);
      assert.equal(res.histLen, 3, `${engineName}: duplicate cid must be skipped`);
      assert.equal(res.hasAll, true);
      await ctx.close();
      passed++;
    }

    // 33. Parked finish keeps watchMap/watchItemMap; late log/rate returns later until settled; gp_watch_last keeps 3
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const wid = ST.wid, it = ST.sd[0], s0 = it.sets[0];
        finishWo(Date.now());
        // Fail history save so submitFeel parks into gp_done with watchMap
        const origLsSave = window.lsSave;
        window.lsSave = (k, v) => { if (k === 'gp_h') throw new Error('full'); return origLsSave(k, v); };
        submitFeel('good');
        window.lsSave = origLsSave;
        const parked = JSON.parse(localStorage.getItem('gp_done'));
        const hasMaps = !!(parked && parked.wid === wid && parked.watchMap && parked.watchMap[s0.u] && parked.watchItemMap && parked.watchItemMap[it.u]);
        // Late log and rate while parked return 'later'
        const lateLogWhileParked = watchApply({ id: 'pk-1', src: 's', n: 1, wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 67.5, r: 9 });
        const lateRateWhileParked = watchApply({ id: 'pk-2', src: 's', n: 2, wid, at: Date.now(), unit: 'kg', kind: 'rate', item: it.u, feel: 'hard' });
        // Now settle into history -> gp_watch_last gets map, late log/rate succeed
        settlePendingDone();
        const lateLogAfter = watchApply({ id: 'pk-1', src: 's', n: 1, wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: s0.u, w: 67.5, r: 9 });
        const lateRateAfter = watchApply({ id: 'pk-2', src: 's', n: 2, wid, at: Date.now(), unit: 'kg', kind: 'rate', item: it.u, feel: 'hard' });
        const rec = ST.history.find(h => h.cid === parked.cid);
        const histHasWatchMap = !!(rec && (rec.watchMap || rec.watchItemMap));
        // gp_watch_last keeps the last 3 finished workouts
        watchSaveLast({ wid: 'w-old', cid: 1, ended: 1, how: 'saved', map: {}, itemMap: {} });
        watchSaveLast({ wid: 'w-2', cid: 2, ended: 2, how: 'saved', map: {}, itemMap: {} });
        watchSaveLast({ wid: 'w-3', cid: 3, ended: 3, how: 'saved', map: {}, itemMap: {} });
        watchSaveLast({ wid: 'w-4', cid: 4, ended: 4, how: 'saved', map: {}, itemMap: {} });
        const list = watchReadLastList();
        return {
          hasMaps,
          lateLogWhileParked,
          lateRateWhileParked,
          lateLogAfter,
          lateRateAfter,
          recW: rec && rec.exercises[0].sets[0].w,
          recFeel: rec && rec.exercises[0].exFeel,
          histHasWatchMap,
          lastLen: list.length,
          lastWids: list.map(x => x.wid)
        };
      });
      assert.equal(res.hasMaps, true, `${engineName}: parked finish must keep watchMap and watchItemMap`);
      assert.equal(res.lateLogWhileParked, 'later');
      assert.equal(res.lateRateWhileParked, 'later');
      assert.equal(res.lateLogAfter, 'ok');
      assert.equal(res.lateRateAfter, 'ok');
      assert.equal(res.recW, 67.5);
      assert.equal(res.recFeel, 'hard');
      assert.equal(res.histHasWatchMap, false, `${engineName}: historyRecord must strip watchMap/watchItemMap`);
      assert.equal(res.lastLen, 3, `${engineName}: gp_watch_last must keep last 3 workouts`);
      assert.deepEqual(res.lastWids, ['w-2', 'w-3', 'w-4']);
      await ctx.close();
      passed++;
    }

    // 34. Late add on superset rest resolves ssReturn before mutating any timer value
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const end = Date.now() - 2000;
        ST.exi = 1;
        ST.restEnd = null;
        ST.restTotal = 90;
        ST.restInfo = null;
        // Missing ssReturn target -> must change NO timer values
        ST.restExpired = { setU: 'bad-ref', end, total: 90, isLastSet: false, ssReturn: 99, exi: 1 };
        watchApply({ id: 'ss-add-bad', src: 's', n: 1, wid: ST.wid, at: end - 500, unit: 'kg', kind: 'add', ref: 'bad-ref', secs: 15 });
        const untouchedOnBad = ST.restEnd === null && ST.restInfo === null && ST.restTotal === 90 && ST.restExpired !== null;
        // Valid ssReturn target -> reopens rest with next set from ssReturn item
        ST.restExpired = { setU: 'ok-ref', end, total: 90, isLastSet: false, ssReturn: 0, exi: 1 };
        watchApply({ id: 'ss-add-ok', src: 's', n: 2, wid: ST.wid, at: end - 500, unit: 'kg', kind: 'add', ref: 'ok-ref', secs: 15 });
        const nextIsFromA = !!(ST.restInfo && ST.restInfo.ssReturn === 0 && ST.restInfo.next && ST.restInfo.next.u === ST.sd[0].sets[0].u);
        return { untouchedOnBad, nextIsFromA, reopened: !!ST.restEnd && ST.restTotal === 105 };
      });
      assert.equal(res.untouchedOnBad, true, `${engineName}: failed ssReturn lookup must not mutate any timer value`);
      assert.equal(res.nextIsFromA, true, `${engineName}: reopened superset rest must take next set from ssReturn`);
      assert.equal(res.reopened, true);
      await ctx.close();
      passed++;
    }

    // 35. Turning watchOn off sends last durably saved done, never newer unsaved in-memory watchDone
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        ST.watchDone = { src: 's1', n: 1 };
        saveInProgress();
        // Now advance in-memory watchDone without saving to gp_wip
        ST.watchDone = { src: 's1', n: 5 };
        window.__WATCH_STATES = [];
        await setSettingWatchOn();
        const offState = window.__WATCH_STATES[window.__WATCH_STATES.length - 1];
        return { block: offState && offState.block, done: offState && offState.done };
      });
      assert.equal(res.block, 'phone');
      assert.deepEqual(res.done, { src: 's1', n: 1 }, `${engineName}: final off State must carry durably saved done`);
      await ctx.close();
      passed++;
    }

    // 36. Unparseable gp_wip saves gp_corrupt_gp_wip, blocks drain until startDay(), returns later for unknown wids
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        localStorage.removeItem('gp_wip');
        WIP_BAD = false;
        const missingOk = restoreInProgress() === false && WIP_BAD === false;
        // Now seed unparseable gp_wip
        localStorage.setItem('gp_wip', '{corrupt-json');
        const badRes = restoreInProgress();
        const copiedAtBoot = localStorage.getItem('gp_corrupt_gp_wip');
        const blocked = watchBlockedByBoot();
        const unknownWidRes = watchApply({ id: 'u1', src: 's', n: 1, wid: 'unknown-wid', at: Date.now(), unit: 'kg', kind: 'log', item: 'i', set: 'x', w: 60, r: 8 });
        // Starting a new workout clears WIP_BAD
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const clearedAfterStart = WIP_BAD === false;
        const corruptCopy = localStorage.getItem('gp_corrupt_gp_wip');
        return { missingOk, badRes, copiedAtBoot, corruptCopy, blocked, unknownWidRes, clearedAfterStart };
      });
      assert.equal(res.missingOk, true, `${engineName}: missing gp_wip must be normal`);
      assert.equal(res.badRes, false);
      assert.equal(res.copiedAtBoot, null, `${engineName}: nothing is written at launch`);
      assert.equal(res.corruptCopy, '{corrupt-json', `${engineName}: raw text must be kept before a new workout replaces it`);
      assert.equal(res.blocked, true, `${engineName}: corrupt gp_wip must block watch drain`);
      assert.equal(res.unknownWidRes, 'later', `${engineName}: unknown wid with corrupt gp_wip must answer later, not stale`);
      assert.equal(res.clearedAfterStart, true, `${engineName}: startDay must clear WIP_BAD`);
      await ctx.close();
      passed++;
    }

    // 37. ensureWatchIds runs inside saveInProgress when watchOn
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        ST.wid = null;
        delete ST.sd[0].u;
        delete ST.sd[0].sets[0].u;
        saveInProgress();
        const wip = JSON.parse(localStorage.getItem('gp_wip'));
        return {
          hasWid: !!wip.wid,
          hasItemU: !!(wip.sd && wip.sd[0] && wip.sd[0].u),
          hasSetU: !!(wip.sd && wip.sd[0] && wip.sd[0].sets && wip.sd[0].sets[0] && wip.sd[0].sets[0].u)
        };
      });
      assert.deepEqual(res, { hasWid: true, hasItemU: true, hasSetU: true }, `${engineName}: saveInProgress must ensureWatchIds before writing gp_wip`);
      await ctx.close();
      passed++;
    }

    // 38. Delayed BW and normal/pyramid logs on pendingRec spread weights like the live path
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        // Normal straight sets
        CFG.setStyle = 'straight'; CFG.prefSets = 2; CFG.unit = 'kg';
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const it = ST.sd[0];
        finishWo(Date.now());
        watchApply({ id: 'pr-n1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 65, r: 10 });
        const normSpread = { w1: ST.pendingRec.exercises[0].sets[1].w, r1: ST.pendingRec.exercises[0].sets[1].r };
        // Bodyweight sets
        startDay('push', [{ name: 'Pull-up', mg: 'back', equip: 'bodyweight', note: 'bodyweight', baseW: 0 }]);
        const bw = ST.sd[0];
        finishWo(Date.now());
        watchApply({ id: 'pr-bw1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: bw.u, set: bw.sets[0].u, w: -10, r: 6 });
        const bwSpread = { w1: ST.pendingRec.exercises[0].sets[1].w, r1: ST.pendingRec.exercises[0].sets[1].r };
        // Pyramid sets: first work set ramps later undone work sets, reps do not spread
        CFG.setStyle = 'pyramid'; CFG.prefSets = 3;
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const pyr = ST.sd[0];
        const origW0 = pyr.sets[0].w, origR1 = pyr.sets[1].r;
        finishWo(Date.now());
        watchApply({ id: 'pr-p1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: pyr.u, set: pyr.sets[0].u, w: origW0 + 5, r: 15 });
        const pyrW1 = ST.pendingRec.exercises[0].sets[1].w;
        const pyrR1 = ST.pendingRec.exercises[0].sets[1].r;
        return { normSpread, bwSpread, pyrRamped: pyrW1 > origW0 + 5, pyrRepsKept: pyrR1 === origR1 };
      });
      assert.deepEqual(res.normSpread, { w1: 65, r1: 10 }, `${engineName}: pendingRec normal log must spread w/r`);
      assert.deepEqual(res.bwSpread, { w1: -10, r1: 6 }, `${engineName}: pendingRec BW log must spread signed w/r`);
      assert.equal(res.pyrRamped, true, `${engineName}: pendingRec pyramid log must ramp later work sets`);
      assert.equal(res.pyrRepsKept, true, `${engineName}: pendingRec pyramid log must not spread reps`);
      await ctx.close();
      passed++;
    }

    if (UPDATE_FIXTURES && engineName === 'chromium') {
      const fixtures = await captureFlowFixtures(browser);
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, JSON.stringify(fixtures, null, 2) + '\n');
      console.log(`wrote fixtures -> ${FIXTURE_PATH}`);
    }

    console.log(`test:watch ${engineName}: ${passed} passed`);
  } finally {
    await browser.close();
  }
}

async function main() {
  const server = await startServer();
  try {
    await runEngine('chromium', chromium);
    await runEngine('webkit', webkit);
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
