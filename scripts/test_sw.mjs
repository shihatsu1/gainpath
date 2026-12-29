#!/usr/bin/env node
// Service-worker update and failure behaviour, in real browsers (Chromium and
// WebKit) against a local server whose sw.js, and whose error responses, the
// test controls. Covers what a clean offline-boot test doesn't:
//  - an update from an older GainPath worker removes only GainPath's own old
//    caches, never another app's cache on the same origin
//  - the on-demand image cache survives the update
//  - a workout in progress is untouched by the update, and still finishes
//  - the updated app boots offline
//  - a server error (500) is never stored over a good cached page or script,
//    and a never-cached URL that errors is not stored at all
// Usage: npm run test:sw     (synthetic data only; nothing leaves localhost)

import { chromium, webkit } from './lib/browsers.mjs';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8751;
const URL0 = `http://localhost:${PORT}/index.html`;
const MIME = { '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };

const swSource = await readFile(process.env.SW_FILE || path.join(ROOT, 'sw.js'), 'utf8'); // SW_FILE: run the checks against another worker, e.g. the previous release's
const NAME = /const CACHE_NAME = '(gainpath-v\d+)'/.exec(swSource)[1];
const n = Number(NAME.split('-v')[1]);
const APPV = /APP_VERSION='([^']+)'/.exec(await readFile(path.join(ROOT, 'js', 'boot.js'), 'utf8'))[1];
const OLD = `gainpath-v${n - 1}`, NEW = `gainpath-v${n + 1}`;
const variant = (name) => swSource.replace(`'${NAME}'`, `'${name}'`);

