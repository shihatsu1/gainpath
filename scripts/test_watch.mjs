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
    },
    {
      key: 'hold',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Forearm plank', { mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true })]
    },
    {
      key: 'hold_target',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Forearm plank', { mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true })]
    },
    {
      key: 'first_weight',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight', startingWeights: 'manual' },
      ex: [makeFixtureEx('Barbell overhead press', { mg: 'shoulders', equip: 'barbell', baseW: 40 })]
    },
    {
      key: 'first_weight_pyramid',
      cfg: { warmup: false, prefSets: 3, prefReps: 10, setStyle: 'pyramid', startingWeights: 'manual' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'first_weight_lbs_45',
      cfg: { unit: 'lbs', warmup: true, wuSteps: 1, prefSets: 2, prefReps: 8, setStyle: 'straight', startingWeights: 'manual' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 45, doWU: true })]
    },
    {
      key: 'first_weight_deload_pyramid',
      cfg: { unit: 'kg', warmup: false, prefSets: 3, prefReps: 10, setStyle: 'pyramid', startingWeights: 'manual', deloadActive: true, deloadDk: null },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'first_weight_machine_pyramid',
      cfg: { unit: 'kg', warmup: false, prefSets: 3, prefReps: 10, setStyle: 'pyramid', startingWeights: 'manual' },
      ex: [makeFixtureEx('Machine hack squat', { mg: 'quads', equip: 'machine', machine: true, baseW: 40 })]
    },
    {
      key: 'superset_hold',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Forearm plank', { mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true, linkNext: true }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'superset_3',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12, linkNext: true }),
        makeFixtureEx('Barbell squat', { mg: 'quads', equip: 'barbell', baseW: 80 }),
        makeFixtureEx('Barbell overhead press', { mg: 'shoulders', equip: 'barbell', baseW: 40 })
      ]
    },
    {
      key: 'superset_warm',
      cfg: { warmup: true, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, wu: true, linkNext: true }),
        makeFixtureEx('Barbell bent over row', { mg: 'back', equip: 'barbell', baseW: 60, wu: true }),
        makeFixtureEx('Barbell squat', { mg: 'quads', equip: 'barbell', baseW: 80, wu: true })
      ]
    },
    {
      key: 'circuit_warm_unequal',
      cfg: { warmup: true, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12, linkNext: true }),
        makeFixtureEx('Barbell bench press', { baseW: 60, wu: true, linkNext: true }),
        makeFixtureEx('Barbell bent over row', { mg: 'back', equip: 'barbell', baseW: 60, wu: true }),
        makeFixtureEx('Barbell squat', { mg: 'quads', equip: 'barbell', baseW: 80, wu: true })
      ]
    },
    {
      key: 'superset_unequal',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true, plannedSets: 3 }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12, plannedSets: 1 }),
        makeFixtureEx('Barbell squat', { mg: 'quads', equip: 'barbell', baseW: 80 })
      ]
    },
    {
      key: 'superset_last',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'jump_away_back',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60, linkNext: true, plannedSets: 1 }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12, plannedSets: 1 }),
        makeFixtureEx('Barbell squat', { mg: 'quads', equip: 'barbell', baseW: 80, plannedSets: 1 })
      ]
    },
    {
      key: 'delete_set',
      cfg: { warmup: false, prefSets: 3, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'unlog_set',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'out_of_order_log',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [
        makeFixtureEx('Barbell bench press', { baseW: 60 }),
        makeFixtureEx('Dumbbell curl', { mg: 'biceps', equip: 'dumbbell', baseW: 12 })
      ]
    },
    {
      key: 'late_add',
      cfg: { warmup: false, prefSets: 1, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'pause_resume',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
      ex: [makeFixtureEx('Barbell bench press', { baseW: 60 })]
    },
    {
      key: 'cancel',
      cfg: { warmup: false, prefSets: 2, prefReps: 8, setStyle: 'straight' },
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
      if (spec.key === 'first_weight_machine_pyramid') {
        ST.mw['Hack squat'] = 12.3;
        rebuildMachineItems('Hack squat');
        ST.mwCurrent = null; ST.mwQueue = [];
        ss('wo'); renderEx();
      }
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
      } else if (spec.key === 'hold') {
        const it = ST.sd[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: 0, r: 45 });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: 0, r: 60 });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'hold_target') {
        const it = ST.sd[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: 0, r: 50, tgt: 50 });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: 0, r: 30 });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'first_weight') {
        const it = ST.sd[0];
        const firstW = it.sets[0].w + 5;
        await send({ kind: 'first', item: it.u, w: firstW });
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: firstW, r: it.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: firstW, r: it.sets[1].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'first_weight_pyramid') {
        const it = ST.sd[0];
        const firstW = it.sets[0].w + 5;
        await send({ kind: 'first', item: it.u, w: firstW });
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: ST.sd[0].sets[0].w, r: ST.sd[0].sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: ST.sd[0].sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: ST.sd[0].sets[1].w, r: ST.sd[0].sets[1].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: ST.sd[0].sets[1].u });
        await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[2].u, w: ST.sd[0].sets[2].w, r: ST.sd[0].sets[2].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'first_weight_lbs_45') {
        const it = ST.sd[0];
        await send({ kind: 'first', item: it.u, w: 45 });
        for (const s of ST.sd[0].sets.slice()) {
          await send({ kind: 'log', item: it.u, set: s.u, w: s.w, r: s.r });
          if (ST.restEnd) await send({ kind: 'skip', ref: s.u });
        }
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'first_weight_deload_pyramid') {
        const it = ST.sd[0];
        const firstW = it.sets[0].w + 5;
        await send({ kind: 'first', item: it.u, w: firstW });
        await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[0].u, w: ST.sd[0].sets[0].w + 5, r: ST.sd[0].sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: ST.sd[0].sets[0].u });
        for (let q = 1; q < ST.sd[0].sets.length; q++) { // a deload day has fewer sets
          await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[q].u, w: ST.sd[0].sets[q].w, r: ST.sd[0].sets[q].r });
          if (ST.restEnd && q < ST.sd[0].sets.length - 1) await send({ kind: 'skip', ref: ST.sd[0].sets[q].u });
        }
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'first_weight_machine_pyramid') {
        const it = ST.sd[0];
        const firstW = it.sets[0].w;
        await send({ kind: 'first', item: it.u, w: firstW });
        const wi = watchState().items[0]; // the next weight the watch offers
        await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[0].u, w: +(wi.base + wi.opts.find(o => o + wi.base > firstW + 1e-6)).toFixed(1), r: ST.sd[0].sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: ST.sd[0].sets[0].u });
        await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[1].u, w: ST.sd[0].sets[1].w, r: ST.sd[0].sets[1].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: ST.sd[0].sets[1].u });
        await send({ kind: 'log', item: it.u, set: ST.sd[0].sets[2].u, w: ST.sd[0].sets[2].w, r: ST.sd[0].sets[2].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'superset_hold') {
        const [a, b] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: 0, r: 40 });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[0].u });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[0].u });
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: 0, r: 50 });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[1].u });
        await send({ kind: 'log', item: b.u, set: b.sets[1].u, w: b.sets[1].w, r: b.sets[1].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        await send({ kind: 'rate', item: b.u, feel: 'good' });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[1].u });
      } else if (spec.key === 'superset_3') {
        const [a, b, c, d] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: a.sets[0].w, r: a.sets[0].r });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        await send({ kind: 'log', item: c.u, set: c.sets[0].u, w: c.sets[0].w, r: c.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: c.sets[0].u });
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: a.sets[1].w, r: a.sets[1].r });
        await send({ kind: 'log', item: b.u, set: b.sets[1].u, w: b.sets[1].w, r: b.sets[1].r });
        await send({ kind: 'log', item: c.u, set: c.sets[1].u, w: c.sets[1].w, r: c.sets[1].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        await send({ kind: 'rate', item: b.u, feel: 'hard' });
        if (ST.restEnd) await send({ kind: 'skip', ref: c.sets[1].u });
        await send({ kind: 'rate', item: c.u, feel: 'easy' });
        for (const s of d.sets) {
          await send({ kind: 'log', item: d.u, set: s.u, w: s.w, r: s.r });
          if (ST.restEnd) await send({ kind: 'skip', ref: s.u });
        }
        await send({ kind: 'rate', item: d.u, feel: 'good' });
      } else if (spec.key === 'superset_warm' || spec.key === 'circuit_warm_unequal') {
        // Follow the app from set to set: log what it shows, skip each rest, rate at the end.
        if (spec.key === 'circuit_warm_unequal') { ST.sd[0].sets = ST.sd[0].sets.filter((x) => x.t !== 'w'); ST.sd[2].sets.splice(0, 0, { ...ST.sd[2].sets[0], u: ST.sd[2].u + '-extra' }); }
        const path = [], last = ST.sd.length - 1;
        for (let k = 0; k < 30 && ST.exi < last; k++) {
          const it = ST.sd[ST.exi], set = it.sets.find((x) => !x.done);
          if (!set) break;
          path.push(ST.exi + set.t);
          await send({ kind: 'log', item: it.u, set: set.u, w: set.w, r: set.r });
          if (ST.restEnd) {
            path.push('rest');
            const pend = pendingRatings(ST.exi).map((x) => x.u);
            for (const u of pend) await send({ kind: 'rate', item: u, feel: 'good' });
            await send({ kind: 'skip', ref: set.u });
          }
        }
        out.push({ path: path.join(' ') });
      } else if (spec.key === 'superset_unequal') {
        const [a, b, c] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: a.sets[0].w, r: a.sets[0].r });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[0].u });
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: a.sets[1].w, r: a.sets[1].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[1].u });
        await send({ kind: 'log', item: a.u, set: a.sets[2].u, w: a.sets[2].w, r: a.sets[2].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        await send({ kind: 'rate', item: b.u, feel: 'good' });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[2].u });
        for (const s of c.sets) {
          await send({ kind: 'log', item: c.u, set: s.u, w: s.w, r: s.r });
          if (ST.restEnd) await send({ kind: 'skip', ref: s.u });
        }
        await send({ kind: 'rate', item: c.u, feel: 'good' });
      } else if (spec.key === 'superset_last') {
        const [a, b] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: a.sets[0].w, r: a.sets[0].r });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[0].u });
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: a.sets[1].w, r: a.sets[1].r });
        await send({ kind: 'log', item: b.u, set: b.sets[1].u, w: b.sets[1].w, r: b.sets[1].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        await send({ kind: 'rate', item: b.u, feel: 'good' });
        if (ST.restEnd) await send({ kind: 'skip', ref: b.sets[1].u });
      } else if (spec.key === 'jump_away_back') {
        const [a, b, c] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: a.sets[0].w, r: a.sets[0].r });
        await send({ kind: 'log', item: b.u, set: b.sets[0].u, w: b.sets[0].w, r: b.sets[0].r });
        // Jump away from finished group A-B to C via Do it now (leaves A and B asked:true).
        openMidWorkoutEdit();
        ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Barbell squat');
        doExNow();
        // Return to B via prevEx: no pending ratings should reappear.
        prevEx();
        await send({ kind: 'log', item: c.u, set: c.sets[0].u, w: c.sets[0].w, r: c.sets[0].r });
        await send({ kind: 'rate', item: c.u, feel: 'good' });
      } else if (spec.key === 'delete_set') {
        const it = ST.sd[0];
        delSet(2);
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: it.sets[1].w, r: it.sets[1].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'unlog_set') {
        const it = ST.sd[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        // Un-log set 1 on phone, then log set 2 with a new weight/reps from watch -> spreads to set 1.
        dset(0);
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: it.sets[1].w + 5, r: it.sets[1].r + 2 });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[1].u });
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'out_of_order_log') {
        const [a, b] = ST.sd;
        await send({ kind: 'log', item: a.u, set: a.sets[1].u, w: a.sets[1].w, r: a.sets[1].r });
        if (ST.restEnd) await send({ kind: 'skip', ref: a.sets[1].u });
        await send({ kind: 'log', item: a.u, set: a.sets[0].u, w: a.sets[0].w, r: a.sets[0].r });
        await send({ kind: 'rate', item: a.u, feel: 'good' });
        for (const s of b.sets) {
          await send({ kind: 'log', item: b.u, set: s.u, w: s.w, r: s.r });
          if (ST.restEnd) await send({ kind: 'skip', ref: s.u });
        }
        await send({ kind: 'rate', item: b.u, feel: 'good' });
      } else if (spec.key === 'late_add') {
        const it = ST.sd[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'add', ref: it.sets[0].u, secs: 15 });
      } else if (spec.key === 'pause_resume') {
        const it = ST.sd[0];
        await send({ kind: 'pause' });
        await send({ kind: 'pause' });
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        await send({ kind: 'resume' });
        await send({ kind: 'resume' });
        if (ST.restEnd) await send({ kind: 'skip', ref: it.sets[0].u });
        await send({ kind: 'log', item: it.u, set: it.sets[1].u, w: it.sets[1].w, r: it.sets[1].r });
        await send({ kind: 'rate', item: it.u, feel: 'good' });
      } else if (spec.key === 'cancel') {
        const it = ST.sd[0];
        await send({ kind: 'log', item: it.u, set: it.sets[0].u, w: it.sets[0].w, r: it.sets[0].r });
        await send({ kind: 'cancel' });
        return out;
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
    const WARM_PATHS = { superset_warm: '0w 1w rest 0x 1x rest 0x 1x rest', circuit_warm_unequal: '0x 1w 2w rest 2w rest 1x 2x rest 0x 1x 2x rest' };
    if (WARM_PATHS[sp.key]) assert.equal(steps.splice(steps.findIndex((x) => x.path), 1)[0].path, WARM_PATHS[sp.key], `${sp.key}: every set in a group goes to the next exercise, warm-ups too`);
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

    // 7. Superset / circuit end rest (2 and 3 exercises, unequal sets, rate during/after rest, skip, last in workout, offline batch)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        CFG.prefRest = 90; CFG.prefSets = 2;
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        const [a, b, c] = ST.sd;
        const t = Date.now();
        watchApply({ id: 'ss1', src: 's', n: 1, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: a.u, set: a.sets[0].u, w: 60, r: 8 });
        const afterA0 = { exi: ST.exi, rest: !!ST.restEnd };
        watchApply({ id: 'ss2', src: 's', n: 2, wid: ST.wid, at: t + 1000, unit: 'kg', kind: 'log', item: b.u, set: b.sets[0].u, w: 12, r: 8 });
        const afterB0 = { exi: ST.exi, rest: !!ST.restEnd, ssReturn: ST.restInfo ? ST.restInfo.ssReturn : null, aU: a.u };
        watchApply({ id: 'ss3', src: 's', n: 3, wid: ST.wid, at: t + 100000, unit: 'kg', kind: 'log', item: a.u, set: a.sets[1].u, w: 60, r: 8 });
        watchApply({ id: 'ss4', src: 's', n: 4, wid: ST.wid, at: t + 101000, unit: 'kg', kind: 'log', item: b.u, set: b.sets[1].u, w: 12, r: 8 });
        const afterB1 = { rest: !!ST.restEnd, pending: pendingRatings(ST.exi).map(x => x.u), aU: a.u, bU: b.u };
        watchApply({ id: 'ss5', src: 's', n: 5, wid: ST.wid, at: t + 102000, unit: 'kg', kind: 'rate', item: a.u, feel: 'hard' });
        const afterRateA = { rest: !!ST.restEnd, feelA: a.exFeel, pending: pendingRatings(ST.exi).map(x => x.u), bU: b.u };
        // Skip rest with B unrated -> asks B on exfeel
        watchApply({ id: 'ss6', src: 's', n: 6, wid: ST.wid, at: t + 103000, unit: 'kg', kind: 'skip', ref: b.sets[1].u });
        const afterSkip = { scr: watchActiveScreen(), pending: pendingRatings(ST.exi).map(x => x.u), bU: b.u };
        watchApply({ id: 'ss7', src: 's', n: 7, wid: ST.wid, at: t + 104000, unit: 'kg', kind: 'rate', item: b.u, feel: 'good' });
        const afterRateB = { scr: watchActiveScreen(), exi: ST.exi, rest: !!ST.restEnd };

        // Group last in workout: offline batch
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const [x, y] = ST.sd;
        const bt = Date.now() - 200000;
        window.__WATCH_QUEUE.push(
          { id: 'ob1', src: 's', n: 1, wid: ST.wid, at: bt, unit: 'kg', kind: 'log', item: x.u, set: x.sets[0].u, w: 60, r: 8 },
          { id: 'ob2', src: 's', n: 2, wid: ST.wid, at: bt + 1000, unit: 'kg', kind: 'log', item: y.u, set: y.sets[0].u, w: 12, r: 8 },
          { id: 'ob3', src: 's', n: 3, wid: ST.wid, at: bt + 100000, unit: 'kg', kind: 'log', item: x.u, set: x.sets[1].u, w: 60, r: 8 },
          { id: 'ob4', src: 's', n: 4, wid: ST.wid, at: bt + 101000, unit: 'kg', kind: 'log', item: y.u, set: y.sets[1].u, w: 12, r: 8 },
          { id: 'ob5', src: 's', n: 5, wid: ST.wid, at: bt + 102000, unit: 'kg', kind: 'rate', item: x.u, feel: 'easy' },
          { id: 'ob6', src: 's', n: 6, wid: ST.wid, at: bt + 103000, unit: 'kg', kind: 'rate', item: y.u, feel: 'good' }
        );
        await window.gpWatchWake();
        const afterOffline = { scr: watchActiveScreen(), pending: !!ST.pendingRec, feelX: x.exFeel, feelY: y.exFeel };
        return { afterA0, afterB0, afterB1, afterRateA, afterSkip, afterRateB, afterOffline };
      });
      assert.deepEqual(res.afterA0, { exi: 1, rest: false }, `${engineName}: superset goes to B with no rest`);
      assert.deepEqual({ exi: res.afterB0.exi, rest: res.afterB0.rest, ssReturn: res.afterB0.ssReturn }, { exi: 1, rest: true, ssReturn: res.afterB0.aU }, `${engineName}: after B, rest back to A`);
      assert.deepEqual({ rest: res.afterB1.rest, pending: res.afterB1.pending }, { rest: true, pending: [res.afterB1.aU, res.afterB1.bU] }, `${engineName}: last set of superset starts rest with derived pendingRatings`);
      assert.deepEqual({ rest: res.afterRateA.rest, feelA: res.afterRateA.feelA, pending: res.afterRateA.pending }, { rest: true, feelA: 'hard', pending: [res.afterRateA.bU] }, `${engineName}: rating A during rest keeps rest and leaves B`);
      assert.deepEqual({ scr: res.afterSkip.scr, pending: res.afterSkip.pending }, { scr: 'exfeel', pending: [res.afterSkip.bU] }, `${engineName}: skipping rest asks unrated B on exfeel`);
      assert.deepEqual(res.afterRateB, { scr: 'wo', exi: 2, rest: false }, `${engineName}: rating B opens C`);
      assert.deepEqual(res.afterOffline, { scr: 'feel', pending: true, feelX: 'easy', feelY: 'good' }, `${engineName}: offline batch ending last group lands on overall feel`);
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
        ST.manualFeelId = 'old';
        ST.plateIdx = 0;
        ST.pauses = [{ at: 1, ms: 2 }];
        ST.pausedAt = 123;
        ST.restExpired = { setU: 'x', end: 1, total: 90, isLastSet: false, ssReturn: null, exi: 0 };
        ST.rt = setInterval(() => {}, 10000);
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const afterStart = {
          pendingRec: ST.pendingRec, restInfo: ST.restInfo, restEnd: ST.restEnd,
          restRated: ST.restRated, manualFeelId: ST.manualFeelId, plateIdx: ST.plateIdx, pausesLen: ST.pauses.length,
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
        manualFeelId: null, plateIdx: null,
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
        ST.restExpired = { setU: 'ok-ref', end, total: 90, isLastSet: false, ssReturn: ST.sd[0].u, exi: ST.sd[1].u };
        watchApply({ id: 'ss-add-ok', src: 's', n: 2, wid: ST.wid, at: end - 500, unit: 'kg', kind: 'add', ref: 'ok-ref', secs: 15 });
        const nextIsFromA = !!(ST.restInfo && ST.restInfo.ssReturn === ST.sd[0].u && ST.restInfo.next && ST.restInfo.next.u === ST.sd[0].sets[0].u);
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

    // 39. W2: holds (bodyweight + weighted, no spread, r<1 gone, late hold, rest from at)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        CFG.unit = 'kg'; CFG.prefSets = 2; CFG.prefRest = 90; CFG.warmup = false;
        ST.prs['Forearm plank'] = { w: 0, r: 55, date: 'Dec 20, 2026' };
        startDay('push', [
          { name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true },
          { name: 'Weighted plank', mg: 'core', equip: 'barbell', baseW: 10, holdSecs: true }
        ]);
        const st0 = watchState();
        const bwItem = st0.items[0], wItem = st0.items[1];
        const t = Date.now() - 10000;
        // r < 1 on hold -> gone
        const badHold = watchApply({ id: 'h-bad', src: 's', n: 1, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: bwItem.u, set: bwItem.sets[0].u, w: 0, r: 0 });
        // Valid BW hold log sets ONLY that set and starts rest from at
        const okHold = watchApply({ id: 'h-ok', src: 's', n: 2, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: bwItem.u, set: bwItem.sets[0].u, w: 0, r: 42 });
        const bwSet0R = ST.sd[0].sets[0].r, bwSet1R = ST.sd[0].sets[1].r;
        const restStartOk = ST.restEnd === t + 90000;
        // Weighted hold log: weight spreads, seconds do NOT spread
        watchApply({ id: 'h-w1', src: 's', n: 3, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: wItem.u, set: wItem.sets[0].u, w: 15, r: 35 });
        const wSet0 = { w: ST.sd[1].sets[0].w, r: ST.sd[1].sets[0].r };
        const wSet1 = { w: ST.sd[1].sets[1].w, r: ST.sd[1].sets[1].r };
        // Late hold log after finish lands in history
        const wid = ST.wid;
        const s1u = bwItem.sets[1].u;
        finishWo(Date.now());
        submitFeel('good');
        const lateBad = watchApply({ id: 'h-lb', src: 's', n: 4, wid, at: Date.now(), unit: 'kg', kind: 'log', item: bwItem.u, set: s1u, w: 0, r: 0 });
        const lateOk = watchApply({ id: 'h-lo', src: 's', n: 5, wid, at: Date.now(), unit: 'kg', kind: 'log', item: bwItem.u, set: s1u, w: 0, r: 70 });
        const rec = ST.history[ST.history.length - 1];
        return {
          v: st0.v,
          bwPhoneOnly: bwItem.phoneOnly,
          bwHold: bwItem.hold,
          bwBest: bwItem.best,
          bwOptsLen: bwItem.opts.length,
          wOptsLen: wItem.opts.length,
          badHold, okHold, bwSet0R, bwSet1R, restStartOk,
          wSet0, wSet1,
          lateBad, lateOk,
          lateDone: rec.exercises[0].sets[1].done,
          lateR: rec.exercises[0].sets[1].r
        };
      });
      assert.equal(res.v, 2, `${engineName}: protocol v must be 2`);
      assert.equal(res.bwPhoneOnly, false);
      assert.equal(res.bwHold, true);
      assert.equal(res.bwBest, 55);
      assert.equal(res.bwOptsLen, 0, `${engineName}: BW hold must keep empty opts`);
      assert.ok(res.wOptsLen > 0, `${engineName}: weighted hold must have opts`);
      assert.equal(res.badHold, 'gone');
      assert.equal(res.okHold, 'ok');
      assert.equal(res.bwSet0R, 42);
      assert.equal(res.bwSet1R, 0, `${engineName}: hold seconds must not spread to later set`);
      assert.equal(res.restStartOk, true, `${engineName}: hold rest must start from at`);
      assert.deepEqual(res.wSet0, { w: 15, r: 35 });
      assert.deepEqual(res.wSet1, { w: 15, r: 0 }, `${engineName}: weighted hold spreads weight only, not seconds`);
      assert.equal(res.lateBad, 'gone');
      assert.equal(res.lateOk, 'ok');
      assert.equal(res.lateDone, true);
      assert.equal(res.lateR, 70);
      await ctx.close();
      passed++;
    }

    // 40. W2: first weight (matches saveFSW, stable ids, delayed first+log, already answered, pyramid, lbs, payload size)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        CFG.startingWeights = 'manual'; CFG.unit = 'kg'; CFG.setStyle = 'straight'; CFG.prefSets = 2; CFG.warmup = false;
        // Compare first command against iPhone saveFSW
        startDay('push', [{ name: 'Barbell overhead press', mg: 'shoulders', equip: 'barbell', baseW: 40 }]);
        const fswBlock = watchBlock();
        const stA = watchState();
        const itA = stA.items[0];
        const stableId0 = itA.sets[0].u;
        const firstRes = watchApply({ id: 'fw-1', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'first', item: itA.u, w: 45 });
        const cmdSets = ST.sd[0].sets.map(s => [s.t, s.w, s.r, s.u]);
        // Phone equivalent
        startDay('push', [{ name: 'Barbell overhead press', mg: 'shoulders', equip: 'barbell', baseW: 40 }]);
        gid('fsw-inp').value = '45';
        saveFSW();
        const phoneSets = ST.sd[0].sets.map(s => [s.t, s.w, s.r]);
        // Already answered on iPhone with 50, then watch sends first(40) + log(40) -> first is dup, log kept
        const itB = ST.sd[0];
        const bDup = watchApply({ id: 'fw-dup', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'first', item: itB.u, w: 40 });
        const bLog = watchApply({ id: 'fw-log', src: 's', n: 3, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: itB.u, set: itB.sets[0].u, w: 40, r: 8 });
        const keptLog = { done: ST.sd[0].sets[0].done, w: ST.sd[0].sets[0].w, r: ST.sd[0].sets[0].r };
        // Delayed first + log delivered together in lbs -> kg conversion
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const itC = ST.sd[0];
        const cFirst = watchApply({ id: 'fw-c1', src: 's', n: 4, wid: ST.wid, at: Date.now() - 60000, unit: 'lbs', kind: 'first', item: itC.u, w: 135 });
        const cLog = watchApply({ id: 'fw-c2', src: 's', n: 5, wid: ST.wid, at: Date.now() - 59000, unit: 'lbs', kind: 'log', item: itC.u, set: itC.u + '-x1', w: 135, r: 8 });
        const convW = ST.sd[0].sets[0].w;
        // Pyramid first weight
        CFG.setStyle = 'pyramid'; CFG.prefSets = 3;
        startDay('push', [{ name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }]);
        const itD = ST.sd[0];
        const pyrFirst = watchState().items[0].first;
        watchApply({ id: 'fw-p', src: 's', n: 6, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'first', item: itD.u, w: 90 });
        const pyrSets = ST.sd[0].sets.map(s => [s.t, s.w, s.r]);
        // Payload size with 8 first-time exercises
        CFG.setStyle = 'pyramid'; CFG.prefSets = 4; CFG.warmup = true; CFG.wuSteps = 2;
        const eight = [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 },
          { name: 'Barbell deadlift', mg: 'back', equip: 'barbell', baseW: 100 },
          { name: 'Barbell overhead press', mg: 'shoulders', equip: 'barbell', baseW: 40 },
          { name: 'Barbell bent over row', mg: 'back', equip: 'barbell', baseW: 60 },
          { name: 'Barbell Romanian deadlift', mg: 'hamstrings', equip: 'barbell', baseW: 70 },
          { name: 'Barbell incline bench press', mg: 'chest', equip: 'barbell', baseW: 50 },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ];
        startDay('push', eight);
        const bigState = watchState();
        const bigLen = JSON.stringify(bigState).length;
        const allHaveDef = bigState.items.every(it => it.first && it.first.opts.includes(it.first.def));
        return {
          fswBlock,
          hasFirstObj: !!itA.first,
          stableId0,
          expectedId0: itA.u + '-x1',
          firstRes,
          cmdTuples: cmdSets.map(x => x.slice(0, 3)),
          cmdId0: cmdSets[0][3],
          phoneSets,
          bDup, bLog, keptLog,
          cFirst, cLog, convW,
          pyrFirstHasDef: !!(pyrFirst && pyrFirst.opts.includes(pyrFirst.def)),
          pyrSets,
          bigLen, allHaveDef
        };
      });
      assert.equal(res.fswBlock, null, `${engineName}: fsw screen must no longer block watch`);
      assert.equal(res.hasFirstObj, true);
      assert.equal(res.stableId0, res.expectedId0, `${engineName}: newWorkoutItem must use stable set ids`);
      assert.equal(res.firstRes, 'ok');
      assert.deepEqual(res.cmdTuples, res.phoneSets, `${engineName}: first command must match saveFSW`);
      assert.equal(res.cmdId0, res.expectedId0, `${engineName}: first command must keep stable set ids`);
      assert.equal(res.bDup, 'dup');
      assert.equal(res.bLog, 'ok');
      assert.deepEqual(res.keptLog, { done: true, w: 40, r: 8 });
      assert.equal(res.cFirst, 'ok');
      assert.equal(res.cLog, 'ok');
      assert.ok(Math.abs(res.convW - 61.2) < 0.2, `${engineName}: lbs->kg first+log conversion mismatch: ${res.convW}`);
      assert.equal(res.pyrFirstHasDef, true);
      assert.ok(res.pyrSets.length === 3 && res.pyrSets[1][1] > res.pyrSets[0][1], `${engineName}: pyramid first weight must ramp`);
      assert.ok(res.bigLen <= 45000, `${engineName}: 8-exercise first state exceeded 45000: ${res.bigLen}`);
      assert.equal(res.allHaveDef, true, `${engineName}: trimmed first.opts must keep def`);
      await ctx.close();
      passed++;
    }

    // 41. W2: machine empty weight (mw not blocking, ask list, current/queued/skip/dup, saveData fail -> later, lbs)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        CFG.unit = 'kg'; CFG.startingWeights = 'ai'; ST.mw = {};
        startDay('push', [
          { name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 },
          { name: 'Smith machine bench press', mg: 'chest', equip: 'machine', machine: true, baseW: 20 }
        ]);
        const mwBlock = watchBlock();
        const st0 = watchState();
        const askKeys = st0.ask.map(a => a.k);
        // Queued (not current) answered while mw screen shows hack squat -> no navigation
        const qRes = watchApply({ id: 'b-q', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'lbs', kind: 'base', k: 'Smith machine', w: 45 });
        const scrAfterQueued = watchActiveScreen();
        const smithKg = ST.mw['Smith machine'];
        // Already known -> dup
        const dupRes = watchApply({ id: 'b-dup', src: 's', n: 2, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'base', k: 'Smith machine', w: 10 });
        // Failed saveData -> later and nothing half-applied
        const origSave = window.saveData;
        window.saveData = () => false;
        const failRes = watchApply({ id: 'b-fail', src: 's', n: 3, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'base', k: 'Hack squat', w: 30 });
        const mwAfterFail = ST.mw['Hack squat'];
        window.saveData = origSave;
        // Skip current (last remaining) -> w:0, goes to wo screen
        const curRes = watchApply({ id: 'b-cur', src: 's', n: 4, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'base', k: 'Hack squat', w: 0 });
        const scrAfterLast = watchActiveScreen();
        const hackVal = ST.mw['Hack squat'];
        return {
          mwBlock, askKeys,
          qRes, scrAfterQueued, smithKg,
          dupRes,
          failRes, mwAfterFail,
          curRes, scrAfterLast, hackVal,
          askAfter: watchState().ask
        };
      });
      assert.equal(res.mwBlock, null, `${engineName}: mw screen must no longer block watch`);
      assert.deepEqual(res.askKeys, ['Hack squat', 'Smith machine']);
      assert.equal(res.qRes, 'ok');
      assert.equal(res.scrAfterQueued, 'mw', `${engineName}: queued base must not navigate away`);
      assert.ok(Math.abs(res.smithKg - 20.4) < 0.2, `${engineName}: lbs->kg base conversion mismatch: ${res.smithKg}`);
      assert.equal(res.dupRes, 'dup');
      assert.equal(res.failRes, 'later');
      assert.equal(res.mwAfterFail, undefined, `${engineName}: failed saveData must not half-apply machine base`);
      assert.equal(res.curRes, 'ok');
      assert.equal(res.scrAfterLast, 'wo', `${engineName}: last base answer must continue to wo`);
      assert.equal(res.hackVal, 0);
      assert.deepEqual(res.askAfter, []);
      await ctx.close();
      passed++;
    }

    // 42. W2: superset with a hold
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        CFG.prefSets = 2; CFG.warmup = false;
        startDay('push', [
          { name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const [a, b] = ST.sd;
        const t = Date.now();
        watchApply({ id: 'sh-1', src: 's', n: 1, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: a.u, set: a.sets[0].u, w: 0, r: 45 });
        const afterA0 = { exi: ST.exi, rest: !!ST.restEnd, a1R: ST.sd[0].sets[1].r };
        watchApply({ id: 'sh-2', src: 's', n: 2, wid: ST.wid, at: t + 1000, unit: 'kg', kind: 'log', item: b.u, set: b.sets[0].u, w: 12, r: 10 });
        const afterB0 = { exi: ST.exi, rest: !!ST.restEnd, ssReturn: ST.restInfo ? ST.restInfo.ssReturn : null, aU: a.u };
        return { afterA0, afterB0 };
      });
      assert.deepEqual(res.afterA0, { exi: 1, rest: false, a1R: 0 }, `${engineName}: superset hold goes to B with no rest and does not spread seconds`);
      assert.deepEqual({ exi: res.afterB0.exi, rest: res.afterB0.rest, ssReturn: res.afterB0.ssReturn }, { exi: 1, rest: true, ssReturn: res.afterB0.aU });
      await ctx.close();
      passed++;
    }

    // 43. W3 #1: warm-up lost when both devices set the first weight (live + late)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        CFG.startingWeights = 'manual'; CFG.unit = 'kg'; CFG.warmup = true; CFG.wuSteps = 1; CFG.prefSets = 2; CFG.prefReps = 8; CFG.prefRest = 90; CFG.setStyle = 'straight';
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, doWU: true }]);
        const it = ST.sd[0];
        // iPhone enters 0 -> builds only work sets (no warm-up)
        gid('fsw-inp').value = '0';
        saveFSW();
        const afterPhoneSets = it.sets.map(s => s.t);
        const delU = it.sets[1].u;
        delSet(1); // deleted set must stay deleted
        const t = Date.now() - 5000;
        const firstRes = watchApply({ id: 'w3-fw-dup', src: 's', n: 1, wid: ST.wid, at: t, unit: 'kg', kind: 'first', item: it.u, w: 60 });
        const wuRes = watchApply({ id: 'w3-wu-1', src: 's', n: 2, wid: ST.wid, at: t, unit: 'kg', kind: 'log', item: it.u, set: it.u + '-w1', w: 30, r: 10 });
        const liveTypes = ST.sd[0].sets.map(s => s.t);
        const liveWu = ST.sd[0].sets[0];
        const noRestStarted = !ST.restEnd;
        const delStillGone = !ST.sd[0].sets.some(s => s.u === delU);

        // Late path: workout saved with wSet:true and no warm-up
        startDay('push', [{ name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80, doWU: true }]);
        const it2 = ST.sd[0], wid2 = ST.wid;
        gid('fsw-inp').value = '0';
        saveFSW();
        const x1u = it2.sets[0].u;
        finishWo(Date.now());
        submitFeel('good');
        const lateWuRes = watchApply({ id: 'w3-late-wu', src: 's', n: 3, wid: wid2, at: Date.now(), unit: 'kg', kind: 'log', item: it2.u, set: it2.u + '-w1', w: 40, r: 8 });
        const lateWuDup = watchApply({ id: 'w3-late-wu-dup', src: 's', n: 4, wid: wid2, at: Date.now(), unit: 'kg', kind: 'log', item: it2.u, set: it2.u + '-w1', w: 40, r: 8 });
        const lateX1Res = watchApply({ id: 'w3-late-x1', src: 's', n: 5, wid: wid2, at: Date.now(), unit: 'kg', kind: 'log', item: it2.u, set: x1u, w: 80, r: 8 });
        const rec = ST.history[ST.history.length - 1];
        return {
          afterPhoneSets, firstRes, wuRes, liveTypes,
          liveWu: { t: liveWu.t, u: liveWu.u, w: liveWu.w, r: liveWu.r, done: liveWu.done },
          noRestStarted,
          delStillGone,
          lateWuRes, lateWuDup, lateX1Res,
          lateSets: rec.exercises[0].sets.map(s => ({ t: s.t, w: s.w, r: s.r, done: s.done }))
        };
      });
      assert.deepEqual(res.afterPhoneSets, ['x', 'x']);
      assert.equal(res.firstRes, 'dup');
      assert.equal(res.wuRes, 'ok');
      assert.deepEqual(res.liveTypes, ['w', 'x']);
      assert.equal(res.liveWu.t, 'w');
      assert.equal(res.liveWu.w, 30);
      assert.equal(res.liveWu.r, 10);
      assert.equal(res.liveWu.done, true);
      assert.equal(res.noRestStarted, true, `${engineName}: inserted warm-up must not start a rest`);
      assert.equal(res.delStillGone, true, `${engineName}: deleted work set must stay deleted`);
      assert.equal(res.lateWuRes, 'ok');
      assert.equal(res.lateWuDup, 'dup');
      assert.equal(res.lateX1Res, 'ok');
      assert.deepEqual(res.lateSets, [
        { t: 'w', w: 40, r: 8, done: true },
        { t: 'x', w: 80, r: 8, done: true },
        { t: 'x', w: 0, r: 8, done: false }
      ]);
      await ctx.close();
      passed++;
    }

    // 44. W3 #2: machine base saved before gp_wip updated (watchAsk, base, restoreInProgress, saveMW fail)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        CFG.unit = 'kg'; CFG.startingWeights = 'ai'; ST.mw = {};
        startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
        // Simulate partial save: gp_mw already saved 35, but mwCurrent is still 'Hack squat'
        ST.mw['Hack squat'] = 35;
        saveData();
        const askKeys = watchAsk().map(a => a.k);
        const interruptedRes = watchApply({ id: 'w3-mw-int', src: 's', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'base', k: 'Hack squat', w: 10 });
        const keptVal = ST.mw['Hack squat'];
        const clearedCurrent = ST.mwCurrent;
        const scrAfter = watchActiveScreen();

        // restoreInProgress finishes already-known mwCurrent without watch
        ST.mw = {};
        startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
        saveInProgress();
        ST.mw['Hack squat'] = 25;
        saveData();
        const restored = restoreInProgress();
        const afterRestoreCurrent = ST.mwCurrent;
        const afterRestoreScr = watchActiveScreen();

        // saveMW stays on mw screen when saveData fails
        ST.mw = {};
        startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
        gid('mw-inp').value = '30';
        const origSave = window.saveData;
        window.saveData = () => false;
        saveMW(false);
        const scrOnFail = watchActiveScreen();
        const curOnFail = ST.mwCurrent;
        window.saveData = origSave;
        return {
          askKeys, interruptedRes, keptVal, clearedCurrent, scrAfter,
          restored, afterRestoreCurrent, afterRestoreScr,
          scrOnFail, curOnFail
        };
      });
      assert.deepEqual(res.askKeys, ['Hack squat'], `${engineName}: watchAsk must still list interrupted machine key`);
      assert.equal(res.interruptedRes, 'ok');
      assert.equal(res.keptVal, 35, `${engineName}: interrupted base must keep stored value`);
      assert.equal(res.clearedCurrent, null);
      assert.equal(res.scrAfter, 'wo');
      assert.equal(res.restored, true);
      assert.equal(res.afterRestoreCurrent, null, `${engineName}: restoreInProgress must clear already-known mwCurrent`);
      assert.equal(res.afterRestoreScr, 'wo');
      assert.equal(res.scrOnFail, 'mw', `${engineName}: saveMW must stay on prompt when save fails`);
      assert.equal(res.curOnFail, 'Hack squat');
      await ctx.close();
      passed++;
    }

    // 45. W3 #3: phone hold cleared on cancel, finish, and startDay
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        // Cancel clears HOLD_IDX
        startDay('push', [{ name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        toggleHold(0);
        const blockedDuringHold = watchBlock();
        openMidWorkoutEdit();
        openCancelWorkoutSheet();
        doCancelWorkout();
        const afterCancel = HOLD_IDX;
        // Start next workout without holds -> not blocked
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const blockNextWo = watchBlock();
        // startDay also clears a leftover HOLD_IDX
        HOLD_IDX = 0; HOLD_START = Date.now();
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const afterStart = HOLD_IDX;
        // finishWoCore clears HOLD_IDX
        HOLD_IDX = 0; HOLD_START = Date.now();
        finishWoCore(Date.now());
        const afterFinish = HOLD_IDX;
        return { blockedDuringHold, afterCancel, blockNextWo, afterStart, afterFinish };
      });
      assert.equal(res.blockedDuringHold, null);
      assert.equal(res.afterCancel, null);
      assert.equal(res.blockNextWo, null);
      assert.equal(res.afterStart, null);
      assert.equal(res.afterFinish, null);
      await ctx.close();
      passed++;
    }

    // 46. W3 #4: watchSaveLast retries newest-only then falls back to memory
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        const origSet = Storage.prototype.setItem;
        // Case A: fail full list (multiple items), succeed single-entry retry
        watchSaveLast({ wid: 'old-1', cid: 1, ended: 1, how: 'saved', map: {}, itemMap: {} });
        let calls = 0;
        Storage.prototype.setItem = function(k, v) {
          if (k === 'gp_watch_last') {
            calls++;
            const parsed = JSON.parse(v);
            if (Array.isArray(parsed) && parsed.length > 1) throw new Error('quota');
          }
          return origSet.call(this, k, v);
        };
        const retryOk = watchSaveLast({ wid: 'new-2', cid: 2, ended: 2, how: 'saved', map: {}, itemMap: {} });
        const diskAfterRetry = JSON.parse(localStorage.getItem('gp_watch_last'));
        // Case B: both writes fail -> kept in memory and found by watchFindLast
        Storage.prototype.setItem = function(k, v) {
          if (k === 'gp_watch_last') throw new Error('quota');
          return origSet.call(this, k, v);
        };
        const memOk = watchSaveLast({ wid: 'mem-3', cid: 3, ended: 3, how: 'saved', map: { s1: [0, 0, 'Forearm plank'] }, itemMap: {} });
        const foundMem = watchFindLast('mem-3');
        Storage.prototype.setItem = origSet;
        return { retryOk, diskLen: diskAfterRetry.length, diskWid: diskAfterRetry[0].wid, memOk, foundWid: foundMem && foundMem.wid };
      });
      assert.equal(res.retryOk, true);
      assert.equal(res.diskLen, 1);
      assert.equal(res.diskWid, 'new-2');
      assert.equal(res.memOk, false);
      assert.equal(res.foundWid, 'mem-3');
      await ctx.close();
      passed++;
    }

    // 47. W3 #5: setup ramp sent for every first.opts weight (including deload pyramid), size guard trims ramp, lbs 45 lb warm-up
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        // lbs 45 lb first weight builds 22.5 lb warm-up
        CFG.unit = 'lbs'; CFG.warmup = true; CFG.wuSteps = 1; CFG.prefSets = 2; CFG.setStyle = 'straight'; CFG.startingWeights = 'manual';
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 45, doWU: true }]);
        const lbsFirst = watchState().items[0].first;
        const lbs45Sets = lbsFirst && lbsFirst.sets['45'];
        // Deload pyramid sends ramp for every first.opts weight matching pyramidWeight()
        CFG.unit = 'kg'; CFG.warmup = false; CFG.prefSets = 3; CFG.setStyle = 'pyramid'; CFG.deloadActive = true; CFG.deloadDk = null;
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const pyrIt = watchState().items[0];
        const everyOptHasRamp = pyrIt.first.opts.every(w => Array.isArray(pyrIt.ramp[String(w)]));
        const sampleW = pyrIt.first.def;
        const ex = ST.sd[0].ex;
        // a deload day has a third fewer sets, so the ladder is as long as the sets really built
        const expectedLater = pyrIt.sets.filter(x => x.t === 'x').slice(1).map((x, k) => pyramidWeight(ex, sampleW, k + 1));
        const actualLater = pyrIt.ramp[String(sampleW)];
        // Size guard trims ramp together with first.opts
        CFG.deloadActive = false;
        CFG.warmup = true; CFG.wuSteps = 2; CFG.prefSets = 4;
        const eight = [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 },
          { name: 'Barbell deadlift', mg: 'back', equip: 'barbell', baseW: 100 },
          { name: 'Barbell overhead press', mg: 'shoulders', equip: 'barbell', baseW: 40 },
          { name: 'Barbell bent over row', mg: 'back', equip: 'barbell', baseW: 60 },
          { name: 'Barbell Romanian deadlift', mg: 'hamstrings', equip: 'barbell', baseW: 70 },
          { name: 'Barbell incline bench press', mg: 'chest', equip: 'barbell', baseW: 50 },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ];
        startDay('push', eight);
        const bigState = watchState();
        const rampTrimmed = bigState.items.filter(it => it.pyr).every(it => Object.keys(it.ramp).length <= watchFirstWeights(it.first).length + it.opts.length + it.sets.length);
        return {
          lbs45Has225: !!(lbs45Sets && lbs45Sets.some(s => s[0] === 'w' && Math.abs(s[1] - 22.5) < 0.01)),
          everyOptHasRamp,
          actualLater,
          expectedLater,
          bigLen: JSON.stringify(bigState).length,
          rampTrimmed
        };
      });
      assert.equal(res.lbs45Has225, true, `${engineName}: lbs 45 lb setup must build 22.5 lb warm-up`);
      assert.equal(res.everyOptHasRamp, true, `${engineName}: setup ramp must include every first.opts weight`);
      assert.deepEqual(res.actualLater, res.expectedLater, `${engineName}: setup ramp must match pyramidWeight()`);
      assert.ok(res.bigLen <= 45000, `${engineName}: big state must fit 45000 bytes`);
      assert.equal(res.rampTrimmed, true, `${engineName}: size guard must trim ramp together with first.opts`);
      await ctx.close();
      passed++;
    }

    // 48. W4 #1-#5: late warm-up order, lookup-fail rollback, live warm-up preserves rest, machine 12.3 ramp, restoreInProgress shows fsw
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(() => {
        // #1: Late warm-up order with another exercise having a set at index 0
        CFG.startingWeights = 'manual'; CFG.unit = 'kg'; CFG.warmup = true; CFG.wuSteps = 2; CFG.prefSets = 2; CFG.prefReps = 8; CFG.prefRest = 90; CFG.setStyle = 'straight';
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, doWU: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const ex0 = ST.sd[0], ex1 = ST.sd[1], wid1 = ST.wid;
        gid('fsw-inp').value = '0'; saveFSW();
        const ex0W2U = ex0.u + '-w2';
        const ex1S0U = ex1.sets[0].u;
        finishWo(Date.now()); submitFeel('good');
        // Insert W2 first, then W1. Exercise 1 has a work set at index 0 which must NOT poison exercise 0's reverse lookup.
        const rW2 = watchApply({ id: 'w4-w2', src: 's', n: 1, wid: wid1, at: Date.now(), unit: 'kg', kind: 'log', item: ex0.u, set: ex0W2U, w: 40, r: 8 });
        const rW1 = watchApply({ id: 'w4-w1', src: 's', n: 2, wid: wid1, at: Date.now(), unit: 'kg', kind: 'log', item: ex0.u, set: ex0.u + '-w1', w: 20, r: 10 });
        const rec1 = ST.history[ST.history.length - 1];
        const wOrder = rec1.exercises[0].sets.filter(s => s.t === 'w').map(s => [s.w, s.r]);
        const ex1Untouched = !!(ex1S0U && rec1.exercises[1].sets[0].done === false);

        // #2: Late warm-up rolls back history if gp_watch_last cannot be written
        startDay('push', [{ name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80, doWU: true }]);
        const sq = ST.sd[0], wid2 = ST.wid;
        gid('fsw-inp').value = '0'; saveFSW();
        finishWo(Date.now()); submitFeel('good');
        const rec2 = ST.history[ST.history.length - 1];
        const beforeLen = rec2.exercises[0].sets.length;
        const beforeCount = rec2.sets;
        const origSet = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k, v) {
          if (k === 'gp_watch_last') throw new Error('quota');
          return origSet.call(this, k, v);
        };
        const rFail = watchApply({ id: 'w4-fail', src: 's', n: 3, wid: wid2, at: Date.now(), unit: 'kg', kind: 'log', item: sq.u, set: sq.u + '-w1', w: 40, r: 8 });
        Storage.prototype.setItem = origSet;
        const afterFailLen = rec2.exercises[0].sets.length;
        const afterFailCount = rec2.sets;
        const diskRec2 = JSON.parse(localStorage.getItem('gp_h')).find(h => h.cid === rec2.cid);
        const diskLen = diskRec2.exercises[0].sets.length;
        const memHasW1 = !!(watchFindLast(wid2).map && watchFindLast(wid2).map[sq.u + '-w1']);

        // #3: Recovered warm-up while live preserves newer rest, ST.exi, and screen
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, doWU: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 }
        ]);
        const live0 = ST.sd[0];
        gid('fsw-inp').value = '0'; saveFSW();
        // Move to exercise 1 and start a rest there
        ST.exi = 1;
        renderEx();
        startRest(ST.sd[1].ex, 0, ST.sd[1].sets[0], ST.sd[1].sets[1]);
        if (ST.restInfo) ST.restInfo.setU = ST.sd[1].sets[0].u;
        const restEndBefore = ST.restEnd;
        const restRefBefore = ST.restInfo && ST.restInfo.setU;
        const rLive = watchApply({ id: 'w4-live', src: 's', n: 4, wid: ST.wid, at: Date.now() - 30000, unit: 'kg', kind: 'log', item: live0.u, set: live0.u + '-w1', w: 30, r: 10 });
        const restPreserved = ST.restEnd === restEndBefore && (ST.restInfo && ST.restInfo.setU) === restRefBefore;
        const exiPreserved = ST.exi === 1;
        const scrPreserved = watchActiveScreen() === 'rest';
        const liveWuInserted = live0.sets[0].t === 'w' && live0.sets[0].u === live0.u + '-w1' && live0.sets[0].done === true;

        // #4: Machine pyramid ramp with 12.3 kg base uses display-weight keys (w - 12.3)
        CFG.warmup = false; CFG.prefSets = 3; CFG.setStyle = 'pyramid'; CFG.startingWeights = 'manual';
        ST.mw = { 'Hack squat': 12.3 };
        startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
        const mItem = watchState().items[0];
        const firstDisp = +(mItem.first.def - 12.3).toFixed(1);
        const editDisp = +(mItem.first.opts.find(o => o > mItem.first.def) - 12.3).toFixed(1);
        const hasFirstDispKey = Array.isArray(mItem.ramp[String(firstDisp)]);
        const mEx = ST.sd[0].ex, editNext = (mItem.ramp[String(editDisp)] || [])[0], editWant = +(pyramidWeight(mEx, +(editDisp + 12.3).toFixed(1), 1) - 12.3).toFixed(1);
        const everyShown = Object.values(mItem.first.sets).every(l => l.every(x => x[0] !== 'x' || Array.isArray(mItem.ramp[String(+(x[1] - 12.3).toFixed(1))])));
        const hasEditDispKey = Array.isArray(mItem.ramp[String(editDisp)]);
        // Shrink ramp keeps display-weight keys, not total-weight keys
        const shrunkCopy = JSON.parse(JSON.stringify(mItem));
        watchShrinkRamp(shrunkCopy);
        const shrunkKeepsDisp = Array.isArray(shrunkCopy.ramp[String(firstDisp)]);

        // #5: Recovering last machine prompt on relaunch still shows manual first-weight prompt (fsw)
        ST.mw = {};
        CFG.startingWeights = 'manual';
        startDay('push', [{ name: 'Machine hack squat', mg: 'quads', equip: 'machine', machine: true, baseW: 40 }]);
        saveInProgress();
        ST.mw['Hack squat'] = 25;
        saveData();
        const restored = restoreInProgress();
        const scrAfterRestore = watchActiveScreen();

        return {
          rW2, rW1, wOrder, ex1Untouched,
          rFail, beforeLen, afterFailLen, beforeCount, afterFailCount, diskLen, memHasW1,
          rLive, restPreserved, exiPreserved, scrPreserved, liveWuInserted,
          hasFirstDispKey, editNext, editWant, everyShown, hasEditDispKey, shrunkKeepsDisp,
          restored, scrAfterRestore
        };
      });
      assert.equal(res.rW2, 'ok');
      assert.equal(res.rW1, 'ok');
      assert.deepEqual(res.wOrder, [[20, 10], [40, 8]], `${engineName}: late W1 must go before W2`);
      assert.equal(res.ex1Untouched, true);
      assert.equal(res.rFail, 'later', `${engineName}: failed gp_watch_last write must return later`);
      assert.equal(res.afterFailLen, res.beforeLen, `${engineName}: failed lookup write must roll back inserted set`);
      assert.equal(res.afterFailCount, res.beforeCount, `${engineName}: failed lookup write must roll back rec.sets`);
      assert.equal(res.diskLen, res.beforeLen, `${engineName}: failed lookup write must persist rollback to history`);
      assert.equal(res.memHasW1, false, `${engineName}: failed lookup write must not keep rolled-back set in memory map`);
      assert.equal(res.rLive, 'ok');
      assert.equal(res.restPreserved, true, `${engineName}: live warm-up recovery must preserve active rest`);
      assert.equal(res.exiPreserved, true, `${engineName}: live warm-up recovery must preserve ST.exi`);
      assert.equal(res.scrPreserved, true, `${engineName}: live warm-up recovery must preserve current screen`);
      assert.equal(res.liveWuInserted, true, `${engineName}: live warm-up recovery must insert done set with stable id`);
      assert.equal(res.hasFirstDispKey, true, `${engineName}: machine pyramid ramp must use display-weight keys`);
      assert.equal(res.editNext, res.editWant, `${engineName}: the set after an edited machine first set must match pyramidWeight()`);
      assert.equal(res.everyShown, true, `${engineName}: every weight the watch can show has a ladder`);
      assert.equal(res.hasEditDispKey, true, `${engineName}: machine pyramid ramp must include edited first-set display weight`);
      assert.equal(res.shrunkKeepsDisp, true, `${engineName}: watchShrinkRamp must preserve display-weight keys`);
      assert.equal(res.restored, true);
      assert.equal(res.scrAfterRestore, 'fsw', `${engineName}: recovering last machine prompt must show manual fsw prompt`);
      await ctx.close();
      passed++;
    }

    // G1c regressions: derived pendingRatings, asked flag, restStart gating, late +15s,
    // late skip never clears exFeel, doExNow away from finished/unfinished groups,
    // hold timer setter/logged hold/2.16.0 hold drop, expired rest resume, 2.16.0 boundary link.
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        CFG.prefRest = 90; CFG.prefSets = 1;
        // 1. restStart rejects skip/add tapped before current rest started (undo + re-log)
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const bench = ST.sd[0], s0 = bench.sets[0];
        const t0 = Date.now();
        watchApply({ id: 'rs1', src: 'g', n: 1, wid: ST.wid, at: t0, unit: 'kg', kind: 'log', item: bench.u, set: s0.u, w: 60, r: 8 });
        // Undo & re-log with a newer start time
        s0.done = false; ST.restEnd = null; ST.restInfo = null;
        const t1 = t0 + 5000;
        watchApply({ id: 'rs2', src: 'g', n: 2, wid: ST.wid, at: t1, unit: 'kg', kind: 'log', item: bench.u, set: s0.u, w: 60, r: 8 });
        const endBefore = ST.restEnd;
        const rSkipOld = watchApply({ id: 'rs3', src: 'g', n: 3, wid: ST.wid, at: t0 + 1000, unit: 'kg', kind: 'skip', ref: s0.u });
        const rAddOld = watchApply({ id: 'rs4', src: 'g', n: 4, wid: ST.wid, at: t0 + 1000, unit: 'kg', kind: 'add', ref: s0.u, secs: 15 });
        const oldIgnored = !!ST.restEnd && ST.restEnd === endBefore && rSkipOld === 'ok' && rAddOld === 'ok';

        // 2. Late +15s only restores the rest; pendingRatings follows from state
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        const [a, b] = ST.sd;
        const lt = Date.now() - 10000;
        watchApply({ id: 'la1', src: 'g', n: 10, wid: ST.wid, at: lt, unit: 'kg', kind: 'log', item: a.u, set: a.sets[0].u, w: 60, r: 8 });
        watchApply({ id: 'la2', src: 'g', n: 11, wid: ST.wid, at: lt + 500, unit: 'kg', kind: 'log', item: b.u, set: b.sets[0].u, w: 12, r: 8 });
        ST.restEnd = Date.now() - 500;
        endRest(true);
        const onA = watchActiveScreen() === 'exfeel' && pendingRatings(ST.exi).map(x => x.u).join(',') === [a.u, b.u].join(',');
        ST.restExpired.end = Date.now() - 100;
        watchApply({ id: 'la3', src: 'g', n: 12, wid: ST.wid, at: ST.restExpired.end - 500, unit: 'kg', kind: 'add', ref: b.sets[0].u, secs: 20 });
        const lateRestored = watchActiveScreen() === 'rest' && pendingRatings(ST.exi).map(x => x.u).join(',') === [a.u, b.u].join(',');

        // 3. Skip rating (feel:null) sets asked=true & watchState carries asked, no feelQueue/ssGroupEnd
        const ws1 = watchState();
        const stateShapeOk = ws1.feelQueue === undefined && ws1.ssGroupEnd === undefined && ws1.items[0].asked === false;
        watchApply({ id: 'la4', src: 'g', n: 13, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'rate', item: a.u, feel: null });
        const afterSkipA = a.asked === true && a.exFeel == null && pendingRatings(ST.exi).map(x => x.u).join(',') === b.u;
        // Skip never clears an existing exFeel (live)
        b.exFeel = 'hard'; b.asked = false;
        watchApply({ id: 'la5', src: 'g', n: 14, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'rate', item: b.u, feel: null });
        const skipKeepsFeel = b.exFeel === 'hard' && b.asked === true;

        // 4. Standalone late +15s after skip does NOT repeat rating
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, plannedSets: 1 }]);
        const sa = ST.sd[0];
        watchApply({ id: 'st1', src: 'g', n: 20, wid: ST.wid, at: Date.now() - 10000, unit: 'kg', kind: 'log', item: sa.u, set: sa.sets[0].u, w: 60, r: 8 });
        ST.restEnd = Date.now() - 500; endRest(true);
        ST.restExpired.end = Date.now() - 100;
        watchApply({ id: 'st2', src: 'g', n: 21, wid: ST.wid, at: ST.restExpired.end - 500, unit: 'kg', kind: 'add', ref: sa.sets[0].u, secs: 20 });
        ST.restEnd = Date.now() - 500; endRest(true);
        submitExFeel(null); // skip rating -> enters overall rating (pendingRec)
        const lateAddAfterSkip = watchApply({ id: 'st3', src: 'g', n: 22, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'add', ref: sa.sets[0].u, secs: 15 });
        for (let q = 0; q < 40 && !ST.pendingRec; q++) await new Promise(r => setTimeout(r, 50)); // finishing first waits for watch commands
        const standaloneNoRepeat = lateAddAfterSkip === 'ok' && watchActiveScreen() === 'feel' && sa.asked === true && pendingRatings(0).length === 0 && !ST.restEnd;

        // 5. Do it now away from an unfinished group asks nothing; away from finished group marks open questions asked
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        ST.sd[0].sets[0].done = true;
        openMidWorkoutEdit();
        ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Barbell squat');
        doExNow();
        const jumpUnfinishedPending = pendingRatings(ST.exi).length === 0;

        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true, plannedSets: 1 },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12, plannedSets: 1 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80, plannedSets: 1 }
        ]);
        ST.sd[0].sets[0].done = true;
        ST.sd[1].sets[0].done = true;
        ST.exi = 1;
        openMidWorkoutEdit();
        ST.exNowIdx = ST.editList.findIndex(e => e.name === 'Barbell squat');
        doExNow();
        const jumpFinishedMarksAsked = ST.sd[0].asked === true && ST.sd[1].asked === true && pendingRatings(0).length === 0 && pendingRatings(1).length === 0;

        // 6. Delete middle circuit member at editor boundary keeps A -> C link
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, linkNext: true },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12, linkNext: true },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        ST.sd[0].sets[0].done = true;
        openMidWorkoutEdit();
        deleteExFromEdit(0);
        commitDayEdit();
        const keptLink = ST.sd[0].ex.linkNext === true && ST.sd[1].ex.name === 'Barbell squat';

        // 7. Hold timer stopped on ST.exi change (setter) & logged hold set has no Start button
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 },
          { name: 'Forearm plank', mg: 'core', equip: 'bodyweight', baseW: 0, holdSecs: true }
        ]);
        ST.sd[0].sets[0].done = true; ST.sd[0].sets[0].r = 8;
        ST.exi = 1;
        toggleHold(0);
        const holdStarted = HOLD_ITEM_U === ST.sd[1].u;
        ST.exi = 0; // setter calls finishRunningHold()
        const holdStoppedBySetter = HOLD_ITEM_U === null && ST.sd[0].sets[0].r === 8;
        ST.exi = 1; ST.sd[1].sets[0].done = true; ST.sd[1].sets[0].r = 30; renderEx();
        const noStartBtnOnDoneHold = !gid('ex-area').querySelector('.sr.done button[onclick^="toggleHold"]');

        // 8. Real 2.16.0 gp_wip: expired rest advances naturally; hold without IDs dropped; editor draft drops unrelated boundary link
        const wip216Rest = {
          unit: 'kg', deload: false, day: 'push', exi: 0, t0: Date.now() - 600000, es: 600,
          sd: [
            { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: true }] },
            { ex: { name: 'Barbell squat', mg: 'quads', baseW: 20, equip: 'barbell' }, sets: [{ w: 80, r: 5, t: 'x', done: false }] }
          ],
          restEnd: Date.now() - 5000, restTotal: 90,
          restInfo: { si: 0, done: { w: 60, r: 8, t: 'x', done: true }, next: null, isLastSet: true },
          feelQueue: [], feelTarget: null, ssGroupEnd: null, restRated: false, screen: 'rest', ts: Date.now() - 5000
        };
        localStorage.setItem('gp_wip', JSON.stringify(wip216Rest));
        clearHoldTimer();
        restoreInProgress();
        const expRestAdvanced = watchActiveScreen() === 'exfeel' && !ST.restEnd;

        const wip216Hold = {
          unit: 'kg', deload: false, day: 'push', exi: 0, t0: Date.now() - 60000, es: 60,
          sd: [
            { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: false }] }
          ],
          holdIdx: 0, holdStart: Date.now() - 10000, holdTarget: null, holdAlerted: false, screen: 'wo', ts: Date.now()
        };
        localStorage.setItem('gp_wip', JSON.stringify(wip216Hold));
        clearHoldTimer();
        restoreInProgress();
        const legacyHoldDropped = HOLD_ITEM_U === null && HOLD_IDX === null && ST.sd[0].sets[0].r === 8;

        const wip216Draft = {
          unit: 'kg', deload: false, day: 'push', exi: 0, t0: Date.now() - 60000, es: 60,
          sd: [
            { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ w: 60, r: 8, t: 'x', done: true }] },
            { ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ w: 12, r: 10, t: 'x', done: false }] },
            { ex: { name: 'Barbell squat', mg: 'quads', baseW: 20, equip: 'barbell', linkNext: false }, sets: [{ w: 80, r: 5, t: 'x', done: false }] }
          ],
          editDay: 'push', editMid: true, editIncludeCurrent: false,
          editList: [{ name: 'Barbell squat', mg: 'quads', baseW: 20, equip: 'barbell', linkNext: false }],
          screen: 'dayedit', ts: Date.now()
        };
        localStorage.setItem('gp_wip', JSON.stringify(wip216Draft));
        restoreInProgress();
        commitDayEdit();
        const legacyDraftLinkDropped = ST.sd[0].ex.linkNext === false;

        // 9. Late skip rate on finished workout never clears exFeel
        ST.day = null; ST.wid = null;
        const histRec = { cid: 5555, fin: 6000, dk: '2026-12-29', mk: '2026-12', day: 'push', dayName: 'Push', exercises: [{ name: 'Barbell bench press', exFeel: 'easy', sets: [{ w: 60, r: 8, done: true, t: 'x' }] }] };
        ST.history.push(histRec);
        watchSaveLast({ wid: 'late-w', cid: 5555, ended: 6000, how: 'saved', map: {}, itemMap: { li1: [0, 'Barbell bench press'] } });
        const lr = watchApplyLate({ id: 'lr1', src: 'g', n: 30, wid: 'late-w', at: 7000, unit: 'kg', kind: 'rate', item: 'li1', feel: null });
        const lateSkipKeepsFeel = lr === 'ok' && histRec.exercises[0].exFeel === 'easy';

        // 10. 2.16.0 gp_wip on rating screen with feelTarget in unfinished A-B-C keeps A's manual rating and moves to B
        const wip216Feel = {
          unit: 'kg', deload: false, day: 'push', exi: 0, t0: Date.now() - 600000, es: 600,
          sd: [
            { ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell', linkNext: true }, sets: [{ w: 60, r: 8, t: 'x', done: true }, { w: 60, r: 8, t: 'x', done: false }] },
            { ex: { name: 'Dumbbell curl', mg: 'biceps', baseW: 10, equip: 'dumbbell', linkNext: false }, sets: [{ w: 12, r: 10, t: 'x', done: false }] },
            { ex: { name: 'Barbell squat', mg: 'quads', baseW: 20, equip: 'barbell', linkNext: false }, sets: [{ w: 80, r: 5, t: 'x', done: false }] }
          ],
          feelQueue: [], feelTarget: 0, ssGroupEnd: 1, screen: 'exfeel', ts: Date.now()
        };
        localStorage.setItem('gp_wip', JSON.stringify(wip216Feel));
        restoreInProgress();
        const legacyFeelStaysOnA = watchActiveScreen() === 'exfeel' && ST.manualFeelId === ST.sd[0].u;
        submitExFeel('good');
        const legacyFeelMovesToB = watchActiveScreen() === 'wo' && ST.exi === 1 && ST.manualFeelId === null;

        // 11. Out-of-order logging: log set 2 while set 1 is open -> not last set, next is set 1; open warm-up never blocks
        CFG.warmup = false; CFG.prefSets = 2;
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        dset(1);
        const oooNotLast = !!(ST.restInfo && ST.restInfo.isLastSet === false && ST.restInfo.next && ST.restInfo.next.u === ST.sd[0].sets[0].u);
        const oooStatus = gid('r-sl').textContent || '';
        skip();
        const oooReturnsToSet1 = watchActiveScreen() === 'wo' && ST.exi === 0 && !ST.sd[0].sets[0].done;

        // 12. Watch rate for another exercise than the one on the rating screen only stores the answer
        startDay('push', [
          { name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, plannedSets: 1 },
          { name: 'Dumbbell curl', mg: 'biceps', equip: 'dumbbell', baseW: 12, linkNext: true },
          { name: 'Barbell squat', mg: 'quads', equip: 'barbell', baseW: 80 }
        ]);
        ST.sd[0].sets[0].done = true;
        ST.exi = 1;
        showExFeelFor(ST.sd[1], true);
        const otherRateRes = watchApply({ id: 'or1', src: 'g', n: 40, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'rate', item: ST.sd[0].u, feel: 'hard' });
        const otherRateKeptScreen = otherRateRes === 'ok' && ST.sd[0].exFeel === 'hard' && ST.sd[0].asked === true && watchActiveScreen() === 'exfeel' && ST.manualFeelId === ST.sd[1].u && ST.exi === 1;

        // 13. addDropSet, addWorkSet, and un-logging clear asked
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, plannedSets: 1 }]);
        const aq = ST.sd[0];
        aq.asked = true; dset(0); // log
        aq.asked = true; dset(0); // un-log
        const unlogClearsAsked = !aq.asked;
        aq.asked = true; addWorkSet();
        const addSetClearsAsked = !aq.asked;
        aq.asked = true; addDropSet(0);
        const addDropClearsAsked = !aq.asked;

        // 14. Ensure set IDs exist even with watch sync off on a migrated workout
        const prevWatch = CFG.watchOn; CFG.watchOn = false;
        localStorage.setItem('gp_wip', JSON.stringify({
          unit: 'kg', deload: false, day: 'push', exi: 0, t0: Date.now() - 60000, es: 60,
          sd: [{ ex: { name: 'Forearm plank', mg: 'core', baseW: 0, equip: 'bodyweight', holdSecs: true }, sets: [{ w: 0, r: 0, t: 'x', done: false }] }],
          screen: 'wo', ts: Date.now()
        }));
        restoreInProgress();
        const migratedSetHasId = !!ST.sd[0].sets[0].u;
        toggleHold(0);
        const migratedHoldHasIds = !!(HOLD_ITEM_U && HOLD_SET_U && HOLD_SET_U === ST.sd[0].sets[0].u);
        clearHoldTimer();
        CFG.watchOn = prevWatch;

        return { oldIgnored, onA, lateRestored, stateShapeOk, afterSkipA, skipKeepsFeel, standaloneNoRepeat, jumpUnfinishedPending, jumpFinishedMarksAsked, keptLink, holdStarted, holdStoppedBySetter, noStartBtnOnDoneHold, expRestAdvanced, legacyHoldDropped, legacyDraftLinkDropped, lateSkipKeepsFeel, legacyFeelStaysOnA, legacyFeelMovesToB, oooNotLast, oooStatus, oooReturnsToSet1, otherRateKeptScreen, unlogClearsAsked, addSetClearsAsked, addDropClearsAsked, migratedSetHasId, migratedHoldHasIds };
      });
      assert.equal(res.oldIgnored, true, `${engineName}: skip/add before restStart must be ignored`);
      assert.equal(res.onA, true, `${engineName}: natural expiry asks A first`);
      assert.equal(res.lateRestored, true, `${engineName}: late +15s restores rest only`);
      assert.equal(res.stateShapeOk, true, `${engineName}: watchState sends asked and omits feelQueue/ssGroupEnd`);
      assert.equal(res.afterSkipA, true, `${engineName}: rate with feel:null sets asked and skips A`);
      assert.equal(res.skipKeepsFeel, true, `${engineName}: live skip never clears exFeel`);
      assert.equal(res.standaloneNoRepeat, true, `${engineName}: standalone rating does not repeat after late +15s and skip`);
      assert.equal(res.jumpUnfinishedPending, true, `${engineName}: doExNow away from unfinished group asks nothing`);
      assert.equal(res.jumpFinishedMarksAsked, true, `${engineName}: doExNow away from finished group marks open ratings asked`);
      assert.equal(res.keptLink, true, `${engineName}: deleting middle circuit member at boundary keeps A->C link`);
      assert.equal(res.holdStarted, true, `${engineName}: hold timer started on plank`);
      assert.equal(res.holdStoppedBySetter, true, `${engineName}: ST.exi setter stops hold timer without overwriting logged set`);
      assert.equal(res.noStartBtnOnDoneHold, true, `${engineName}: logged hold set has no Start button`);
      assert.equal(res.expRestAdvanced, true, `${engineName}: 2.16.0 expired rest advances naturally on restore`);
      assert.equal(res.legacyHoldDropped, true, `${engineName}: 2.16.0 hold without IDs is dropped without writing`);
      assert.equal(res.legacyDraftLinkDropped, true, `${engineName}: 2.16.0 editor draft drops link to unrelated exercise`);
      assert.equal(res.lateSkipKeepsFeel, true, `${engineName}: late skip never clears exFeel`);
      assert.equal(res.legacyFeelStaysOnA, true, `${engineName}: 2.16.0 feelTarget in unfinished group becomes manualFeelId for A`);
      assert.equal(res.legacyFeelMovesToB, true, `${engineName}: submitting legacy manual rating on A advances to B`);
      assert.equal(res.oooNotLast, true, `${engineName}: out-of-order log is not last set and targets first unlogged work set`);
      assert.ok(res.oooStatus.includes('1'), `${engineName}: out-of-order rest status names set 1: ${res.oooStatus}`);
      assert.equal(res.oooReturnsToSet1, true, `${engineName}: skipping out-of-order rest returns to set 1`);
      assert.equal(res.otherRateKeptScreen, true, `${engineName}: watch rate for another exercise keeps rating screen, manualFeelId and ST.exi`);
      assert.equal(res.unlogClearsAsked, true, `${engineName}: un-logging clears asked`);
      assert.equal(res.addSetClearsAsked, true, `${engineName}: addWorkSet clears asked`);
      assert.equal(res.addDropClearsAsked, true, `${engineName}: addDropSet clears asked`);
      assert.equal(res.migratedSetHasId, true, `${engineName}: migrated workout assigns set IDs with watch off`);
      assert.equal(res.migratedHoldHasIds, true, `${engineName}: migrated hold saves item and set IDs with watch off`);
      await ctx.close();
      passed++;
    }

    // Start a workout day from the watch (list in 3 langs + custom program, Home & tabs, refusals, idempotency, stale, watch off)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        const snapAll = () => ({
          day: ST.day,
          wid: ST.wid,
          scr: watchActiveScreen(),
          wip: localStorage.getItem('gp_wip'),
          hist: localStorage.getItem('gp_h'),
          cfg: localStorage.getItem('gp_cfg')
        });

        // What's new is open after an update: it blocks nothing, and a start closes it.
        const newsOpen = MODAL_STACK.map((m) => m.id).join();
        const newsStart = window.gpWatchStartDay('push', 'req-news', Date.now());
        const news = { newsOpen, ok: newsStart.ok, left: MODAL_STACK.length, started: ST.day === 'push' };
        ST.day = null; ST.wid = null; ST.sd = []; clearInterval(ST.et); clearInProgress(); ss('home');

        // 1. List content in en, ja, ko + suggested first
        const outLangs = {};
        for (const lang of ['en', 'ja', 'ko']) {
          CFG.lang = lang;
          ss('home'); stab('wk');
          const r = window.gpWatchDays();
          outLangs[lang] = {
            ok: r.ok,
            firstSug: !!(r.days && r.days[0] && r.days[0].sug),
            hasStr: !!(r.str && r.str.suggested && r.str.open_phone && r.str.refused && r.str.starting),
            noBang: !/[!！]/.test(JSON.stringify(r.str || {})),
            count: r.days ? r.days.length : 0
          };
        }
        CFG.lang = 'en';

        // 2. Custom program days appear in program order with suggested first
        CFG.customProgram = {
          name: 'My Split',
          days: [
            { id: 'cd_1', name: 'Alpha' },
            { id: 'cd_2', name: 'Beta' },
            { id: 'cd_3', name: 'EmptyDay' }
          ]
        };
        CFG.customDays = {
          cd_1: ['Barbell bench press'],
          cd_2: ['Barbell squat'],
          cd_3: []
        };
        CFG.split = 'custom';
        syncProgramMeta();
        ss('home'); stab('wk');
        const customRes = window.gpWatchDays();
        const customOk = customRes.ok && customRes.days.length === 2 && customRes.days[0].sug && customRes.days.every(d => d.id !== 'cd_3' && d.n === 1);

        // Reset to standard split
        CFG.customProgram = null;
        CFG.customDays = {};
        CFG.split = 'ppl';
        saveCFG();

        // 3. Watch switched off -> refused
        CFG.watchOn = false;
        const offDays = window.gpWatchDays();
        const offStart = window.gpWatchStartDay('push', 'req-off', Date.now());
        CFG.watchOn = true;
        saveCFG();

        // 4. Refusals leave state & storage completely unchanged
        const checkRefusal = (label, setup, teardown, idArg = 'push', reqId = 'ref-' + label, atMs = Date.now()) => {
          ss('home'); stab('wk');
          setup();
          const before = snapAll();
          const r = window.gpWatchStartDay(idArg, reqId, atMs);
          const after = snapAll();
          teardown();
          const unchanged = before.day === after.day && before.wid === after.wid && before.wip === after.wip && before.hist === after.hist && before.cfg === after.cfg;
          return { ok: !r.ok, why: r.why, unchanged };
        };

        const refResults = {
          stale: checkRefusal('stale', () => {}, () => {}, 'push', 'req-stale', Date.now() - 11000),
          invalidDay: checkRefusal('bad', () => {}, () => {}, 'no_such_day', 'req-bad'),
          restDay: checkRefusal('rest', () => {}, () => {}, 'rest', 'req-rest'),
          modal: checkRefusal('modal', () => { MODAL_STACK.push({ id: 't' }); }, () => { MODAL_STACK.pop(); }),
          dayedit: checkRefusal('dayedit', () => { ss('dayedit'); }, () => { ss('home'); }),
          feedback: checkRefusal('feedback', () => { ss('feedback'); }, () => { ss('home'); }),
          ob: checkRefusal('ob', () => { ss('ob'); }, () => { ss('home'); }),
          prog: checkRefusal('prog', () => { ss('prog'); }, () => { ss('home'); }),
          wipBad: checkRefusal('wipBad', () => { WIP_BAD = true; }, () => { WIP_BAD = false; }),
          saveFailWip: checkRefusal('sfWip', () => { SAVE_FAILS.wip = true; }, () => { delete SAVE_FAILS.wip; }),
          parkedDone: checkRefusal('done', () => { localStorage.setItem('gp_done', JSON.stringify({ cid: 1, fin: 2, dk: '2026-12-29', mk: '2026-12', day: 'push', dayName: 'Push', exercises: [] })); }, () => { localStorage.removeItem('gp_done'); }),
          staleRev: checkRefusal('rev', () => { localStorage.setItem('rev_gp', String(MY_REV + 5)); }, () => { localStorage.setItem('rev_gp', String(MY_REV)); })
        };

        // 5. Start works from Home and each tab (wk, cal, ch, pr) without calling action:'start'
        const tabResults = {};
        for (const tab of ['wk', 'cal', 'ch', 'pr']) {
          ST.day = null; ST.wid = null; ST.sd = [];
          clearInProgress();
          window.__WATCH_EVENTS = [];
          window.__WATCH_STATES = [];
          ss('home'); stab(tab);
          const reqId = 'tab-' + tab;
          const r1 = window.gpWatchStartDay('push', reqId, Date.now());
          const wid1 = ST.wid;
          // Repeat same reqId -> returns cached ok, same wid, no second workout
          const r2 = window.gpWatchStartDay('push', reqId, Date.now());
          const wid2 = ST.wid;
          const startedEvents = window.__WATCH_EVENTS.filter(e => e.action === 'start').length;
          tabResults[tab] = {
            ok: r1.ok === true && r2.ok === true,
            sameWid: !!wid1 && wid1 === wid2,
            noStartWatchApp: startedEvents === 0,
            pushedState: window.__WATCH_STATES.length > 0,
            inWorkout: !!ST.day
          };
        }

        // 6. Refusal while workout running pushes its state
        window.__WATCH_STATES = [];
        const runRef = window.gpWatchStartDay('pull', 'req-while-running', Date.now());
        const runningPushed = !runRef.ok && runRef.why === 'running' && window.__WATCH_STATES.length > 0;

        // Clean up
        ST.day = null; ST.wid = null; ST.sd = []; clearInProgress(); ss('home'); stab('wk');

        return { news, outLangs, customOk, offDays, offStart, refResults, tabResults, runningPushed };
      });

      for (const lang of ['en', 'ja', 'ko']) {
        const l = res.outLangs[lang];
        assert.equal(l.ok, true, `${engineName}: gpWatchDays ok in ${lang}`);
        assert.equal(l.firstSug, true, `${engineName}: suggested day first in ${lang}`);
        assert.equal(l.hasStr, true, `${engineName}: required strings present in ${lang}`);
        assert.equal(l.noBang, true, `${engineName}: no exclamation marks in ${lang} watch day strings`);
        assert.ok(l.count >= 2, `${engineName}: training days returned in ${lang}`);
      }
      assert.deepEqual(res.news, { newsOpen: 'whatsnew-sheet', ok: true, left: 0, started: true }, `${engineName}: What's new does not block a start and closes`);
      const why = Object.fromEntries(Object.entries(res.refResults).map(([k, v]) => [k, v.why]));
      assert.deepEqual([why.stale, why.invalidDay, why.restDay], ['stale', 'invalid', 'invalid'], `${engineName}: refusals name their own reason`);
      assert.equal(res.customOk, true, `${engineName}: custom program days listed with suggested first and empty day omitted`);
      assert.deepEqual(res.offDays, { ok: false, why: 'off' }, `${engineName}: gpWatchDays off when watch switched off`);
      assert.deepEqual(res.offStart, { ok: false, why: 'off' }, `${engineName}: gpWatchStartDay off when watch switched off`);
      for (const [k, v] of Object.entries(res.refResults)) {
        assert.equal(v.ok, true, `${engineName}: refusal ${k} must fail (got why=${v.why})`);
        assert.equal(v.unchanged, true, `${engineName}: refusal ${k} must leave state and storage unchanged`);
      }
      for (const [tab, t] of Object.entries(res.tabResults)) {
        assert.equal(t.ok, true, `${engineName}: start works from tab ${tab}`);
        assert.equal(t.sameWid, true, `${engineName}: repeat reqId keeps same wid on tab ${tab}`);
        assert.equal(t.noStartWatchApp, true, `${engineName}: watch start must not call startWatchApp on tab ${tab}`);
        assert.equal(t.pushedState, true, `${engineName}: watch start pushes initial state on tab ${tab}`);
        assert.equal(t.inWorkout, true, `${engineName}: workout running after start on tab ${tab}`);
      }
      assert.equal(res.runningPushed, true, `${engineName}: refusal while running pushes current workout state`);
      await ctx.close();
      passed++;
    }

    // Watch workout controls: pause/resume (late arrival, idempotent, during rest) & cancel (storage, history, sheet, pendingRec, stale after save, queue order)
    {
      const { ctx, page } = await openApp(browser);
      const res = await page.evaluate(async () => {
        // 1. Pause/resume with late arrival times: started 10 min ago, paused 3 min ago, resumed 1 min ago => 2 min not counted => ~8 min elapsed
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const now = Date.now();
        ST.t0 = now - 600000;
        ST.pauses = []; ST.paused = false; ST.pausedAt = null;
        const pauseAt = now - 180000;
        const resumeAt = now - 60000;
        const wsBefore = watchState();
        const rPause1 = watchApply({ id: 'pr-1', src: 'c', n: 1, wid: ST.wid, at: pauseAt, unit: 'kg', kind: 'pause' });
        const wsPaused = watchState();
        const rPause2 = watchApply({ id: 'pr-2', src: 'c', n: 2, wid: ST.wid, at: pauseAt + 10000, unit: 'kg', kind: 'pause' });
        const pauseBtnWhilePaused = gid('wo-pause-icon') ? gid('wo-pause-icon').className : '';
        const rResume1 = watchApply({ id: 'pr-3', src: 'c', n: 3, wid: ST.wid, at: resumeAt, unit: 'kg', kind: 'resume' });
        const wsResumed = watchState();
        const rResume2 = watchApply({ id: 'pr-4', src: 'c', n: 4, wid: ST.wid, at: resumeAt + 10000, unit: 'kg', kind: 'resume' });
        const pauseBtnWhileRunning = gid('wo-pause-icon') ? gid('wo-pause-icon').className : '';
        const elapsedAfterResume = woElapsed(now);
        const pauseIntervalActive = !!ST.et;

        // 2. Pause during a rest keeps rest running and lets sets still be logged
        const it = ST.sd[0];
        watchApply({ id: 'pr-5', src: 'c', n: 5, wid: ST.wid, at: now, unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 60, r: 8 });
        const restEndBeforePause = ST.restEnd;
        watchApply({ id: 'pr-6', src: 'c', n: 6, wid: ST.wid, at: now + 2000, unit: 'kg', kind: 'pause' });
        const restStillRunning = ST.paused === true && ST.restEnd === restEndBeforePause;
        watchApply({ id: 'pr-7', src: 'c', n: 7, wid: ST.wid, at: now + 4000, unit: 'kg', kind: 'log', item: it.u, set: it.sets[1].u, w: 60, r: 8 });
        const loggedWhilePaused = it.sets[1].done === true;

        // 3. Unknown command kind returns stale
        const unknownRes = watchApply({ id: 'unk-1', src: 'c', n: 8, wid: ST.wid, at: now + 5000, unit: 'kg', kind: 'no_such_cmd' });

        // 4. Cancel closes open cancel sheet, clears gp_wip, never touches history, navigates home, posts ended:cancelled, and makes queued commands behind it stale
        const histBefore = ST.history.length;
        const cancelWid = ST.wid;
        openCancelWorkoutSheet();
        const sheetWasOpen = gid('cancelwo-sheet').style.display === 'block';
        window.__WATCH_EVENTS = [];
        window.__WATCH_QUEUE = [
          { id: 'c-1', src: 'c', n: 9, wid: cancelWid, at: now + 6000, unit: 'kg', kind: 'cancel' },
          { id: 'c-2', src: 'c', n: 10, wid: cancelWid, at: now + 7000, unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 65, r: 10 }
        ];
        await window.gpWatchWake();
        const afterCancel = {
          day: ST.day,
          wid: ST.wid,
          scr: watchActiveScreen(),
          wip: localStorage.getItem('gp_wip'),
          histLen: ST.history.length,
          sheetClosed: gid('cancelwo-sheet').style.display === 'none',
          endedCancelled: window.__WATCH_EVENTS.some(e => e.action === 'ended' && e.wid === cancelWid && e.how === 'cancelled'),
          ackedBoth: window.__WATCH_ACKED.includes('c-1') && window.__WATCH_ACKED.includes('c-2')
        };

        // 5. Cancel while overall rating (pendingRec) is pending
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, plannedSets: 1 }]);
        const pendWid = ST.wid;
        finishWoCore();
        const wasPending = !!ST.pendingRec;
        const pendCancelRes = watchApply({ id: 'cp-1', src: 'c2', n: 1, wid: pendWid, at: Date.now(), unit: 'kg', kind: 'cancel' });
        const pendAfter = { wasPending, res: pendCancelRes, day: ST.day, pendingRec: ST.pendingRec, histLen: ST.history.length, scr: watchActiveScreen() };

        // 6. Late cancel after workout was saved is stale and changes nothing
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60, plannedSets: 1 }]);
        const savedWid = ST.wid;
        finishWoCore();
        submitFeel('good', { fromWatch: true });
        const histAfterSave = ST.history.length;
        const lateCancelRes = watchApply({ id: 'cl-1', src: 'c3', n: 1, wid: savedWid, at: Date.now(), unit: 'kg', kind: 'cancel' });
        const lateAfter = { res: lateCancelRes, histUnchanged: ST.history.length === histAfterSave, lastHow: watchFindLast(savedWid)?.how };

        // 7. Cancel blocked ('later') by dayedit
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        openMidWorkoutEdit();
        const blockedCancelRes = watchApply({ id: 'cb-1', src: 'c4', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'cancel' });
        closeDayEdit();

        return {
          wsBefore: { paused: wsBefore.paused, pausedAt: wsBefore.pausedAt, pausedMs: wsBefore.pausedMs },
          rPause1, rPause2, rResume1, rResume2,
          wsPaused: { paused: wsPaused.paused, pausedAt: wsPaused.pausedAt },
          wsResumed: { paused: wsResumed.paused, pausedAt: wsResumed.pausedAt, pausedMs: wsResumed.pausedMs },
          pauseBtnWhilePaused, pauseBtnWhileRunning, elapsedAfterResume, pauseIntervalActive,
          restStillRunning, loggedWhilePaused, unknownRes,
          histBefore, sheetWasOpen, afterCancel, pendAfter, lateAfter, blockedCancelRes
        };
      });

      assert.deepEqual(res.wsBefore, { paused: false, pausedAt: null, pausedMs: 0 }, `${engineName}: initial watchState pause fields`);
      assert.equal(res.rPause1, 'ok');
      assert.equal(res.rPause2, 'ok');
      assert.equal(res.rResume1, 'ok');
      assert.equal(res.rResume2, 'ok');
      assert.equal(res.wsPaused.paused, true, `${engineName}: watchState reports paused`);
      assert.ok(typeof res.wsPaused.pausedAt === 'number', `${engineName}: watchState reports pausedAt`);
      assert.equal(res.wsResumed.paused, false, `${engineName}: watchState reports resumed`);
      assert.equal(res.wsResumed.pausedAt, null, `${engineName}: watchState clears pausedAt`);
      assert.equal(res.wsResumed.pausedMs, 120000, `${engineName}: 2 min pause recorded despite late arrival`);
      assert.ok(Math.abs(res.elapsedAfterResume - 480) <= 2, `${engineName}: elapsed should be ~480s, got ${res.elapsedAfterResume}`);
      assert.ok(res.pauseBtnWhilePaused.includes('ti-player-play'), `${engineName}: iPhone pause icon flips to play`);
      assert.ok(res.pauseBtnWhileRunning.includes('ti-player-pause'), `${engineName}: iPhone pause icon flips back to pause`);
      assert.equal(res.pauseIntervalActive, true, `${engineName}: resume restarts elapsed interval`);
      assert.equal(res.restStillRunning, true, `${engineName}: pause during rest keeps rest countdown running`);
      assert.equal(res.loggedWhilePaused, true, `${engineName}: sets can still be logged while paused`);
      assert.equal(res.unknownRes, 'stale', `${engineName}: unknown command kind returns stale`);
      assert.equal(res.sheetWasOpen, true);
      assert.equal(res.afterCancel.day, null);
      assert.equal(res.afterCancel.wid, null);
      assert.equal(res.afterCancel.scr, 'home');
      assert.equal(res.afterCancel.wip, null);
      assert.equal(res.afterCancel.histLen, res.histBefore, `${engineName}: cancel never touches history`);
      assert.equal(res.afterCancel.sheetClosed, true, `${engineName}: cancel closes open cancel sheet`);
      assert.equal(res.afterCancel.endedCancelled, true, `${engineName}: cancel posts ended:cancelled`);
      assert.equal(res.afterCancel.ackedBoth, true, `${engineName}: commands behind cancel are stale and acked`);
      assert.equal(res.pendAfter.wasPending, true);
      assert.equal(res.pendAfter.res, 'ok');
      assert.equal(res.pendAfter.day, null);
      assert.equal(res.pendAfter.pendingRec, null);
      assert.equal(res.pendAfter.scr, 'home');
      assert.equal(res.pendAfter.histLen, res.histBefore, `${engineName}: cancel while pendingRec never touches history`);
      assert.equal(res.lateAfter.res, 'stale', `${engineName}: late cancel after save returns stale`);
      assert.equal(res.lateAfter.histUnchanged, true);
      assert.equal(res.lateAfter.lastHow, 'saved');
      assert.equal(res.blockedCancelRes, 'later', `${engineName}: cancel blocked by dayedit`);

      // T7 #1, #9, #11: watchProfileDirty uses SETTINGS_ORIG; gpWatchStartDay undoes start completely when gp_wip fails; late pause/resume is a no-op
      const t7 = await page.evaluate(() => {
        // #1: watchProfileDirty stays false after external CFG change if user didn't edit
        ST.day = null; ST.wid = null; ST.pendingRec = null;
        openSettings(); ss('setprofile');
        CFG.bw = 81; CFG.ht = 180;
        const dirtyAfterExternal = watchProfileDirty();
        ss('home');

        // #9: gpWatchStartDay with failing gp_wip undoes start completely, sends no cancel, returns not_saved, keeps alert
        window.__WATCH_EVENTS = [];
        const origLsSave = window.lsSave;
        window.lsSave = (k, v) => { if (k === 'gp_wip') throw new Error('quota'); return origLsSave(k, v); };
        const startFail = gpWatchStartDay('push', 'req-fail-wip', Date.now());
        window.lsSave = origLsSave;
        const afterFailStart = {
          res: startFail,
          day: ST.day,
          wid: ST.wid,
          scr: watchActiveScreen(),
          sentCancel: window.__WATCH_EVENTS.some(e => e.action === 'ended' && e.how === 'cancelled'),
          alertVisible: gid('save-alert') && gid('save-alert').style.display !== 'none'
        };
        saveOK('wip'); // clean up after check

        // #11: Late pause/resume before end of recorded pause or start of running pause is a no-op 'ok'
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        const t0 = Date.now() - 300000;
        ST.t0 = t0; ST.pauses = [{ at: t0 + 60000, ms: 60000 }]; ST.paused = false; ST.pausedAt = null;
        const rLatePause = watchApply({ id: 'lp-1', src: 'lp', n: 1, wid: ST.wid, at: t0 + 90000, unit: 'kg', kind: 'pause' });
        const stayedRunning = !ST.paused;
        ST.paused = true; ST.pausedAt = t0 + 200000;
        const rLateResume = watchApply({ id: 'lr-1', src: 'lp', n: 2, wid: ST.wid, at: t0 + 180000, unit: 'kg', kind: 'resume' });
        const stayedPaused = ST.paused && ST.pausedAt === t0 + 200000;
        doCancelWorkout();
        return { dirtyAfterExternal, afterFailStart, rLatePause, stayedRunning, rLateResume, stayedPaused };
      });
      assert.equal(t7.dirtyAfterExternal, false, `${engineName}: watchProfileDirty must use remembered values`);
      assert.deepEqual(t7.afterFailStart.res, { ok: false, why: 'not_saved' }, `${engineName}: gpWatchStartDay returns not_saved when gp_wip fails`);
      assert.equal(t7.afterFailStart.day, null, `${engineName}: gpWatchStartDay undoes ST.day`);
      assert.equal(t7.afterFailStart.wid, null, `${engineName}: gpWatchStartDay undoes ST.wid`);
      assert.equal(t7.afterFailStart.scr, 'home', `${engineName}: gpWatchStartDay returns to Home`);
      assert.equal(t7.afterFailStart.sentCancel, false, `${engineName}: gpWatchStartDay must not send ended:cancelled`);
      assert.equal(t7.afterFailStart.alertVisible, true, `${engineName}: failed-save alert stays visible`);
      assert.equal(t7.rLatePause === 'ok' && t7.stayedRunning, true, `${engineName}: late pause before recorded pause end is a no-op ok`);
      assert.equal(t7.rLateResume === 'ok' && t7.stayedPaused, true, `${engineName}: late resume before running pause start is a no-op ok`);

      // T8: hold target in state + tgt applied/invalid/missing + days/start from #s-sum
      const t8 = await page.evaluate(() => {
        // 1. hold target in watchState + tgt applied/invalid/missing
        ST.history = [];
        startDay('push', [{ name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it = ST.sd[0];
        const ws0 = watchState();
        const defaultTarget = ws0.items[0].target;
        const rApply = watchApply({ id: 'ht-1', src: 'ht', n: 1, wid: ST.wid, at: Date.now(), unit: 'kg', kind: 'log', item: it.u, set: it.sets[0].u, w: 0, r: 50, tgt: 50 });
        const afterValid = it.holdTarget;
        const rBad = watchApply({ id: 'ht-2', src: 'ht', n: 2, wid: ST.wid, at: Date.now() + 1000, unit: 'kg', kind: 'log', item: it.u, set: it.sets[1].u, w: 0, r: 20, tgt: 12.5 });
        const afterInvalid = it.holdTarget;
        const ws1 = watchState();
        const targetAfter = ws1.items[0].target;

        // 2. Finish on watch -> #s-sum -> gpWatchDays() closes summary to Home (unless share preview is open)
        if (ST.restEnd) watchEndRestQuiet(true);
        ST.pendingRec = buildRec(Date.now());
        submitFeel('good', { fromWatch: true });
        const scrAfterWatchFinish = watchActiveScreen();
        gid('share-preview-wrap').style.display = 'block';
        const daysWithShare = gpWatchDays();
        const scrWithShare = watchActiveScreen();
        gid('share-preview-wrap').style.display = 'none';
        const daysFromWatchSum = gpWatchDays();
        const scrAfterWatchDays = watchActiveScreen();

        // 3. Finish on iPhone -> #s-sum -> gpWatchDays() keeps #s-sum open; gpWatchStartDay() leaves to workout
        startDay('push', [{ name: 'Barbell bench press', mg: 'chest', equip: 'barbell', baseW: 60 }]);
        ST.pendingRec = buildRec(Date.now());
        submitFeel('good');
        const daysFromPhoneSum = gpWatchDays();
        const scrAfterPhoneDays = watchActiveScreen();
        const startFromPhoneSum = gpWatchStartDay('push', 'req-sum-start', Date.now());
        const scrAfterStart = watchActiveScreen();
        if (ST.day) doCancelWorkout();

        return {
          defaultTarget, rApply, afterValid, rBad, afterInvalid, targetAfter,
          scrAfterWatchFinish, daysWithShareOk: daysWithShare.ok, scrWithShare,
          daysFromWatchSumOk: daysFromWatchSum.ok, scrAfterWatchDays,
          daysFromPhoneSumOk: daysFromPhoneSum.ok, scrAfterPhoneDays,
          startFromPhoneSumOk: startFromPhoneSum.ok, scrAfterStart
        };
      });
      assert.equal(t8.defaultTarget, 30, `${engineName}: T8 hold target defaults to 30`);
      assert.equal(t8.rApply, 'ok');
      assert.equal(t8.afterValid, 50, `${engineName}: T8 valid tgt applied to item.holdTarget`);
      assert.equal(t8.rBad, 'ok');
      assert.equal(t8.afterInvalid, 50, `${engineName}: T8 invalid non-integer tgt ignored`);
      assert.equal(t8.targetAfter, 50, `${engineName}: T8 watchState carries updated target`);
      assert.equal(t8.scrAfterWatchFinish, 'sum');
      assert.equal(t8.daysWithShareOk, true);
      assert.equal(t8.scrWithShare, 'sum', `${engineName}: T8 share preview keeps summary open`);
      assert.equal(t8.daysFromWatchSumOk, true, `${engineName}: T8 gpWatchDays succeeds from sum`);
      assert.equal(t8.scrAfterWatchDays, 'home', `${engineName}: T8 watch-finished summary goes Home on days request`);
      assert.equal(t8.daysFromPhoneSumOk, true, `${engineName}: T8 gpWatchDays succeeds from iPhone sum`);
      assert.equal(t8.scrAfterPhoneDays, 'sum', `${engineName}: T8 iPhone-finished summary stays open on days request`);
      assert.equal(t8.startFromPhoneSumOk, true, `${engineName}: T8 gpWatchStartDay succeeds from sum`);
      assert.equal(t8.scrAfterStart, 'wo', `${engineName}: T8 start from sum enters workout`);

      // T10 #8 & #11: holdSet in watchState, watch log cancels iPhone hold on same set, share preview cleared
      const t10 = await page.evaluate(() => {
        startDay('push', [{ name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it = ST.sd[0];
        const s0 = it.sets[0];
        toggleHold(0);
        const wsHolding = watchState();
        const holdSetWhileRunning = wsHolding.holdSet;
        const cmd = { id: 't10-hlog', src: 'W', n: 1, wid: ST.wid, at: Date.now(), kind: 'log', unit: 'kg', item: it.u, set: s0.u, w: 0, r: 22, tgt: 30 };
        const resLog = watchApply(cmd);
        const holdAfterLog = HOLD_SET_U;
        const loggedR = s0.r;
        const loggedDone = !!s0.done;
        const wsAfter = watchState();

        // T10 #11: share preview hidden and blob URL revoked on leaving summary and on new summary
        const revoked = [];
        const origRevoke = URL.revokeObjectURL;
        URL.revokeObjectURL = (u) => { revoked.push(u); };
        SHARE_PREVIEW_URL = 'blob:t10-1';
        gid('share-preview-img').src = 'blob:t10-1';
        gid('share-preview-wrap').style.display = 'block';
        ST.pendingRec = buildRec(Date.now());
        submitFeel('good');
        const hiddenOnNewSum = gid('share-preview-wrap').style.display === 'none' && revoked.includes('blob:t10-1');

        SHARE_PREVIEW_URL = 'blob:t10-2';
        gid('share-preview-img').src = 'blob:t10-2';
        gid('share-preview-wrap').style.display = 'block';
        ss('home');
        const hiddenOnLeave = gid('share-preview-wrap').style.display === 'none' && revoked.includes('blob:t10-2');
        URL.revokeObjectURL = origRevoke;
        if (ST.day) doCancelWorkout();

        return {
          expectedSetU: s0.u,
          holdSetWhileRunning,
          resLog,
          holdAfterLog,
          loggedR,
          loggedDone,
          holdSetAfter: wsAfter.holdSet,
          hiddenOnNewSum,
          hiddenOnLeave
        };
      });
      assert.equal(t10.holdSetWhileRunning, t10.expectedSetU, `${engineName}: T10 #8 watchState reports holdSet while iPhone holds`);
      assert.equal(t10.resLog, 'ok', `${engineName}: T10 #8 watch log for held set applies cleanly instead of later`);
      assert.equal(t10.holdAfterLog, null, `${engineName}: T10 #8 iPhone hold timer cleared after watch log`);
      assert.equal(t10.loggedDone && t10.loggedR === 22, true, `${engineName}: T10 #8 watch log wins with its reps`);
      assert.equal(t10.holdSetAfter, null, `${engineName}: T10 #8 holdSet cleared after watch log`);
      assert.equal(t10.hiddenOnNewSum, true, `${engineName}: T10 #11 share preview hidden and revoked on new summary`);
      assert.equal(t10.hiddenOnLeave, true, `${engineName}: T10 #11 share preview hidden and revoked on leaving summary`);

      await ctx.close();
      passed++;
    }

    // 52. T11: shared hold auto-log, late unlock, duplicate finish, holdStart/holdStop, real pause/resume
    {
      const { ctx, page } = await openApp(browser);
      const t11 = await page.evaluate(() => {
        const now = Date.now();
        startDay('push', [{ name: 'Forearm plank', mg: 'core', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it = ST.sd[0];
        const s0 = it.sets[0];
        const s1 = it.sets[1];
        const sLast = it.sets[it.sets.length - 1];

        // 1. holdStart command starts hold and watchState carries holdSet/holdStart/holdTarget
        const hsCmd = { id: 't11-hs1', src: 'W', n: 1, wid: ST.wid, at: now, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, target: 40 };
        const hsRes = watchApply(hsCmd);
        const ws1 = watchState();
        const blockDuringHold = watchBlock();

        // 2. holdStop early fills real seconds, leaves set undone
        const hStopRes = watchApply({ id: 't11-hstop1', src: 'W', n: 2, wid: ST.wid, at: now + 15000, kind: 'holdStop', unit: 'kg', set: s0.u, secs: 15 });
        const afterEarlyStop = { done: !!s0.done, r: s0.r, holdSet: HOLD_SET_U };

        // 3. Auto-log at zero logs r = target and starts rest anchored at hold end
        toggleHold(0);
        const holdEnd = HOLD_START + HOLD_TARGET * 1000;
        HOLD_START = now - 30000;
        HOLD_TARGET = 30;
        const done1 = completeRunningHold(now, { silent: true });
        const s0AfterAuto = { done: !!s0.done, r: s0.r, restEnd: ST.restEnd, restStart: ST.restInfo && ST.restInfo.startedAt };
        // Calling completeRunningHold again or watch log for same set never un-logs
        const done2 = completeRunningHold(now + 1000, { silent: true });
        const dupLog = watchApply({ id: 't11-dup', src: 'W', n: 3, wid: ST.wid, at: now + 1000, kind: 'log', unit: 'kg', item: it.u, set: s0.u, w: 0, r: 30, tgt: 30 });
        const stillDone = !!s0.done;

        // 4. Late unlock after rest ended advances past rest quietly
        watchEndRestQuiet(true);
        HOLD_IDX = 1; HOLD_ITEM_U = it.u; HOLD_SET_U = s1.u;
        HOLD_START = now - 200000; HOLD_TARGET = 30;
        completeRunningHold(now - 170000, { silent: true });
        const restAfterLate = ST.restEnd;
        const s1DoneAfterLate = !!s1.done;

        // 5. Real pause freezes hold and rest; resume shifts all three
        if (ST.restEnd) watchEndRestQuiet(true);
        ss('rest', true);
        const sLastNew = { u: it.u + '-t11x', t: 'x', w: 0, r: 30, done: false };
        it.sets.push(sLastNew);
        const lastIdx = it.sets.length - 1;
        const sLast2 = it.sets[lastIdx];
        HOLD_IDX = lastIdx; HOLD_ITEM_U = it.u; HOLD_SET_U = sLast2.u;
        HOLD_START = now - 5000; HOLD_TARGET = 30;
        ST.restEnd = now + 60000; ST.restTotal = 60; ST.restInfo = { si: 1, done: s1, next: sLast2, isLastSet: false, ssReturn: null, setU: s1.u, startedAt: now };
        const t0Before = ST.t0;
        const pAt = now + 1000;
        applyWoPause(pAt);
        const frozenHold = HOLD_START;
        const frozenRest = ST.restEnd;
        // Auto-log must do nothing while paused
        const autoWhilePaused = completeRunningHold(pAt + 50000, { silent: true });
        // Resume after 20s shifts t0, holdStart, restStart, restEnd
        const rAt = pAt + 20000;
        applyWoResume(rAt);
        const shiftsOk = (ST.t0 - t0Before === 20000) && (HOLD_START - frozenHold === 20000) && (ST.restEnd - frozenRest === 20000) && (ST.restInfo.startedAt === now + 20000);

        // 6. Pause -> saveInProgress -> restoreInProgress keeps paused hold & rest
        applyWoPause(rAt + 5000);
        const savedHoldStart = HOLD_START;
        const savedRestEnd = ST.restEnd;
        saveInProgress();
        clearHoldTimer(); clearInterval(ST.rt); clearInterval(ST.et); ST.rt = null; ST.et = null;
        ST.day = null; ST.paused = false; ST.restEnd = null;
        restoreInProgress();
        const restoredOk = ST.paused && HOLD_START === savedHoldStart && ST.restEnd === savedRestEnd && ST.rt === null && HOLD_TIMER === null;
        const restoredDebug = { paused: ST.paused, holdMatch: HOLD_START === savedHoldStart, holdStart: HOLD_START, savedHoldStart, wipRaw: JSON.parse(localStorage.getItem('gp_wip')||'{}').holdStart, restMatch: ST.restEnd === savedRestEnd, rt: ST.rt, holdTimer: HOLD_TIMER };

        // 7. Log while paused resumes first
        const logWhilePausedRes = watchApply({ id: 't11-lp', src: 'W', n: 4, wid: ST.wid, at: rAt + 15000, kind: 'log', unit: 'kg', item: it.u, set: sLast2.u, w: 0, r: 30, tgt: 30 });
        const liveLast = ST.sd[0].sets.find(x => x && x.u === sLast2.u);
        const resumedByLog = !ST.paused && !!(liveLast && liveLast.done);

        // 8. watchDayStrings includes start and back
        const dStr = watchDayStrings();
        const hasStartBack = !!(dStr.start && dStr.back);

        doCancelWorkout();
        return {
          hsRes, holdSet: ws1.holdSet, holdTarget: ws1.holdTarget, holdStartMatches: ws1.holdStart === now, blockDuringHold,
          hStopRes, afterEarlyStop,
          done1, s0AfterAuto, done2, dupLog, stillDone,
          restAfterLate, s1DoneAfterLate,
          autoWhilePaused, shiftsOk, restoredOk, restoredDebug,
          logWhilePausedRes, resumedByLog, hasStartBack,
          expectedSetU: s0.u
        };
      });
      assert.equal(t11.hsRes, 'ok', `${engineName}: T11 holdStart ok`);
      assert.equal(t11.holdSet, t11.expectedSetU, `${engineName}: T11 watchState carries holdSet`);
      assert.equal(t11.holdTarget, 40, `${engineName}: T11 watchState carries holdTarget`);
      assert.equal(t11.holdStartMatches, true, `${engineName}: T11 watchState carries holdStart`);
      assert.equal(t11.blockDuringHold, null, `${engineName}: T11 hold does not block watch`);
      assert.equal(t11.hStopRes, 'ok', `${engineName}: T11 holdStop ok`);
      assert.equal(t11.afterEarlyStop.done, false, `${engineName}: T11 early stop leaves set undone`);
      assert.equal(t11.afterEarlyStop.r, 15, `${engineName}: T11 early stop fills real seconds`);
      assert.equal(t11.afterEarlyStop.holdSet, null, `${engineName}: T11 early stop clears hold`);
      assert.equal(t11.done1, true, `${engineName}: T11 completeRunningHold succeeds once`);
      assert.equal(t11.s0AfterAuto.done && t11.s0AfterAuto.r === 30, true, `${engineName}: T11 auto-log sets done with r = target`);
      assert.equal(t11.done2, false, `${engineName}: T11 second completeRunningHold is a no-op`);
      assert.equal(t11.dupLog, 'dup', `${engineName}: T11 second watch log is dup`);
      assert.equal(t11.stillDone, true, `${engineName}: T11 set is never un-logged`);
      assert.equal(t11.s1DoneAfterLate, true, `${engineName}: T11 late unlock logs hold`);
      assert.equal(t11.restAfterLate, null, `${engineName}: T11 late unlock after rest ends rest quietly`);
      assert.equal(t11.autoWhilePaused, false, `${engineName}: T11 hold does not auto-log while paused`);
      assert.equal(t11.shiftsOk, true, `${engineName}: T11 resume shifts workout, hold, and rest`);
      assert.equal(t11.restoredOk, true, `${engineName}: T11 reload keeps paused hold and rest frozen: ${JSON.stringify(t11.restoredDebug)}`);
      assert.equal(t11.logWhilePausedRes, 'ok', `${engineName}: T11 log while paused succeeds`);
      assert.equal(t11.resumedByLog, true, `${engineName}: T11 log while paused resumes first`);
      assert.equal(t11.hasStartBack, true, `${engineName}: T11 watchDayStrings has start and back`);
      await ctx.close();
      passed++;
    }

    // 53. T12: holdPause/holdResume/holdReset, 0s no Log button, pause twice then zero, reload while paused,
    // workout pause combined, offline order, leave exercise fills real time, holdStart screen navigation (#2)
    {
      const { ctx, page } = await openApp(browser);
      const t12 = await page.evaluate(() => {
        CFG.watchOn = true;
        CFG.prefRest = 90;
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it = ST.sd[0], s0 = it.sets[0], s1 = it.sets[1];
        const t0 = Date.now() - 60000;

        // 1. holdStart -> holdPause at 10s -> reload -> workout pause/resume leaves hold paused
        const rStart = watchApply({ id: 't12-s', src: 'W', n: 1, wid: ST.wid, at: t0, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, target: 30 });
        const rPause1 = watchApply({ id: 't12-p1', src: 'W', n: 2, wid: ST.wid, at: t0 + 10000, kind: 'holdPause', unit: 'kg', set: s0.u });
        const wsPaused = watchState();
        const pause1Ok = rStart === 'ok' && rPause1 === 'ok' && wsPaused.holdSet === s0.u && wsPaused.holdPaused === true && wsPaused.holdStart === null && wsPaused.holdHeldMs === 10000;

        // Save/restore while hold is paused
        saveInProgress();
        clearHoldTimer();
        ST.day = null;
        restoreInProgress();
        const reloadPausedOk = HOLD_PAUSED === true && HOLD_START === null && HOLD_HELD_MS === 10000 && HOLD_SET_U === s0.u && HOLD_TARGET === 30;

        // Workout pause + resume leaves a self-paused hold paused
        applyWoPause(t0 + 15000);
        applyWoResume(t0 + 25000);
        const woPauseLeavesHoldPaused = HOLD_PAUSED === true && HOLD_START === null && HOLD_HELD_MS === 10000;

        // 2. Resume hold at +25s, pause again at +30s (15s total held), then out-of-date pause ignored
        const rResume1 = watchApply({ id: 't12-r1', src: 'W', n: 3, wid: ST.wid, at: t0 + 25000, kind: 'holdResume', unit: 'kg', set: s0.u });
        const rPause2 = watchApply({ id: 't12-p2', src: 'W', n: 4, wid: ST.wid, at: t0 + 30000, kind: 'holdPause', unit: 'kg', set: s0.u });
        const rPauseStale = watchApply({ id: 't12-ps', src: 'W', n: 5, wid: ST.wid, at: t0 + 5000, kind: 'holdPause', unit: 'kg', set: s0.u });
        const pause2Ok = rResume1 === 'ok' && rPause2 === 'ok' && rPauseStale === 'ok' && HOLD_PAUSED === true && HOLD_HELD_MS === 15000;

        // Paused bar renders Continue, Log 0:15, Reset
        ss('wo'); renderEx();
        const bar15 = document.querySelector('.sr-hold-bar');
        const bar15Text = bar15 ? bar15.textContent : '';
        const hasLog15 = bar15Text.includes('0:15') && bar15Text.includes(t('hold_continue_btn')) && bar15Text.includes(t('hold_reset_btn'));

        // 3. Resume and complete at zero (15s remaining from t0+40s -> ends at t0+55s)
        watchApply({ id: 't12-r2', src: 'W', n: 6, wid: ST.wid, at: t0 + 40000, kind: 'holdResume', unit: 'kg', set: s0.u });
        const autoDone = completeRunningHold(t0 + 55000, { silent: true });
        const s0Live = ST.sd[0].sets.find(x => x.u === s0.u);
        const zeroAfterTwoPausesOk = autoDone && s0Live && s0Live.done && s0Live.r === 30 && HOLD_SET_U === null;

        // 4. 0 seconds held: no Log button
        watchEndRestQuiet(true);
        watchApply({ id: 't12-z0', src: 'W', n: 7, wid: ST.wid, at: t0 + 56000, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        watchApply({ id: 't12-zp', src: 'W', n: 8, wid: ST.wid, at: t0 + 56400, kind: 'holdPause', unit: 'kg', set: s1.u });
        ss('wo'); renderEx();
        const bar0Btns = document.querySelectorAll('.sr-hold-bar button').length;
        const bar0Text = document.querySelector('.sr-hold-bar')?.textContent || '';
        const noLogAtZero = bar0Btns === 2 && !bar0Text.includes('0:00');

        // 5. Reset clears hold and leaves set undone
        const rReset = watchApply({ id: 't12-rs', src: 'W', n: 9, wid: ST.wid, at: t0 + 57000, kind: 'holdReset', unit: 'kg', set: s1.u });
        const s1AfterReset = ST.sd[0].sets.find(x => x.u === s1.u);
        const resetOk = rReset === 'ok' && HOLD_SET_U === null && !HOLD_PAUSED && s1AfterReset && !s1AfterReset.done && s1AfterReset.r === 0;

        // 6. Leaving exercise with paused hold fills real time (not logged)
        watchApply({ id: 't12-lv1', src: 'W', n: 10, wid: ST.wid, at: t0 + 58000, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        watchApply({ id: 't12-lv2', src: 'W', n: 11, wid: ST.wid, at: t0 + 65000, kind: 'holdPause', unit: 'kg', set: s1.u });
        finishRunningHold();
        const s1AfterLeave = ST.sd[0].sets.find(x => x.u === s1.u);
        const leaveOk = HOLD_SET_U === null && s1AfterLeave && !s1AfterLeave.done && s1AfterLeave.r === 7;

        // 7. Review finding #2: holdStart on rest/exfeel/fsw navigates to wo; on cal does not
        const now2 = Date.now();
        ss('rest');
        watchApply({ id: 't12-nav1', src: 'W', n: 12, wid: ST.wid, at: now2, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        const fromRest = watchActiveScreen();
        resetRunningHold();

        ss('exfeel');
        watchApply({ id: 't12-nav2', src: 'W', n: 13, wid: ST.wid, at: now2, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        const fromExfeel = watchActiveScreen();
        resetRunningHold();

        ss('fsw');
        watchApply({ id: 't12-nav3', src: 'W', n: 14, wid: ST.wid, at: now2, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        const fromFsw = watchActiveScreen();
        resetRunningHold();

        ss('home');
        watchApply({ id: 't12-nav4', src: 'W', n: 15, wid: ST.wid, at: now2, kind: 'holdStart', unit: 'kg', item: it.u, set: s1.u, target: 30 });
        const fromHome = watchActiveScreen();
        const woScreenStaged = ST.woScreen;

        // 8. Old gp_wip without holdPaused still loads as running
        const oldWip = JSON.parse(localStorage.getItem('gp_wip') || '{}');
        delete oldWip.holdPaused; delete oldWip.holdHeldMs;
        oldWip.holdItemU = it.u; oldWip.holdSetU = s1.u; oldWip.holdStart = Date.now(); oldWip.holdTarget = 30;
        localStorage.setItem('gp_wip', JSON.stringify(oldWip));
        clearHoldTimer(); ST.day = null;
        restoreInProgress();
        const oldWipOk = HOLD_SET_U === s1.u && HOLD_PAUSED === false && HOLD_HELD_MS === 0 && HOLD_START !== null;

        doCancelWorkout();
        return {
          pause1Ok, reloadPausedOk, woPauseLeavesHoldPaused, pause2Ok, hasLog15,
          zeroAfterTwoPausesOk, noLogAtZero, resetOk, leaveOk,
          fromRest, fromExfeel, fromFsw, fromHome, woScreenStaged, oldWipOk
        };
      });
      assert.equal(t12.pause1Ok, true, `${engineName}: T12 holdPause sets holdPaused and holdHeldMs`);
      assert.equal(t12.reloadPausedOk, true, `${engineName}: T12 reload preserves paused hold`);
      assert.equal(t12.woPauseLeavesHoldPaused, true, `${engineName}: T12 workout resume leaves self-paused hold paused`);
      assert.equal(t12.pause2Ok, true, `${engineName}: T12 second holdPause accumulates held time and ignores stale pause`);
      assert.equal(t12.hasLog15, true, `${engineName}: T12 paused bar shows Continue, Log 0:15, Reset`);
      assert.equal(t12.zeroAfterTwoPausesOk, true, `${engineName}: T12 resume after two pauses completes at zero`);
      assert.equal(t12.noLogAtZero, true, `${engineName}: T12 0 seconds held shows no Log button`);
      assert.equal(t12.resetOk, true, `${engineName}: T12 reset clears hold and leaves set undone`);
      assert.equal(t12.leaveOk, true, `${engineName}: T12 leaving exercise fills real held seconds without logging`);
      assert.equal(t12.fromRest, 'wo', `${engineName}: T12 holdStart from rest navigates to wo`);
      assert.equal(t12.fromExfeel, 'wo', `${engineName}: T12 holdStart from exfeel navigates to wo`);
      assert.equal(t12.fromFsw, 'wo', `${engineName}: T12 holdStart from fsw navigates to wo`);
      assert.equal(t12.fromHome, 'home', `${engineName}: T12 holdStart from home stays on home`);
      assert.equal(t12.woScreenStaged, 'wo', `${engineName}: T12 holdStart from home stages woScreen`);
      assert.equal(t12.oldWipOk, true, `${engineName}: T12 old gp_wip without holdPaused loads as running`);
      await ctx.close();
      passed++;
    }

    // 54. T13: batch holdStart replay, holdId identity & endedHoldIds, restore screen, paused add/skip/log, finishWoCore clears rest
    {
      const { ctx, page } = await openApp(browser);
      const t13 = await page.evaluate(async () => {
        CFG.watchOn = true;
        CFG.prefRest = 90;
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it = ST.sd[0], s0 = it.sets[0], s1 = it.sets[1];
        const t0 = Date.now() - 120000;

        // #1: holdStart past deadline + holdPause at +5s in the same batch pauses at 5s instead of auto-completing
        const r1s = watchApply({ id: 't13-1s', src: 'W', n: 1, wid: ST.wid, at: t0, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, holdId: 'h-batch1', target: 30 });
        const r1p = watchApply({ id: 't13-1p', src: 'W', n: 2, wid: ST.wid, at: t0 + 5000, kind: 'holdPause', unit: 'kg', set: s0.u, holdId: 'h-batch1' });
        const batchPauseOk = r1s === 'ok' && r1p === 'ok' && !s0.done && HOLD_PAUSED === true && HOLD_HELD_MS === 5000 && HOLD_ID === 'h-batch1';

        // #2: mismatched holdId is ignored (confirmed, no effect); reset records endedHoldId; late command can't revive
        const rWrong = watchApply({ id: 't13-2w', src: 'W', n: 3, wid: ST.wid, at: t0 + 6000, kind: 'holdReset', unit: 'kg', set: s0.u, holdId: 'h-other' });
        const wrongIgnored = rWrong === 'ok' && HOLD_ID === 'h-batch1' && HOLD_PAUSED === true;
        const rWrongLog = watchApply({ id: 't13-2wl', src: 'W', n: 4, wid: ST.wid, at: t0 + 7000, kind: 'log', unit: 'kg', item: it.u, set: s0.u, holdId: 'h-other', w: 0, r: 12 });
        const wrongLogIgnored = rWrongLog === 'ok' && !s0.done && HOLD_ID === 'h-batch1';
        const rRst = watchApply({ id: 't13-2r', src: 'W', n: 5, wid: ST.wid, at: t0 + 8000, kind: 'holdReset', unit: 'kg', set: s0.u, holdId: 'h-batch1' });
        const rRevive = watchApply({ id: 't13-2rv', src: 'W', n: 6, wid: ST.wid, at: t0 + 9000, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, holdId: 'h-batch1', target: 30 });
        const noReviveOk = rRst === 'ok' && rRevive === 'ok' && HOLD_ID === null && ST.endedHoldIds.includes('h-batch1');

        // Normal log without holdId works; older command without holdId works
        const rLegacyStart = watchApply({ id: 't13-2ls', src: 'W', n: 7, wid: ST.wid, at: Date.now(), kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, target: 30 });
        const rLegacyPause = watchApply({ id: 't13-2lp', src: 'W', n: 8, wid: ST.wid, at: Date.now() + 100, kind: 'holdPause', unit: 'kg', set: s0.u });
        const legacyOk = rLegacyStart === 'ok' && rLegacyPause === 'ok' && HOLD_PAUSED === true;
        const rManualLog = watchApply({ id: 't13-2ml', src: 'W', n: 9, wid: ST.wid, at: Date.now() + 200, kind: 'log', unit: 'kg', item: it.u, set: s0.u, w: 0, r: 15 });
        const manualLogOk = rManualLog === 'ok' && s0.done && s0.r === 15;

        // #5: add (+15s) on a paused workout resumes at tap time without calling endRest against Date.now() before adding
        const pStart = Date.now() - 100000;
        ST.restInfo = { si: 0, done: s0, next: s1, isLastSet: false, ssReturn: null, setU: s0.u, startedAt: pStart };
        ST.restEnd = pStart + 20000;
        ST.restTotal = 20;
        applyWoPause(pStart + 10000);
        const rAdd = watchApply({ id: 't13-5a', src: 'W', n: 10, wid: ST.wid, at: Date.now() - 5000, kind: 'add', unit: 'kg', ref: s0.u, secs: 15 });
        const pausedAddOk = rAdd === 'ok' && !ST.paused && ST.restEnd !== null && ST.restTotal === 35;

        // #8: finishWoCore clears restEnd and restInfo (and hold)
        finishWoCore();
        const finishClearsRestOk = ST.restEnd === null && ST.restInfo === null && ST.restExpired === null && HOLD_SET_U === null;

        // #4: hold completing during restore keeps resulting screen ('rest') instead of overwriting with saved 'wo'
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it2 = ST.sd[0], r0 = it2.sets[0];
        const rStart2 = Date.now() - 40000;
        HOLD_IDX = 0; HOLD_ITEM_U = it2.u; HOLD_SET_U = r0.u; HOLD_ID = 'h-rest'; HOLD_START = rStart2; HOLD_TARGET = 30; HOLD_HELD_MS = 0; HOLD_PAUSED = false;
        ss('wo');
        saveInProgress();
        clearHoldTimer(); ST.day = null;
        const prevWatchOn = CFG.watchOn; CFG.watchOn = false;
        restoreInProgress();
        CFG.watchOn = prevWatchOn;
        const restoreScr = watchActiveScreen();
        const restoreKeepsResultOk = restoreScr === 'rest' && ST.woScreen === 'rest';

        doCancelWorkout();
        return { batchPauseOk, wrongIgnored, wrongLogIgnored, noReviveOk, legacyOk, manualLogOk, pausedAddOk, finishClearsRestOk, restoreKeepsResultOk, restoreScr };
      });
      assert.equal(t13.batchPauseOk, true, `${engineName}: T13 #1 holdStart past deadline replays batch at tap times`);
      assert.equal(t13.wrongIgnored, true, `${engineName}: T13 #2 mismatched holdId on control is ignored`);
      assert.equal(t13.wrongLogIgnored, true, `${engineName}: T13 #2 mismatched holdId on hold-log is ignored`);
      assert.equal(t13.noReviveOk, true, `${engineName}: T13 #2 late holdStart cannot revive reset attempt`);
      assert.equal(t13.legacyOk, true, `${engineName}: T13 #2 commands without holdId keep existing behaviour`);
      assert.equal(t13.manualLogOk, true, `${engineName}: T13 #2 manual log without holdId still works`);
      assert.equal(t13.pausedAddOk, true, `${engineName}: T13 #5 add on paused workout does not endRest before applying`);
      assert.equal(t13.finishClearsRestOk, true, `${engineName}: T13 #8 finishWoCore clears restEnd and restInfo`);
      assert.equal(t13.restoreKeepsResultOk, true, `${engineName}: T13 #4 restore keeps hold-completion screen (got ${t13.restoreScr})`);
      await ctx.close();
      passed++;
    }

    // 55. T14: deferred overdue hold retry/timeout, replay guard + blocked retry, pause/finish advance, watchApplyLate endedHoldIds
    {
      const { ctx, page } = await openApp(browser);
      const t14 = await page.evaluate(async () => {
        const origWatchPost = window.gpWatchPost;
        const origSetTimeout = window.setTimeout;
        const origClearTimeout = window.clearTimeout;
        const origSetInterval = window.setInterval;
        const origSaveInProgress = window.saveInProgress;
        const origCompleteRunningHold = window.completeRunningHold;

        // --- Case 1: deferred overdue hold at restore waits for valid inbox answer ---
        CFG.watchOn = true;
        CFG.prefRest = 90;
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it1 = ST.sd[0], s10 = it1.sets[0];
        const overStart = Date.now() - 40000;
        HOLD_IDX = 0; HOLD_ITEM_U = it1.u; HOLD_SET_U = s10.u; HOLD_ID = 't14-h1'; HOLD_START = overStart; HOLD_TARGET = 30; HOLD_HELD_MS = 0; HOLD_PAUSED = false;
        saveInProgress();

        // Simulate reload with WATCH_READY = false and watchOn() = true
        clearHoldTimer(); ST.day = null;
        WATCH_READY = false;
        WATCH_RUN = null; WATCH_AGAIN = false;
        const restoreDeferred = restoreInProgress();
        const deferredFlagSet = typeof HOLD_DEFERRED_WATCH !== 'undefined' && HOLD_DEFERRED_WATCH === true;
        const notCompletedOnRestore = !ST.sd[0].sets[0].done && HOLD_SET_U === s10.u;

        // visibilitychange while deferred must NOT complete the overdue hold
        document.dispatchEvent(new Event('visibilitychange'));
        const visRespectedDeferred = !ST.sd[0].sets[0].done && HOLD_SET_U === s10.u;

        // Failed pull (null / reject) must NOT be treated as an empty inbox
        const scheduledDelays = [];
        window.setTimeout = (fn, ms, ...args) => {
          if (ms === 2000 || ms === 5000 || ms === 10000 || ms === 30000 || ms === 3000) {
            scheduledDelays.push(ms);
            return origSetTimeout(() => {}, 999999);
          }
          return origSetTimeout(fn, ms, ...args);
        };
        let pullMode = 'reject';
        window.gpWatchPost = (payload) => {
          if (payload && payload.action === 'pull') {
            if (pullMode === 'reject') return Promise.reject(new Error('bridge down'));
            if (pullMode === 'null') return Promise.resolve(null);
            if (pullMode === 'bad') return Promise.resolve({ ok: true });
            if (pullMode === 'empty') return Promise.resolve({ cmds: [] });
          }
          return Promise.resolve({ ok: true });
        };

        // Mark ready -> triggers watchWake/watchDrain; 1st fail (reject) keeps deferred & schedules 2000ms retry
        WATCH_READY = true;
        await watchWake();
        const afterFail1 = !ST.sd[0].sets[0].done && HOLD_DEFERRED_WATCH === true;
        // 2nd fail (null) schedules 5000ms retry
        pullMode = 'null';
        await watchWake();
        const afterFail2 = !ST.sd[0].sets[0].done && HOLD_DEFERRED_WATCH === true;
        // 3rd fail (invalid shape) schedules 10000ms retry
        pullMode = 'bad';
        await watchWake();
        const afterFail3 = !ST.sd[0].sets[0].done && HOLD_DEFERRED_WATCH === true;
        // 4th fail completes locally so it never stays at zero for good
        await watchWake();
        const afterFail4Completed = ST.sd[0].sets[0].done === true && ST.sd[0].sets[0].r === 30 && HOLD_DEFERRED_WATCH === false;

        // Logging by hand while deferred always works
        watchEndRestQuiet(true);
        const s11 = ST.sd[0].sets[1];
        HOLD_IDX = 1; HOLD_ITEM_U = it1.u; HOLD_SET_U = s11.u; HOLD_ID = 't14-h2'; HOLD_START = Date.now() - 40000; HOLD_TARGET = 30; HOLD_HELD_MS = 0; HOLD_PAUSED = false;
        saveInProgress();
        clearHoldTimer(); ST.day = null;
        WATCH_READY = false;
        restoreInProgress();
        const wasDeferredForManual = typeof HOLD_DEFERRED_WATCH !== 'undefined' && HOLD_DEFERRED_WATCH === true;
        dset(1);
        const manualWhileDeferredOk = ST.sd[0].sets[1].done === true && HOLD_DEFERRED_WATCH === false;

        window.setTimeout = origSetTimeout;
        window.clearTimeout = origClearTimeout;
        WATCH_READY = true;

        // --- Case 2: replay guard keeps timer unarmed during batch, and after blocked batch schedules retry ---
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it2 = ST.sd[0], s20 = it2.sets[0];
        let armedDuringDrain = 0;
        const origStartHoldTimer = window.startHoldTimerInterval;
        window.startHoldTimerInterval = function(i) {
          if (typeof WATCH_DRAINING !== 'undefined' && WATCH_DRAINING) armedDuringDrain++;
          return origStartHoldTimer.call(this, i);
        };
        const t2 = Date.now();
        let batchCmds = [
          { id: 't14-c1', src: 'W', n: 1, wid: ST.wid, at: t2 - 5000, kind: 'holdStart', unit: 'kg', item: it2.u, set: s20.u, holdId: 't14-b1', target: 30 },
          { id: 't14-c2', src: 'W', n: 2, wid: ST.wid, at: t2 - 3000, kind: 'pause', unit: 'kg' },
          { id: 't14-c3', src: 'W', n: 3, wid: ST.wid, at: t2 - 1000, kind: 'resume', unit: 'kg' }
        ];
        window.gpWatchPost = (payload) => {
          if (payload && payload.action === 'pull') return Promise.resolve({ cmds: batchCmds });
          return Promise.resolve({ ok: true });
        };
        await watchWake();
        const batchGuardOk = armedDuringDrain === 0 && HOLD_SET_U === s20.u && HOLD_TIMER !== null;

        // Blocked batch (failed gp_wip save) leaves timer unarmed and schedules retry
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it2b = ST.sd[0], s2b = it2b.sets[0];
        batchCmds = [
          { id: 't14-cb1', src: 'W', n: 1, wid: ST.wid, at: Date.now() - 1000, kind: 'holdStart', unit: 'kg', item: it2b.u, set: s2b.u, holdId: 't14-b2', target: 30 }
        ];
        const origLsSetItem = Storage.prototype.setItem; // WebKit ignores an override on localStorage itself
        let failWip = true;
        Storage.prototype.setItem = function (k, v) {
          if (failWip && k === 'gp_wip') throw new Error('quota');
          return origLsSetItem.call(this, k, v);
        };
        const retryDelays = [];
        window.setTimeout = (fn, ms, ...args) => {
          if (ms === 2000 || ms === 5000 || ms === 10000 || ms === 30000) {
            retryDelays.push(ms);
            return origSetTimeout(() => {}, 999999);
          }
          return origSetTimeout(fn, ms, ...args);
        };
        await watchWake();
        const blockedTimerUnarmed = HOLD_TIMER === null && SAVE_FAILS.wip === true;
        const blockedRetryScheduled = retryDelays.length > 0;
        // Its deadline passes while commands still wait: coming back to the app must not log the full target
        HOLD_START = Date.now() - 60000;
        const blockedDefers = HOLD_DEFERRED_WATCH === true;
        document.dispatchEvent(new Event('visibilitychange'));
        const blockedNotLogged = !s2b.done && HOLD_SET_U === s2b.u;
        Storage.prototype.setItem = origLsSetItem;
        window.setTimeout = origSetTimeout;
        window.startHoldTimerInterval = origStartHoldTimer;
        delete SAVE_FAILS.wip;

        // Watch switched off while the hold waits: it ends here instead of staying at zero
        watchReleaseDeferredHold();
        await new Promise(r => origSetTimeout(r, 150));
        const releasedOk = s2b.done === true && s2b.r === 30 && HOLD_DEFERRED_WATCH === false;

        // Finishing on the phone does not void an unlogged attempt; only Reset, Log and zero do
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        ST.endedHoldIds = [];
        toggleHold(0); const openId = HOLD_ID;
        finishRunningHold();
        const leftNotEnded = !ST.endedHoldIds.includes(openId);
        toggleHold(0); const resetId = HOLD_ID;
        resetRunningHold();
        const resetEnded = ST.endedHoldIds.includes(resetId);

        // --- Case 3: pause and finish advance overdue hold to tap time, then rest ended before at ---
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it3 = ST.sd[0], s30 = it3.sets[0];
        const t3 = Date.now() - 200000;
        // Start hold at t3 (target 30s -> ends at t3+30s -> rest 90s ends at t3+120s)
        watchApply({ id: 't14-3s', src: 'W', n: 1, wid: ST.wid, at: t3, kind: 'holdStart', unit: 'kg', item: it3.u, set: s30.u, holdId: 't14-p1', target: 30 });
        // Out-of-date pause (before a previous pause ended) stays ignored and does NOT complete hold
        ST.pauses = [{ at: t3 + 1000, ms: 5000 }];
        const rOldPause = watchApply({ id: 't14-3op', src: 'W', n: 2, wid: ST.wid, at: t3 + 4000, kind: 'pause', unit: 'kg' });
        const oldPauseIgnored = rOldPause === 'ok' && !ST.paused && !s30.done && HOLD_SET_U === s30.u;
        ST.pauses = [];
        // Valid pause at t3+50s: hold completed at t3+30s, rest started at t3+30s (ends t3+120s -> 70s left at pause)
        const rPause = watchApply({ id: 't14-3p', src: 'W', n: 3, wid: ST.wid, at: t3 + 50000, kind: 'pause', unit: 'kg' });
        const pauseAdvancedHoldOk = rPause === 'ok' && ST.paused === true && s30.done === true && s30.r === 30 && ST.restEnd === t3 + 120000 && ST.rs === 70;

        // Finish advances overdue hold and rest before building the record
        doCancelWorkout();
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it3f = ST.sd[0], s3f = it3f.sets[0];
        const t3f = Date.now() - 200000;
        watchApply({ id: 't14-3fs', src: 'W', n: 1, wid: ST.wid, at: t3f, kind: 'holdStart', unit: 'kg', item: it3f.u, set: s3f.u, holdId: 't14-f1', target: 30 });
        const rFin = watchApply({ id: 't14-3ff', src: 'W', n: 2, wid: ST.wid, at: t3f + 130000, kind: 'finish', unit: 'kg', feel: 'good' });
        const lastRec = ST.history[ST.history.length - 1];
        const finishAdvancedHoldOk = rFin === 'ok' && lastRec && lastRec.exercises[0].sets[0].done === true && lastRec.exercises[0].sets[0].r === 30;
        const noEndedIdsInHistory = lastRec && !('endedHoldIds' in lastRec);

        // --- Case 4: watchApplyLate ignores hold-log whose holdId is in endedHoldIds (also through gp_done) ---
        startDay('push', [{ name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true }]);
        const it4 = ST.sd[0], s40 = it4.sets[0], s41 = it4.sets[1];
        const wid4 = ST.wid;
        watchApply({ id: 't14-4s', src: 'W', n: 1, wid: wid4, at: Date.now() - 5000, kind: 'holdStart', unit: 'kg', item: it4.u, set: s40.u, holdId: 't14-end1', target: 30 });
        watchApply({ id: 't14-4r', src: 'W', n: 2, wid: wid4, at: Date.now() - 2000, kind: 'holdReset', unit: 'kg', set: s40.u, holdId: 't14-end1' });
        // Park through gp_done (simulate saveData failure on finish)
        finishWoCore();
        const origLsSave = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k === 'gp_h') throw new Error('disk full');
          return origLsSave.call(this, k, v);
        };
        submitFeel('good', { fromWatch: true });
        Storage.prototype.setItem = origLsSave;
        const parkedRaw = JSON.parse(localStorage.getItem('gp_done') || 'null');
        const doneCarriesEndedIds = !!(parkedRaw && Array.isArray(parkedRaw.endedHoldIds) && parkedRaw.endedHoldIds.includes('t14-end1'));
        // Settle gp_done -> history record must NOT carry endedHoldIds; gp_watch_last MUST
        settlePendingDone();
        const rec4 = ST.history[ST.history.length - 1];
        const rec4Clean = rec4 && !('endedHoldIds' in rec4);
        const lateEndedRes = watchApplyLate({ id: 't14-4l1', src: 'W', n: 3, wid: wid4, at: Date.now(), kind: 'log', unit: 'kg', item: it4.u, set: s40.u, holdId: 't14-end1', w: 0, r: 25 });
        const endedLogIgnored = lateEndedRes === 'ok' && !rec4.exercises[0].sets[0].done;
        // Hand-made log without holdId is still accepted
        const lateManualRes = watchApplyLate({ id: 't14-4l2', src: 'W', n: 4, wid: wid4, at: Date.now(), kind: 'log', unit: 'kg', item: it4.u, set: s41.u, w: 0, r: 20 });
        const manualLateAccepted = lateManualRes === 'ok' && rec4.exercises[0].sets[1].done === true && rec4.exercises[0].sets[1].r === 20;

        window.gpWatchPost = origWatchPost;
        window.saveInProgress = origSaveInProgress;
        window.completeRunningHold = origCompleteRunningHold;
        return {
          deferredFlagSet, notCompletedOnRestore, visRespectedDeferred,
          afterFail1, afterFail2, afterFail3, afterFail4Completed,
          scheduledDelays,
          wasDeferredForManual, manualWhileDeferredOk,
          batchGuardOk, armedDuringDrain, blockedDefers, blockedNotLogged, releasedOk, leftNotEnded, resetEnded, blockedTimerUnarmed, blockedRetryScheduled,
          oldPauseIgnored, pauseAdvancedHoldOk, finishAdvancedHoldOk, noEndedIdsInHistory,
          doneCarriesEndedIds, rec4Clean, endedLogIgnored, manualLateAccepted
        };
      });
      assert.equal(t14.deferredFlagSet, true, `${engineName}: T14 #1 overdue hold sets deferred flag on restore`);
      assert.equal(t14.notCompletedOnRestore, true, `${engineName}: T14 #1 overdue hold not completed on restore`);
      assert.equal(t14.visRespectedDeferred, true, `${engineName}: T14 #1 visibilitychange respects deferred flag`);
      assert.equal(t14.afterFail1, true, `${engineName}: T14 #1 rejected pull does not complete hold`);
      assert.equal(t14.afterFail2, true, `${engineName}: T14 #1 null pull does not complete hold`);
      assert.equal(t14.afterFail3, true, `${engineName}: T14 #1 invalid pull shape does not complete hold`);
      assert.equal(t14.afterFail4Completed, true, `${engineName}: T14 #1 4th failed try completes hold locally`);
      assert.deepEqual(t14.scheduledDelays.filter(d => d !== 3000).slice(0, 3) /* a PR banner adds its own 5 s timer after the hold is logged */, [2000, 5000, 10000], `${engineName}: T14 #1 retries use 2s, 5s, 10s backoff`);
      assert.equal(t14.wasDeferredForManual, true, `${engineName}: T14 #1 deferred before manual log`);
      assert.equal(t14.manualWhileDeferredOk, true, `${engineName}: T14 #1 manual log works while deferred`);
      assert.equal(t14.batchGuardOk, true, `${engineName}: T14 #2 replay guard blocks arming inside batch and arms once after`);
      assert.equal(t14.armedDuringDrain, 0, `${engineName}: T14 #2 zero hold timers armed during drain`);
      assert.equal(t14.blockedTimerUnarmed, true, `${engineName}: T14 #2 blocked batch leaves timer unarmed`);
      assert.equal(t14.blockedRetryScheduled, true, `${engineName}: T14 #2 blocked batch schedules retry`);
      assert.equal(t14.blockedDefers && t14.blockedNotLogged, true, `${engineName}: a hold with commands still waiting is not logged by the clock`);
      assert.equal(t14.releasedOk, true, `${engineName}: switching the watch off ends a waiting hold`);
      assert.equal(t14.leftNotEnded && t14.resetEnded, true, `${engineName}: only a reset attempt refuses a late log`);
      assert.equal(t14.oldPauseIgnored, true, `${engineName}: T14 #3 out-of-date pause ignored`);
      assert.equal(t14.pauseAdvancedHoldOk, true, `${engineName}: T14 #3 pause advances overdue hold to tap time`);
      assert.equal(t14.finishAdvancedHoldOk, true, `${engineName}: T14 #3 finish advances overdue hold before recording`);
      assert.equal(t14.noEndedIdsInHistory, true, `${engineName}: T14 #4 history record does not contain endedHoldIds`);
      assert.equal(t14.doneCarriesEndedIds, true, `${engineName}: T14 #4 gp_done carries endedHoldIds`);
      assert.equal(t14.rec4Clean, true, `${engineName}: T14 #4 settled history record does not contain endedHoldIds`);
      assert.equal(t14.endedLogIgnored, true, `${engineName}: T14 #4 watchApplyLate ignores hold-log with ended holdId`);
      assert.equal(t14.manualLateAccepted, true, `${engineName}: T14 #4 watchApplyLate accepts manual log without holdId`);
      await ctx.close();
      passed++;
    }

    // 55. T15: press 3 s to log paused hold (short tap hint, full press logs once & blocks click, move >24px cancels, keyboard logs, watch holdResume cancels, width/overflow in en/ja/ko)
    {
      const { ctx, page } = await openApp(browser);
      const t15 = await page.evaluate(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const ev = (el, type, opts = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, ...opts }));
        CFG.watchOn = true;
        CFG.lang = 'en';
        const plank = { name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true };
        const startHoldWorkout = () => {
          clearHoldTimer();
          ST.watchDone = {}; ST.endedHoldIds = []; ST.restEnd = null; ST.restInfo = null; ST.restExpired = null; ST.pendingRec = null;
          ST.paused = false; ST.pausedAt = null; ST.pauses = [];
          startDay('T15', [plank]);
          const it = ST.sd[0], s0 = it.sets[0];
          const t0 = Date.now() - 15000;
          watchApply({ id: 't15-s-' + ST.wid, src: 'W', n: 1, wid: ST.wid, at: t0, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, target: 30, holdId: 'h-' + ST.wid });
          watchApply({ id: 't15-p-' + ST.wid, src: 'W', n: 2, wid: ST.wid, at: t0 + 12000, kind: 'holdPause', unit: 'kg', set: s0.u, holdId: 'h-' + ST.wid });
          ss('wo'); renderEx();
          return document.querySelector('.hold-log-btn');
        };

        HOLD_LOG_PRESS_MS = 120;
        HOLD_LOG_HINT_MS = 120;

        // 1. Short press: logs nothing, shows hint, width unchanged
        const btn1 = startHoldWorkout();
        const wBefore = btn1 ? Math.round(btn1.getBoundingClientRect().width) : 0;
        const ariaEn = btn1 ? (btn1.getAttribute('aria-label') || '') : '';
        ev(btn1, 'pointerdown', { clientX: 50, clientY: 50 });
        await wait(30);
        const pressingClass = btn1.classList.contains('is-pressing');
        ev(btn1, 'pointerup', { clientX: 50, clientY: 50 });
        btn1.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        const hintShown = btn1.classList.contains('show-hint');
        const wAfter = Math.round(btn1.getBoundingClientRect().width);
        const notLoggedShort = !ST.sd[0].sets[0].done && HOLD_PAUSED === true;
        await wait(160);
        const hintCleared = !btn1.classList.contains('show-hint');

        // 2. Move > 24px cancels
        const btn2 = startHoldWorkout();
        ev(btn2, 'pointerdown', { clientX: 50, clientY: 50 });
        ev(btn2, 'pointermove', { clientX: 80, clientY: 50 });
        await wait(170);
        const moveCancelled = !ST.sd[0].sets[0].done && HOLD_PAUSED === true && !btn2.classList.contains('is-pressing');

        // 3. Full press logs once with held seconds (12s), starts rest, blocks trailing click
        const btn3 = startHoldWorkout();
        const origVib = window.vib;
        const vibCalls = [];
        window.vib = (d) => vibCalls.push(d);
        ev(btn3, 'pointerdown', { clientX: 50, clientY: 50 });
        await wait(180);
        window.vib = origVib;
        const loggedFull = ST.sd[0].sets[0].done === true && ST.sd[0].sets[0].r === 12;
        const restStarted = ST.restEnd !== null && gid('s-rest').classList.contains('active');
        await wait(700); // the finger lifts late
        let restClicked = false;
        const restEl = gid('s-rest');
        const onRestClick = () => { restClicked = true; };
        restEl.addEventListener('click', onRestClick, false);
        restEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        const firstBlocked = !restClicked;
        ev(restEl, 'pointerdown'); // a new touch works at once
        restEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        restEl.removeEventListener('click', onRestClick, false);
        const clickBlocked = firstBlocked && restClicked;

        // 4. Keyboard click (detail: 0) logs immediately
        const btn4 = startHoldWorkout();
        btn4.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
        const keyboardLogged = ST.sd[0].sets[0].done === true && ST.sd[0].sets[0].r === 12;

        // 4b. The button is replaced, or the finger lifts elsewhere: no log
        const btn4b = startHoldWorkout();
        ev(btn4b, 'pointerdown', { clientX: 50, clientY: 50 });
        renderEx();
        await wait(180);
        const rerenderCancelled = !ST.sd[0].sets[0].done && HOLD_LOG_PRESS === null;
        const btn4c = startHoldWorkout();
        ev(btn4c, 'pointerdown', { clientX: 50, clientY: 50 });
        ev(document.body, 'pointerup', { clientX: 50, clientY: 50 });
        await wait(180);
        const liftElsewhereCancelled = !ST.sd[0].sets[0].done && HOLD_LOG_PRESS === null;

        // 5. Watch holdResume during press cancels it
        const btn5 = startHoldWorkout();
        const s5 = ST.sd[0].sets[0];
        ev(btn5, 'pointerdown', { clientX: 50, clientY: 50 });
        watchApply({ id: 't15-r-' + ST.wid, src: 'W', n: 3, wid: ST.wid, at: Date.now(), kind: 'holdResume', unit: 'kg', set: s5.u, holdId: 'h-' + ST.wid });
        await wait(180);
        const resumeCancelled = !s5.done && HOLD_PAUSED === false && HOLD_START !== null;

        // 6. Height >= 40px and no overflow at 360/375 in en/ja/ko (checked via caller viewport helper below)
        const langsOk = ['en', 'ja', 'ko'].map((l) => {
          CFG.lang = l;
          const b = startHoldWorkout();
          const h = b ? b.getBoundingClientRect().height : 0;
          const bar = document.querySelector('.sr-hold-bar');
          const barOk = !bar || bar.scrollWidth <= bar.clientWidth + 1;
          return { l, h, barOk, hint: t('hold_log_hint'), aria: b ? b.getAttribute('aria-label') : '' };
        });
        CFG.lang = 'en';
        doCancelWorkout();
        return {
          pressingClass, hintShown, hintCleared, wBefore, wAfter, notLoggedShort, ariaEn,
          moveCancelled, loggedFull, restStarted, clickBlocked, vibLen: vibCalls.length,
          keyboardLogged, rerenderCancelled, liftElsewhereCancelled, resumeCancelled, langsOk
        };
      });
      assert.equal(t15.pressingClass, true, `${engineName}: T15 pointerdown adds is-pressing`);
      assert.equal(t15.hintShown, true, `${engineName}: T15 short press shows hint`);
      assert.equal(t15.hintCleared, true, `${engineName}: T15 hint clears after duration`);
      assert.equal(t15.wBefore, t15.wAfter, `${engineName}: T15 button width does not change on hint`);
      assert.equal(t15.notLoggedShort, true, `${engineName}: T15 short press logs nothing`);
      assert.ok(/3/.test(t15.ariaEn), `${engineName}: T15 aria-label mentions 3 seconds`);
      assert.equal(t15.moveCancelled, true, `${engineName}: T15 moving >24px cancels press`);
      assert.equal(t15.loggedFull, true, `${engineName}: T15 full press logs once with held seconds`);
      assert.equal(t15.restStarted, true, `${engineName}: T15 full press starts rest`);
      assert.equal(t15.rerenderCancelled && t15.liftElsewhereCancelled, true, `${engineName}: T15 a replaced button or a lift elsewhere never logs`);
      assert.equal(t15.clickBlocked, true, `${engineName}: T15 trailing click after full press is blocked`);
      assert.equal(t15.keyboardLogged, true, `${engineName}: T15 keyboard Enter/Space click logs immediately`);
      assert.equal(t15.resumeCancelled, true, `${engineName}: T15 watch holdResume cancels press`);
      for (const lr of t15.langsOk) {
        assert.ok(lr.h >= 40, `${engineName}: T15 ${lr.l} hold log button height ${lr.h} >= 40`);
        assert.equal(lr.barOk, true, `${engineName}: T15 ${lr.l} paused bar has no overflow`);
      }
      // Check 360px and 375px viewports in en/ja/ko
      for (const vpWidth of [360, 375]) {
        await page.setViewportSize({ width: vpWidth, height: 740 });
        const ov = await page.evaluate(() => {
          const plank = { name: 'Plank', mg: 'abs', equip: 'bodyweight', note: 'bodyweight', baseW: 0, holdSecs: true };
          return ['en', 'ja', 'ko'].map((l) => {
            CFG.lang = l;
            ST.day = 'T15'; ST.wid = 'w-ov-' + l;
            ST.exi = 0; ST.restEnd = null; ST.paused = false; ST.endedHoldIds = [];
            clearHoldTimer();
            ST.watchDone = {}; ST.endedHoldIds = []; ST.restEnd = null; ST.paused = false;
            startDay('T15', [plank]);
            const it = ST.sd[0], s0 = it.sets[0];
            const t0 = Date.now() - 15000;
            watchApply({ id: 'ov-s-' + l, src: 'W', n: 1, wid: ST.wid, at: t0, kind: 'holdStart', unit: 'kg', item: it.u, set: s0.u, target: 30, holdId: 'h-' + l });
            watchApply({ id: 'ov-p-' + l, src: 'W', n: 2, wid: ST.wid, at: t0 + 12000, kind: 'holdPause', unit: 'kg', set: s0.u, holdId: 'h-' + l });
            ss('wo'); renderEx();
            const bar = document.querySelector('.sr-hold-bar');
            const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
            const barOverflow = bar ? bar.scrollWidth > bar.clientWidth + 1 : false;
            return { l, docOverflow, barOverflow };
          });
        });
        for (const r of ov) {
          assert.equal(r.docOverflow, false, `${engineName}: T15 no doc overflow at ${vpWidth}px in ${r.l}`);
          assert.equal(r.barOverflow, false, `${engineName}: T15 no bar overflow at ${vpWidth}px in ${r.l}`);
        }
      }
      await ctx.close();
      passed++;
    }

    if (UPDATE_FIXTURES && engineName === 'chromium') {
      const fixtures = await captureFlowFixtures(browser);
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, JSON.stringify(fixtures) + '\n');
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
