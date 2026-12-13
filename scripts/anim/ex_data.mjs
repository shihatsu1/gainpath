import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
for (const file of ['js/exercises.js', 'js/workout.js']) {
  const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  vm.runInContext(source, context, {filename: file});
}

const rows = vm.runInContext(`(() => {
  const images = new Map();
  // The day lists the app really uses are DAY_EX; the other EX keys only seed the exercise pool.
  const daySlugs = new Set(Object.values(DAY_EX).flat().map(name => exSlug(EX_OLD_NAME[name] || name)));
  for (const exercises of Object.values(EX)) {
    for (const ex of exercises) {
      const slug = exSlug(EX_OLD_NAME[ex.name] || ex.name);
      if (!images.has(slug)) {
        images.set(slug, {
          slug,
          names: [],
          mg: ex.mg,
          equipment: ex.equip || EQUIP_LABELS[equipRank(ex)].toLowerCase(),
          loop: exLoopSeq(slug) || 'off',
          img_rev: EX_IMG_REV[slug] ?? null,
          in_program: daySlugs.has(slug)
        });
      }
      const image = images.get(slug);
      if (!image.names.includes(ex.name)) image.names.push(ex.name);
    }
  }
  const missing = [...daySlugs].filter(slug => !images.has(slug));
  if (missing.length) throw new Error('DAY_EX names without a picture: ' + missing.join(', '));
  return [...images.values()].sort((a, b) => a.slug.localeCompare(b.slug, 'en'));
})()`, context);

process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
