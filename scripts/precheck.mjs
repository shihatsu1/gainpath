#!/usr/bin/env node
// Pre-release gate: runs lint, test:units, test:data, test:a11y, test:i18n, test:sw, test:worker, test:watch and visual-check in sequence and
// stops at the first failure with a banner naming the step. Exits non-zero on
// any failure so it can't be skimmed past. See RELEASING.md.
//
// Usage: npm run precheck
//        npm run precheck -- --keep-going   (GitHub: run every suite, list the failures, still exit non-zero)

import { spawnSync } from 'child_process';

const STEPS = ['lint', 'test:units', 'test:data', 'test:a11y', 'test:i18n', 'test:sw', 'test:worker', 'test:watch', 'visual-check'];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const keepGoing = process.argv.includes('--keep-going'), failed = [];

for (const [i, step] of STEPS.entries()) {
  console.log(`\n=== precheck ${i + 1}/${STEPS.length}: npm run ${step} ===\n`);
  const t0 = Date.now();
  const r = spawnSync(npm, ['run', '--silent', step], { stdio: 'inherit' });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.status !== 0) {
    const bar = '!'.repeat(60);
    console.error(`\n${bar}\n  PRECHECK FAILED at step ${i + 1}/${STEPS.length}: ${step} (exit ${r.status ?? r.signal}, ${secs}s)\n  Do not release. Fix this step and re-run npm run precheck.\n${bar}\n`);
    if (!keepGoing) process.exit(r.status || 1);
    failed.push(step);
    continue;
  }
  console.log(`\n--- ${step} passed (${secs}s) ---`);
}

if (failed.length) {
  console.error(`\n=== PRECHECK FAILED: ${failed.join(', ')} ===\n`);
  process.exit(1);
}
console.log(`\n=== PRECHECK PASSED: ${STEPS.join(' → ')} ===\n`);