const state = { sw: variant(OLD), fail: false, down: false, hang: false };
// Install must stay small (F3: it used to pull 268 MB of PNGs before an update could activate).
// Today's shell is ~4.0 MB of scripts (3.1 MB of it the three exercise-text files, all precached so every language works offline) + 0.5 MB libraries
// + 1.6 MB tutorial screenshots; 
const INSTALL_MAX_MB = 7;
const held = new Set(); // requests the 'hung' network is sitting on
const releaseHeld = () => { held.forEach((r) => r.destroy()); held.clear(); };
const server = await new Promise((resolve) => {
  const s = createServer(async (req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (state.hang && u !== '/sw.js') { held.add(req); return; } // a network that accepts the connection and never answers (weak gym signal)
    if (state.down) return req.destroy(); // a dead network: connections drop, as they do offline
    if (u === '/sw.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }); return res.end(state.sw); }
    if (u === '/models/probe.bin.gz') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end('model-probe'); }
    if (state.fail && (u === '/index.html' || u.startsWith('/js/') || u === '/probe-500.txt')) { res.writeHead(500); return res.end('server error'); }
    if (u === '/probe-500.txt') { res.writeHead(500); return res.end('server error'); }
    const f = path.join(ROOT, u === '/' ? '/index.html' : u);
    let data;
    try { data = await readFile(f); } catch { res.writeHead(404); return res.end(); }
    if (state.nextPage && u === '/index.html') data = Buffer.from(String(data).replaceAll('?v=' + APPV, '?v=99.0.0').replace('<title>', '<title>NEXT '));
    if (state.nextPage && req.url.includes('?v=99.0.0')) return req.destroy(); // the update is cut off after the page
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
  s.listen(PORT, () => resolve(s));
});

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

async function run(engine, tag) {
  state.nextPage = false; state.sw = variant(OLD); state.fail = false; state.down = false; state.hang = false;
  const browser = await engine.launch();
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => { navigator.sendBeacon = () => true; }); // WebKit pages with a service worker bypass request routing
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => { if (!state.down) errors.push(String(e)); }); // images that were never cached legitimately fail while the network is down
  const keys = () => page.evaluate(() => caches.keys());

  await page.goto(URL0);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const controlled = await until(() => page.evaluate(() => !!navigator.serviceWorker.controller));
  check(`${tag} sw: the older worker installs and controls the page`, controlled && (await keys()).includes(OLD), await keys());

  // A user in the middle of a workout.
  await page.evaluate(() => {
    localStorage.setItem('gp_cfg', JSON.stringify({ ...CFG, setup: true, name: 'Sw Test', firstName: 'Sw', startingWeights: 'manual', lastSeenVersion: '9.9.9', tutorialSeen: true, badgesIntroSeen: true }));
    localStorage.setItem('gp_a2hs_dismissed', 'true'); localStorage.setItem('gp_last_export', new Date().toISOString());
  });
  await page.reload(); await page.waitForSelector('#s-home.active');
  await page.evaluate(() => {
    ST.day = 'push'; ST.exi = 0; ST.t0 = Date.now() - 90000;
    ST.sd = [{ ex: { name: 'Barbell bench press', mg: 'chest', baseW: 20, equip: 'barbell' }, sets: [{ w: 60, r: 8, t: 'x', done: true }], sugDone: true }];
    renderEx(); ss('wo'); saveInProgress();
  });

  // Another app's cache, a lookalike, a stale GainPath cache, and an on-demand image.
  // Written right before the update: Playwright's in-memory WebKit drops them on a reload. Real Safari keeps them (checked on iOS 27.3).
  await page.evaluate(async () => {
    const put = async (name, url, body) => (await caches.open(name)).put(url, new Response(body));
    await put('other-app-v1', '/other/data', 'theirs'); await put('gainpath-site-v1', '/site/x', 'sibling');
    await put('gainpath-v1', '/old', 'stale'); await put('gainpath-img-v1', '/images/exercises/zz-test.webp', 'img');
  });
  // Ship the new worker.
  state.sw = variant(NEW);
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  const updated = await until(async () => { const k = await keys(); return k.includes(NEW) && !k.includes(OLD); });
  const after = await keys();
  check(`${tag} sw update: the new cache is created and the previous GainPath cache removed`, updated, after);
  check(`${tag} sw update: a stale GainPath cache from an even older release is removed too`, !after.includes('gainpath-v1'), after);
  check(`${tag} sw update: another app's cache on the same origin is untouched`, after.includes('other-app-v1') && await page.evaluate(async () => !!(await (await caches.open('other-app-v1')).match('/other/data'))), after);
  check(`${tag} sw update: a similarly named cache (gainpath-site-v1) is untouched`, after.includes('gainpath-site-v1'), after);
  check(`${tag} sw update: the on-demand image cache and its entries survive`, after.includes('gainpath-img-v1') && await page.evaluate(async () => !!(await (await caches.open('gainpath-img-v1')).match('/images/exercises/zz-test.webp'))));
  check(`${tag} sw update: the on-demand libraries are in the new cache`, await page.evaluate(async (c) => { const cache = await caches.open(c); const keys = (await cache.keys()).map((r) => new URL(r.url).pathname); return ['/vendor/chart-4.4.1.min.js', '/vendor/jspdf-4.2.1.min.js', '/vendor/emailjs-browser-4.4.1.min.js'].every((p) => keys.includes(p)); }, NEW));
  check(`${tag} sw update: the lazy-loaded tutorial screenshots are precached for offline`, await page.evaluate(async (c) => { const keys = (await (await caches.open(c)).keys()).map((r) => new URL(r.url).pathname); return ['/images/tutorial/home.webp', '/images/tutorial/workout.webp', '/images/tutorial/calendar.webp'].every((p) => keys.includes(p)); }, NEW));
  const inst = await page.evaluate(async (c) => { const cache = await caches.open(c); let bytes = 0; const urls = []; for (const r of await cache.keys()) { urls.push(new URL(r.url).pathname); bytes += (await (await cache.match(r)).blob()).size; } return { bytes, urls }; }, NEW);
  check(`${tag} sw install: the release cache is under ${INSTALL_MAX_MB} MB (${(inst.bytes / 1048576).toFixed(1)} MB)`, inst.bytes < INSTALL_MAX_MB * 1048576, inst.bytes);
  check(`${tag} sw install: no exercise image is downloaded by an update`, !inst.urls.some((u) => u.startsWith('/images/exercises/')), inst.urls.filter((u) => u.startsWith('/images/exercises/')).length);
  // v2.15 redrew 206 pictures and gave them ?v=<rev> (EX_IMG_REV). The worker keeps pictures
  // cache-first, so this must hold: the plain URL still answers from the old cached copy, while
  // the versioned URL is a different cache key that goes to the network once and is stored.
  const rev = await page.evaluate(async () => {
    const load = (u) => new Promise((res) => { const i = new Image(); i.onload = () => res('ok'); i.onerror = () => res('err'); i.src = u; });
    const c = await caches.open('gainpath-img-v1');
    const slug = Object.keys(EX_IMG_REV).find((s) => EX_IMG_REV[s] === 1 && !EX_3D[s]);
    await c.put(`/images/exercises/${slug}.webp`, new Response('old-picture'));
    const plain = await (await fetch(`images/exercises/${slug}.webp`)).text();
    const anim = (typeof EX_3D === 'object' && EX_3D['flat-barbell-bench-press']) ? '/images/exercises/3d/flat-barbell-bench-press-24.webp' : '/images/exercises/anim/flat-barbell-bench-press.webp';
    const [loaded, animLoaded] = await Promise.all([load(exImgSrc(slug, true)), load(anim)]);
    const modelRes = await fetch('/models/probe.bin.gz');
    const modelText = await modelRes.text();
    const list = async () => (await c.keys()).map((k) => new URL(k.url).pathname + new URL(k.url).search);
    let keys = await list();
    for (let i = 0; i < 30 && (!keys.some((k) => k.endsWith('?v=1')) || !keys.includes(anim) || !keys.includes('/models/probe.bin.gz')); i++) { await new Promise((r) => setTimeout(r, 100)); keys = await list(); } // the worker stores the copy after answering
    return { plain, loaded, keys, src: exImgSrc(slug, true), anim, animLoaded, modelText };
  });
  check(`${tag} sw pictures: a versioned url skips the stale cached copy and is stored under its own key`, rev.plain === 'old-picture' && rev.loaded === 'ok' && /\?v=1$/.test(rev.src) && rev.keys.includes('/' + rev.src), rev);
  check(`${tag} sw pictures: the sprite is cached on demand in the image cache`, !inst.urls.includes(rev.anim) && rev.animLoaded === 'ok' && rev.keys.includes(rev.anim), rev);
  check(`${tag} sw models: a model file is cached on demand in the image cache`, !inst.urls.includes('/models/probe.bin.gz') && rev.modelText === 'model-probe' && rev.keys.includes('/models/probe.bin.gz'), rev);
  check(`${tag} sw update: the workout in progress is untouched`, await page.evaluate(() => ST.day === 'push' && ST.sd.length === 1 && ST.sd[0].sets[0].w === 60));
  const wipSaved = await page.evaluate(() => !!localStorage.getItem('gp_wip'));
  await page.evaluate(() => { finishWo(); submitFeel('good'); });
  check(`${tag} sw update: the workout still finishes and saves after the update`, wipSaved && await page.evaluate(() => JSON.parse(localStorage.getItem('gp_h')).length === 1 && !localStorage.getItem('gp_wip')));

  // Offline.
  // With the network down, the libraries come from the cache the update filled.
  const viewerOn = await page.evaluate(async () => { try { await loadLib('viewer'); return typeof GPViewer; } catch (e) { return String(e); } });
  await page.waitForTimeout(400);
  const viewerKept = await page.evaluate(async () => (await (await caches.open('gainpath-img-v1')).keys()).some((r) => r.url.includes('/vendor/ttf-viewer-')));
  check(`${tag} sw models: the 3D viewer is not in the install, and is kept after its first use`, !inst.urls.some((u) => u.includes('ttf-viewer')) && viewerOn === 'object' && viewerKept, { viewerOn, viewerKept });
  state.down = true;
  const libs = await page.evaluate(async () => { try { await Promise.all([loadLib('chart'), loadLib('jspdf'), loadLib('emailjs')]); return { chart: typeof Chart, pdf: typeof window.jspdf, mail: typeof window.emailjs }; } catch (e) { return String(e); } });
  check(`${tag} sw update: charts, PDF and feedback libraries load from the cache with no network`, libs.chart === 'function' && libs.pdf === 'object' && libs.mail === 'object', libs);
  const modelOffline = await page.evaluate(async () => { try { return await (await fetch('/models/probe.bin.gz')).text(); } catch (e) { return String(e); } });
  check(`${tag} sw models: a cached model file works offline`, modelOffline === 'model-probe', modelOffline);
  state.down = false;
  state.nextPage = true; // a newer release is online, but the connection drops after its page
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  const sawNext = (await page.title().catch(() => '')).startsWith('NEXT');
  state.nextPage = false; state.down = true;
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.goto(URL0 + '?ref=home', { waitUntil: 'domcontentloaded' }).catch(() => {});
  const oldBoots = await until(() => page.evaluate(() => typeof load === 'function' && !!document.querySelector('#s-home.active')).catch(() => false));
  check(`${tag} sw update: an update cut off halfway still starts offline with the installed version`, sawNext && oldBoots && !(await page.title()).startsWith('NEXT'), { sawNext, oldBoots });
  state.down = true; // (Playwright's setOffline isn't honoured for service-worker fetches in WebKit)
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  const bootedOffline = await until(() => page.evaluate(() => typeof load === 'function' && !!document.querySelector('#s-home.active')).catch(() => false));
  errors.length = 0; // the cut-off page above logs its missing scripts
  check(`${tag} sw update: the updated app boots offline with the saved session`, bootedOffline && await page.evaluate(() => ST.history.length === 1), { bootedOffline, url: page.url() });
  state.down = false;

  // A network that never answers (F9): the cached app opens within a few seconds, on its own scripts.
  state.hang = true;
  const t0 = Date.now();
  await page.reload({ waitUntil: 'commit', timeout: 8000 }).catch(() => {});
  const bootedHung = await until(() => page.evaluate(() => typeof load === 'function' && !!document.querySelector('#s-home.active')).catch(() => false), 9000);
  const hungMs = Date.now() - t0;
  check(`${tag} sw hung network: the cached app reaches Home in under 4 s (${hungMs} ms)`, bootedHung && hungMs < 4000 && await page.evaluate(() => ST.history.length === 1), { bootedHung, hungMs });
  state.hang = false; releaseHeld();

  // Server errors.
  state.fail = true;
  await page.reload();
  const bootedDuringOutage = await until(() => page.evaluate(() => typeof load === 'function' && !!document.querySelector('#s-home.active')).catch(() => false));
  check(`${tag} sw errors: during a server outage (500) the cached page and scripts are served`, bootedDuringOutage && await page.evaluate(() => ST.history.length === 1));
  const idx = await page.evaluate(async (c) => { const r = await (await caches.open(c)).match('./index.html'); return r ? r.status : null; }, NEW);
  const js = await page.evaluate(async ([c, v]) => { const r = await (await caches.open(c)).match(`./js/storage.js?v=${v}`); return r ? r.status : null; }, [NEW, APPV]);
  check(`${tag} sw errors: the cached index.html and script are still the good copies`, idx === 200 && js === 200, { idx, js });
  const probe = await page.evaluate(async () => { const r = await fetch('/probe-500.txt'); return r.status; });
  const stored = await page.evaluate(async (c) => !!(await (await caches.open(c)).match('/probe-500.txt')), NEW);
  check(`${tag} sw errors: a 500 for a URL that was never cached is returned but not stored`, probe === 500 && !stored, { probe, stored });
  state.fail = false;
  check(`${tag} sw: no page errors`, errors.length === 0, errors);
  await browser.close();
}

