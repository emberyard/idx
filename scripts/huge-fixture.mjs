#!/usr/bin/env node
// IDX-512: a synthetic huge project for watcher / listing tests. NEVER point tests at a real project.
//   node scripts/huge-fixture.mjs create [dirs=55000] [outDir]   -> prints the fixture path (under the OS temp dir by default)
//   node scripts/huge-fixture.mjs clean <path>                   -> removes a fixture (refuses any path that is not a fixture)
// Shape: top-level folders of 100 x 10 leaf folders (so 50k+ folders without one giant listing), a few files in some leaves, plus
// one flat folder with 20,000 files ("flat") to exercise the big-listing path. Built with sync mkdir: ~55k folders in about 5 s.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

export const FIXTURE_PREFIX = 'idx-512-huge-';

export function createFixture({ dirs = 55_000, out } = {}) {
  const root = out ? resolve(out) : mkdtempSync(join(tmpdir(), FIXTURE_PREFIX));
  mkdirSync(root, { recursive: true });
  const perTop = 1000; // 100 mid folders x 10 leaves
  const tops = Math.ceil(dirs / (perTop + 100));
  let made = 0;
  for (let t = 0; t < tops; t++) {
    for (let m = 0; m < 100; m++) {
      for (let l = 0; l < 10; l++) {
        mkdirSync(join(root, `top${String(t).padStart(3, '0')}`, `mid${String(m).padStart(3, '0')}`, `leaf${l}`), { recursive: true });
        made++;
      }
      if (m % 7 === 0) writeFileSync(join(root, `top${String(t).padStart(3, '0')}`, `mid${String(m).padStart(3, '0')}`, 'notes.txt'), 'x');
    }
    made += 100;
  }
  mkdirSync(join(root, 'flat'));
  for (let i = 0; i < 20_000; i++) writeFileSync(join(root, 'flat', `file${String(i).padStart(5, '0')}.txt`), '');
  writeFileSync(join(root, 'README.md'), '# huge fixture\n');
  writeFileSync(join(root, '.gitignore'), 'ignored-dir/\n');
  return { root, folders: made };
}

export function cleanFixture(path) {
  const p = resolve(path);
  if (!basename(p).startsWith(FIXTURE_PREFIX) && !existsSync(join(p, '.idx-512-fixture'))) throw new Error(`refusing to delete ${p}: not a huge-fixture folder`);
  rmSync(p, { recursive: true, force: true });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'create') {
    const t0 = Date.now();
    const r = createFixture({ dirs: a ? Number(a) : 55_000, ...(b ? { out: b } : {}) });
    if (b) writeFileSync(join(r.root, '.idx-512-fixture'), 'safe to delete\n');
    console.error(`created ${r.folders} folders + 20,000 flat files in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    console.log(r.root);
  } else if (cmd === 'clean' && a) { cleanFixture(a); console.error(`removed ${a}`); } else { console.error('usage: huge-fixture.mjs create [dirs] [outDir] | clean <path>'); process.exit(2); }
}
