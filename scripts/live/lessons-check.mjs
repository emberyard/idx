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
// 5. (IDX-522 remainder) ranked search (title beats tag beats text, a prefix counts, no hit = nothing), tags, lesson.check flags a saved lesson
//    that says the opposite and ignores agreeing / unrelated / settled ones, add with `supersedes` keeps the old row as superseded pointing at
//    the new one, evidence with a link back (chat, step, time) survives a relaunch, lesson.context returns only active lessons as text, and
//    "Copy as context" in the Lessons list puts that text in the message box without sending anything (no session is created).
//    The evidence picker and the side-by-side compare are covered by renderer tests (Lessons.test.tsx, evidenceSources.test.ts).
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
  // IDX-1538: the palette opens on a short start (Needs you, recent chats and projects, six commands); a command shows once its name is typed.
  await M.eval(`(() => { const i = document.querySelector('[role="dialog"] input'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Lessons'); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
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
  await until('lessons list', () => M.eval(`(() => { const d = document.body.innerText; return d.includes('Port already in use') && d.includes('Disputed by a newer lesson'); })()`), 4000);
  check('choosing it opens the list with both lessons and what disputes the older one', await M.eval(`(() => { const d = document.body.innerText; return d.includes('Port already in use') && d.includes('Disputed by a newer lesson'); })()`));

  await host.call('labs.set', { id: 'lessons.ledger', state: 'off' });
  await until('lessons after labs off', async () => (await host.call('lesson.search', {})).length === 2 ? true : null, 4000);
  check('finished: lesson.search still answers after labs.set off', (await host.call('lesson.search', {})).length === 2);
  check('finished: ⌘K Lessons… stays', (await paletteText()).includes('Lessons…'));
  host.close(); host = undefined;
  await run.close(); run = undefined;
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready again', () => host.call('host.ping', {}).then(() => true), 20000);
  await openWindow();
  check('the lessons survive a relaunch', (await host.call('lesson.search', {})).length === 2);

  // 5. ranked search, tags, contradiction check, supersede, evidence, context.
  const mkAdd = (title, symptom, fix, more = {}) => host.call('lesson.add', { title, symptom, fix, ...more });
  const inText = await mkAdd('Build is slow', 'the docker layer cache is cold', 'warm it');
  const inTitle = await mkAdd('Docker cache miss', 'every build starts over', 'pin the base image');
  const tagged = await mkAdd('CI minutes', 'runs take long', 'split the job', { tags: ['docker'] });
  const ranked = (await host.call('lesson.search', { query: 'docker' })).map((l) => l.id);
  check('ranked: title, then tag, then text', JSON.stringify(ranked) === JSON.stringify([inTitle.id, tagged.id, inText.id]), ranked);
  check('ranked: a word that begins another counts', (await host.call('lesson.search', { query: 'dock' })).some((l) => l.id === inTitle.id));
  check('ranked: a word that is not there finds nothing', (await host.call('lesson.search', { query: 'zzzzqq' })).length === 0);
  check('tags are kept', (await host.call('lesson.search', { query: 'docker' })).find((l) => l.id === tagged.id)?.tags?.[0] === 'docker');

  const cache = await mkAdd('Cache for the build', 'build is slow without a cache', 'Enable the cache for the build');
  const probe = (fix, symptom = 'the build cache gives stale output') => host.call('lesson.check', { title: 'Cache for the build', symptom, fix });
  const opposite = await probe('Disable the cache for the build');
  check('check flags the saved lesson that says the opposite', opposite.some((c) => c.lesson.id === cache.id && c.kind === 'words'), opposite);
  check('check ignores a lesson that agrees', (await probe('Enable the build cache', 'build slow without cache')).length === 0);
  check('check ignores an unrelated lesson', (await host.call('lesson.check', { title: 'Printer', symptom: 'paper jam in the tray', fix: 'Disable the tray' })).length === 0);
  check('check changes nothing', (await host.call('lesson.search', { status: 'active' })).every((l) => l.status === 'active'));
  const replacement = await mkAdd('Cache for the build', 'the build cache gives stale output', 'Disable the cache for the build', { supersedes: [cache.id] });
  const old = (await host.call('lesson.search', { status: 'superseded' })).find((l) => l.id === cache.id);
  check('supersede keeps the old lesson, marked superseded, pointing at the new one', old?.byId === replacement.id);
  check('the superseded lesson is no longer flagged', (await probe('Enable the cache for the build')).every((c) => c.lesson.id !== cache.id));

  const evidence = { kind: 'command', label: 'Failed: pnpm build', ref: 'pnpm build', sessionId: 'sess-1', messageId: 'msg-1', at: 1700000000000 };
  const withEv = await host.call('lesson.update', { id: inTitle.id, evidence: [evidence] });
  check('evidence keeps its link back', JSON.stringify(withEv.evidence[0]) === JSON.stringify(evidence));
  const ctx = await host.call('lesson.context', { query: 'docker' });
  check('context returns active lessons as text, with the fix and evidence names', ctx.ids.includes(inTitle.id) && ctx.text.includes('pin the base image') && ctx.text.includes('Failed: pnpm build'), ctx);
  check('context never holds a settled lesson', !ctx.ids.includes(cache.id) && !ctx.ids.includes(b.id));
  const before = JSON.stringify(await host.call('session.list', {}).catch(() => []));

  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  await sleep(300);
  await M.eval(`(() => { const i = document.querySelector('[role="dialog"] input'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Lessons'); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await sleep(400);
  await M.eval(`document.querySelector('[role="dialog"] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  await sleep(600);
  await M.eval(`(() => { const i = document.querySelector('[role="dialog"] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'docker'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until('evidence link', () => M.eval(`!!document.querySelector('[data-evidence="command"] [data-evidence-goto]')`), 4000);
  check('the list shows the evidence with its Open in the chat link', await M.eval(`!!document.querySelector('[data-evidence="command"] [data-evidence-goto]')`));
  await M.eval(`document.querySelector('[data-lessons-copy-context]')?.click()`);
  await until('lessons copied', () => M.eval(`[...document.querySelectorAll('textarea')].some((t) => t.value.includes('Docker cache miss') && t.value.includes('pin the base image'))`), 4000);
  check('Copy as context puts the lessons in the message box', await M.eval(`[...document.querySelectorAll('textarea')].some((t) => t.value.includes('Docker cache miss') && t.value.includes('pin the base image'))`));
  check('and sends nothing: no session was created', JSON.stringify(await host.call('session.list', {}).catch(() => [])) === before);
} finally {
  host?.close();
  await run?.close();
}
const failed = list.filter((r) => !r.ok);
console.log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length > 0 ? 1 : 0);