// F11: only the current language's exercise text is requested at startup, every language boots offline,
// and switching language loads the new file before anything is re-rendered.
async function langRun(engine, tag) {
  state.sw = variant(NAME); state.fail = false; state.down = false; state.hang = false;
  const browser = await engine.launch();
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => { navigator.sendBeacon = () => true; }); // WebKit pages with a service worker bypass request routing
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => { if (!state.down) errors.push(String(e)); });
  const reqs = []; page.on('request', (r) => reqs.push(new URL(r.url()).pathname));
  await page.goto(URL0); await page.evaluate(() => navigator.serviceWorker.ready); await page.reload();
  await until(() => page.evaluate(() => !!navigator.serviceWorker.controller));
  const cached = await page.evaluate(async (c) => (await (await caches.open(c)).keys()).map((r) => new URL(r.url).pathname), NAME);
  check(`${tag} lang: all three exercise-text files are precached for offline use`, ['en', 'ja', 'ko'].every((l) => cached.includes(`/js/exercise-text-${l}.js`)), cached.filter((u) => /exercise-text/.test(u)));
  for (const lang of ['en', 'ja', 'ko']) {
    reqs.length = 0;
    await page.evaluate(async (lang) => { const l = lang; localStorage.setItem('gp_cfg', JSON.stringify({ ...JSON.parse(localStorage.getItem('gp_cfg') || '{}'), setup: true, name: 'L', firstName: 'L', lang: l, startingWeights: 'manual', lastSeenVersion: '9.9.9', tutorialSeen: true, badgesIntroSeen: true })); localStorage.setItem('gp_a2hs_dismissed', 'true'); localStorage.setItem('gp_last_export', new Date().toISOString()); }, lang);
    await page.reload(); await page.waitForSelector('#s-home.active');
    const asked = reqs.filter((u) => /exercise-text/.test(u)).map((u) => u.split('/').pop());
    const want = [`exercise-text-en.js`, ...(lang === 'en' ? [] : [`exercise-text-${lang}.js`])].sort();
    check(`${tag} lang ${lang}: startup requests ${want.join(' + ')} and no other exercise text`, JSON.stringify(asked.sort()) === JSON.stringify(want), asked);
    state.down = true;
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    const up = await until(() => page.evaluate(() => !!document.querySelector('#s-home.active')).catch(() => false));
    const names = lang === 'en' ? 1 : await page.evaluate((l) => Object.keys(l === 'ja' ? EX_NAMES_JA : EX_NAMES_KO).length, lang);
    check(`${tag} lang ${lang}: boots offline with its exercise text (${names} localized names)`, up && (lang === 'en' || names > 100), { up, names });
    state.down = false;
  }
  // Switching language loads the file first, then re-renders: the name shown is already the new language's.
  const sw = await page.evaluate(async () => {
    await setLang('en'); const before = exDisplayName('Barbell bench press');
    const p = setLang('ko'); const ready = exTextReady('ko');
    await p; return { before, ready, after: exDisplayName('Barbell bench press'), ko: EX_NAMES_KO['Barbell bench press'], lang: CFG.lang };
  });
  check(`${tag} lang: switching language shows the new language's exercise name (${sw.after})`, sw.lang === 'ko' && sw.after === sw.ko && sw.before === 'Barbell bench press', sw);
  check(`${tag} lang: no page errors`, errors.length === 0, errors);
  await browser.close();
}

await run(chromium, 'chromium');
await langRun(chromium, 'chromium');
await run(webkit, 'webkit');
await langRun(webkit, 'webkit');
server.close();

for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass || r.detail === undefined ? '' : '\n      ' + JSON.stringify(r.detail)}`);
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed.`);
process.exit(failed ? 1 : 0);
