#!/usr/bin/env node
// Copies TalktoFit 3D stills, 24-frame strips and gzip-compressed male model
// files into GainPath, updates EX_3D in js/exercises.js, archives replaced
// drawn pictures and removes their slugs from EX_ANIM.
//
// Usage: node scripts/anim/build_3d.mjs <GainPath-3d folder>

import { readFile, writeFile, copyFile, mkdir, rename, access, constants } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MATCHES_FILE = path.join(ROOT, 'scripts', 'anim', '3d_matches.json');
const EXERCISES_JS = path.join(ROOT, 'js', 'exercises.js');
const OUT_IMG_DIR = path.join(ROOT, 'images', 'exercises', '3d');
const OUT_MODELS_DIR = path.join(ROOT, 'models');
const ARCHIVE_DIR = path.join(ROOT, 'archive', 'exercise-drawn');
const ARCHIVE_ANIM_DIR = path.join(ARCHIVE_DIR, 'anim');
const BEGIN_MARK = '/* EX_3D:BEGIN */';
const END_MARK = '/* EX_3D:END */';

const exists = async (p) => {
  try { await access(p, constants.F_OK); return true; } catch { return false; }
};

function readClipHeader(buf) {
  if (buf.byteLength < 16 || buf.readUInt32BE(0) !== 0x54544631) {
    throw new Error('Not a TTF1 clip');
  }
  const start = buf.readUInt32LE(4);
  if (start < 16 || start % 16 !== 0 || start >= buf.byteLength) {
    throw new Error('Damaged TTF1 clip');
  }
  return JSON.parse(buf.subarray(8, start).toString('utf8'));
}

async function copyGz(src, dst) {
  const raw = await readFile(src);
  await mkdir(path.dirname(dst), { recursive: true });
  await writeFile(dst, gzipSync(raw, { level: 9 }));
  return { rawBytes: raw.byteLength, gzBytes: (await readFile(dst)).byteLength };
}

async function firstExisting(candidates) {
  for (const p of candidates) {
    if (await exists(p)) return p;
  }
  return null;
}

async function moveFile(src, dst) {
  if (await exists(dst)) {
    throw new Error(`Archive target already exists, stopping: ${dst}`);
  }
  await mkdir(path.dirname(dst), { recursive: true });
  try {
    await rename(src, dst);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      throw new Error(`Cross-device move refused (would require deleting source): ${src} -> ${dst}`);
    }
    throw err;
  }
}

