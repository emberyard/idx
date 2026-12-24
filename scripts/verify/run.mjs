#!/usr/bin/env node
// Verify walks (.claude/skills/verify/SKILL.md). Run by hand, never a merge gate:
//   pnpm build && scripts/live/live-lock.sh --exclusive=verify verify node scripts/verify/run.mjs [walk ...]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeApp } from './app.mjs';
import { WALKS } from './walks.mjs';

const asked = process.argv.slice(2);
const unknown = asked.filter((n) => !WALKS[n]);
if (unknown.length) {
  console.error(`no walk named ${unknown.join(', ')}. Walks: ${Object.keys(WALKS).join(', ')}`);
  process.exit(2);
}
const names = asked.length ? Object.keys(WALKS).filter((n) => asked.includes(n)) : Object.keys(WALKS);
const OUT = '/private/tmp/idx-verify-out';
mkdirSync(OUT, { recursive: true });

const started = Date.now();
const app = await makeApp();
let stopping = null;
const stop = () => (stopping ??= app.stop());
const bail = (code, why) => { console.log(`FAIL ${why}`); void stop().finally(() => process.exit(code)); };
const timer = setTimeout(() => bail(3, 'the walks took over 8 minutes and were stopped'), 480_000);
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => bail(130, sig));

let failed = 0;
try {
  await app.seed();
  console.log(`seeded in ${Math.round((Date.now() - started) / 1000)} s`);
  for (const name of names) {
    const t = Date.now();
    const errors = app.errors.length;
    let why = '';
    try {
      await WALKS[name](app);
      if (app.errors.length > errors) why = `page error: ${app.errors[errors]}`;
    } catch (e) {
      why = String(e.message ?? e);
      await app.picture(join(OUT, `${name}.png`)).catch(() => {});
    }
    if (why) failed += 1;
    console.log(`${why ? 'FAIL' : 'PASS'} ${name.padEnd(9)} ${((Date.now() - t) / 1000).toFixed(1)} s${why ? `  ${why.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`);
  }
} catch (e) {
  failed += 1;
  console.log(`FAIL could not start: ${e.message ?? e}`);
  if (app.run) console.log(app.run.output().slice(-1500));
} finally {
  clearTimeout(timer);
  await stop();
}
const code = failed || process.exitCode ? 1 : 0; // the app's screen guard sets exitCode on a leak
console.log(`${code ? 'FAIL' : 'PASS'} ${names.length - failed}/${names.length} walks in ${Math.round((Date.now() - started) / 1000)} s${failed ? `; pictures: ${OUT}` : ''}`);
process.exit(code);
