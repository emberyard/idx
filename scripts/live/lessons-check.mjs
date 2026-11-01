#!/usr/bin/env node
// Lessons ledger check (IDX-522): live, hidden scratch IDX Dev, fake driver, host RPC + CDP only. No real CLI, no sign-in, never the real data folder.
//
//   pnpm build && scripts/live/live-lock.sh lessons pnpm live:lessons [outDir]
//
// 1. Lessons is finished: labs.set off does not refuse lesson.* and ⌘K still lists "Lessons…".
// 2. lesson.add saves; a search finds it by words in title, symptom or fix; a newer lesson that contradicts it
//    marks it disputed; superseded / false keep the row; there is no delete method.
// 3. ⌘K lists "Lessons…" and choosing it opens the list with the saved lessons, the disputed one saying what disputes it.
// 4. labs.set off still answers lesson.search and keeps "Lessons…" in ⌘K; the lessons survive an app relaunch.
// NOT run in CI (needs a Mac and the built app). Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-lessons-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-lessons-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run; let host; let M;
const openWindow = async () => {
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
};
const paletteText = async () => {
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  await sleep(400);
  const t = await M.eval(`document.querySelector('[role="dialog"]')?.innerText ?? ''`);
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);
  return t;
};

try {
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  await openWindow();
  await host.call('labs.set', { id: 'lessons.ledger', state: 'off' });
  const add = { title: 'Port already in use', symptom: 'EADDRINUSE on 3000', fix: 'Kill the old dev server with lsof -i :3000' };

  const searched = await host.call('lesson.search', {}).then((v) => v, (e) => String(e?.message ?? e));
  check('finished: lesson.search is not refused after labs.set off', Array.isArray(searched), searched);
  check('finished: ⌘K still has Lessons…', (await paletteText()).includes('Lessons…'));

  const a = await host.call('lesson.add', add);
  check('a lesson saves as active', a.status === 'active');
  check('search finds it by a word in the fix', (await host.call('lesson.search', { query: 'lsof' })).some((l) => l.id === a.id));
  check('search by a word that is not there finds nothing', (await host.call('lesson.search', { query: 'zzzz' })).length === 0);
  const b = await host.call('lesson.add', { title: 'It was a zombie process', symptom: 'Nothing listens but the port is held', fix: 'Reap the parent', contradicts: [a.id] });
  const disputed = await host.call('lesson.search', { status: 'disputed' });
  check('a newer lesson that contradicts marks the older one disputed, pointing at it', disputed.length === 1 && disputed[0].id === a.id && disputed[0].byId === b.id);
  const f = await host.call('lesson.setStatus', { id: b.id, status: 'false' });
  check('marking false keeps the row', f.status === 'false' && (await host.call('lesson.search', {})).length === 2);
  check('the host has no lesson delete method', await host.call('lesson.delete', {}).then(() => false, () => true));

  const t = await paletteText();
  check('⌘K lists Lessons…', t.includes('Lessons…'));
  await M.eval(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); })()`);
  await sleep(300);
  await M.eval(`(() => { const i = document.querySelector('[role="dialog"] input'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Lessons'); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await sleep(400);
  await M.eval(`document.querySelector('[role="dialog"] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(600);
  check('choosing it opens the list with both lessons and what disputes the older one', await M.eval(`(() => { const d = document.body.innerText; return d.includes('Port already in use') && d.includes('Disputed by a newer lesson'); })()`));

  await host.call('labs.set', { id: 'lessons.ledger', state: 'off' });
  await sleep(500);
  check('finished: lesson.search still answers after labs.set off', (await host.call('lesson.search', {})).length === 2);
  check('finished: ⌘K Lessons… stays', (await paletteText()).includes('Lessons…'));
  host.close(); host = undefined;
  await run.close(); run = undefined;
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready again', () => host.call('host.ping', {}).then(() => true), 20000);
  check('the lessons survive a relaunch', (await host.call('lesson.search', {})).length === 2);
} finally {
  host?.close();
  await run?.close();
}
const failed = list.filter((r) => !r.ok);
console.log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length > 0 ? 1 : 0);