async function main() {
  const srcRoot = process.argv[2] ? path.resolve(process.argv[2]) : null;
  if (!srcRoot) {
    console.error('Usage: node scripts/anim/build_3d.mjs <GainPath-3d folder>');
    process.exit(1);
  }

  const dataDir = await firstExisting([
    path.join(srcRoot, 'talktofit', 'data'),
    path.join(srcRoot, 'data')
  ]);
  if (!dataDir) {
    console.error(`Could not find TalktoFit data folder under ${srcRoot}`);
    process.exit(1);
  }
  const catalogPath = path.join(dataDir, 'catalog.json');
  if (!(await exists(catalogPath))) {
    console.error(`Missing catalog.json at ${catalogPath}`);
    process.exit(1);
  }

  const matches = JSON.parse(await readFile(MATCHES_FILE, 'utf8'));
  const rows = Array.isArray(matches.use) ? matches.use : [];
  if (!rows.length) {
    console.error('No "use" rows found in scripts/anim/3d_matches.json');
    process.exit(1);
  }

  const catalogList = JSON.parse(await readFile(catalogPath, 'utf8'));
  const catalogById = new Map(catalogList.map((entry) => [entry.id, entry]));

  // Pre-check all required source files before writing anything.
  const missing = [];
  const resolved = [];
  for (const row of rows) {
    const { id, slug } = row;
    const stillSrc = await firstExisting([
      path.join(srcRoot, 'out-all', 'still', `${id}.webp`),
      path.join(srcRoot, 'out-use', 'still', `${id}.webp`)
    ]);
    const animSrc = await firstExisting([
      path.join(srcRoot, 'out-all', 'anim', `${id}.webp`),
      path.join(srcRoot, 'out-use', 'anim', `${id}.webp`)
    ]);
    const clipSrc = path.join(dataDir, 'clips', `${id}-male.bin`);
    const cat = catalogById.get(id);
    if (!stillSrc) missing.push(`still: ${id}.webp (${slug})`);
    if (!animSrc) missing.push(`anim: ${id}.webp (${slug})`);
    if (!(await exists(clipSrc))) missing.push(`clip: clips/${id}-male.bin (${slug})`);
    if (!cat) missing.push(`catalog: ${id} (${slug})`);
    resolved.push({ row, stillSrc, animSrc, clipSrc, cat });
  }
  const skinSrc = path.join(dataDir, 'skins', 'male.jpg');
  if (!(await exists(skinSrc))) missing.push('skin: skins/male.jpg');

  if (missing.length) {
    console.error(`Missing ${missing.length} required input(s):`);
    for (const m of missing) console.error('  - ' + m);
    process.exit(1);
  }

  // Step 4 safety check: make sure no archive target already exists before modifying anything.
  const archiveConflicts = [];
  const toMove = [];
  for (const { row } of resolved) {
    const oldStill = path.join(ROOT, 'images', 'exercises', `${row.slug}.webp`);
    const dstStill = path.join(ARCHIVE_DIR, `${row.slug}.webp`);
    if (await exists(oldStill)) {
      if (await exists(dstStill)) archiveConflicts.push(dstStill);
      else toMove.push([oldStill, dstStill, 'still']);
    }
    const oldAnim = path.join(ROOT, 'images', 'exercises', 'anim', `${row.slug}.webp`);
    const dstAnim = path.join(ARCHIVE_ANIM_DIR, `${row.slug}.webp`);
    if (await exists(oldAnim)) {
      if (await exists(dstAnim)) archiveConflicts.push(dstAnim);
      else toMove.push([oldAnim, dstAnim, 'anim']);
    }
  }
  if (archiveConflicts.length) {
    console.error(`Archive target(s) already exist; stopping without changes:`);
    for (const c of archiveConflicts) console.error('  - ' + c);
    process.exit(1);
  }

  // Step 1: Copy stills and 24-frame strips.
  await mkdir(OUT_IMG_DIR, { recursive: true });
  let stillsCopied = 0;
  let animsCopied = 0;
  for (const { row, stillSrc, animSrc } of resolved) {
    await copyFile(stillSrc, path.join(OUT_IMG_DIR, `${row.slug}.webp`));
    stillsCopied++;
    await copyFile(animSrc, path.join(OUT_IMG_DIR, `${row.slug}-24.webp`));
    animsCopied++;
  }

  // Step 2: Copy gzip-compressed male clips, referenced rigs/equipment, and skin.
  const rigsNeeded = new Set();
  const equipNeeded = new Set();
  let clipsCopied = 0;
  let totalRawBytes = 0;
  let totalGzBytes = 0;

  for (const { row, clipSrc } of resolved) {
    const clipBuf = await readFile(clipSrc);
    const header = readClipHeader(clipBuf);
    if (header.rig) rigsNeeded.add(header.rig);
    if (header.prop) equipNeeded.add(header.prop);
    if (header.stationary) equipNeeded.add(header.stationary);
    if (Array.isArray(header.pieces)) {
      for (const piece of header.pieces) {
        if (Array.isArray(piece) && piece[0]) equipNeeded.add(piece[0]);
      }
    }
    if (Array.isArray(header.rigid)) {
      for (const name of header.rigid) {
        if (name) equipNeeded.add(name);
      }
    }
    const dst = path.join(OUT_MODELS_DIR, 'clips', `${row.id}-male.bin.gz`);
    await mkdir(path.dirname(dst), { recursive: true });
    const gz = gzipSync(clipBuf, { level: 9 });
    await writeFile(dst, gz);
    totalRawBytes += clipBuf.byteLength;
    totalGzBytes += gz.byteLength;
    clipsCopied++;
  }

  const missingAssets = [];
  for (const rig of [...rigsNeeded].sort()) {
    for (const ext of ['json', 'bin']) {
      const s = path.join(dataDir, 'rigs', `${rig}.${ext}`);
      if (!(await exists(s))) missingAssets.push(`rigs/${rig}.${ext}`);
    }
  }
  for (const eq of [...equipNeeded].sort()) {
    for (const ext of ['json', 'bin']) {
      const s = path.join(dataDir, 'equipment', `${eq}.${ext}`);
      if (!(await exists(s))) missingAssets.push(`equipment/${eq}.${ext}`);
    }
  }
  if (missingAssets.length) {
    console.error(`Missing ${missingAssets.length} referenced rig/equipment file(s):`);
    for (const m of missingAssets) console.error('  - ' + m);
    process.exit(1);
  }

  let rigsCopied = 0;
  for (const rig of [...rigsNeeded].sort()) {
    for (const ext of ['json', 'bin']) {
      const res = await copyGz(
        path.join(dataDir, 'rigs', `${rig}.${ext}`),
        path.join(OUT_MODELS_DIR, 'rigs', `${rig}.${ext}.gz`)
      );
      totalRawBytes += res.rawBytes;
      totalGzBytes += res.gzBytes;
    }
    rigsCopied++;
  }

  let equipCopied = 0;
  for (const eq of [...equipNeeded].sort()) {
    for (const ext of ['json', 'bin']) {
      const res = await copyGz(
        path.join(dataDir, 'equipment', `${eq}.${ext}`),
        path.join(OUT_MODELS_DIR, 'equipment', `${eq}.${ext}.gz`)
      );
      totalRawBytes += res.rawBytes;
      totalGzBytes += res.gzBytes;
    }
    equipCopied++;
  }

  const skinDst = path.join(OUT_MODELS_DIR, 'skins', 'male.jpg');
  await mkdir(path.dirname(skinDst), { recursive: true });
  await copyFile(skinSrc, skinDst);

  // Step 3: Rewrite EX_3D block in js/exercises.js.
  const ex3dEntries = resolved
    .slice()
    .sort((a, b) => a.row.slug.localeCompare(b.row.slug))
    .map(({ row, cat }) => {
      const seconds = Number((cat.frames / cat.fps).toFixed(2));
      const shares = (cat.muscles || []).map((m) => Number(m.share));
      return `  ${JSON.stringify(row.slug)}:[${JSON.stringify(row.id)},${seconds},${JSON.stringify(shares)}]`;
    });
  const newBlock = `${BEGIN_MARK}\nconst EX_3D={\n${ex3dEntries.join(',\n')}\n};\n${END_MARK}`;

  let exJs = await readFile(EXERCISES_JS, 'utf8');
  const bi = exJs.indexOf(BEGIN_MARK);
  const ei = exJs.indexOf(END_MARK);
  if (bi < 0 || ei < 0 || ei < bi) {
    console.error(`Could not find ${BEGIN_MARK} / ${END_MARK} markers in js/exercises.js`);
    process.exit(1);
  }
  exJs = exJs.slice(0, bi) + newBlock + exJs.slice(ei + END_MARK.length);

  // Step 4: Drop replaced slugs from EX_ANIM and move old files to archive/exercise-drawn/.
  const replacedSlugs = new Set(rows.map((r) => r.slug));
  let exAnimRemoved = 0;
  const exAnimMatch = exJs.match(/const EX_ANIM=\{([^}]*)\};/);
  if (exAnimMatch) {
    const inner = exAnimMatch[1].trim();
    const parts = inner ? inner.split(',') : [];
    const kept = [];
    for (const part of parts) {
      const m = /^'([^']+)'\s*:\s*(\d+)$/.exec(part.trim());
      if (!m) {
        kept.push(part);
        continue;
      }
      if (replacedSlugs.has(m[1])) exAnimRemoved++;
      else kept.push(part.trim());
    }
    exJs = exJs.replace(exAnimMatch[0], `const EX_ANIM={${kept.join(',')}};`);
  }

  await writeFile(EXERCISES_JS, exJs, 'utf8');

  let movedStills = 0;
  let movedAnims = 0;
  for (const [src, dst, kind] of toMove) {
    await moveFile(src, dst);
    if (kind === 'still') movedStills++;
    else movedAnims++;
  }

  const mb = (b) => (b / (1024 * 1024)).toFixed(2) + ' MB';
  console.log(`3D build complete (${rows.length} exercises):`);
  console.log(`  images/exercises/3d/: ${stillsCopied} stills, ${animsCopied} 24-frame strips`);
  console.log(`  models/: ${clipsCopied} clips, ${rigsCopied} rigs, ${equipCopied} equipment items, 1 skin (${mb(totalRawBytes)} raw -> ${mb(totalGzBytes)} gz)`);
  console.log(`  js/exercises.js: EX_3D rewritten (${ex3dEntries.length} entries), EX_ANIM pruned (-${exAnimRemoved})`);
  console.log(`  archive/exercise-drawn/: moved ${movedStills} stills, ${movedAnims} anim strips`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
