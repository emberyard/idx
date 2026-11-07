#!/usr/bin/env node
// Frecency live check (IDX-539): run before a release that touches Labs > Frecency, ⌘K ranking or the New chat "In:" row, after `pnpm build`.
//
//   node scripts/live/frecency-check.mjs [outDir]      (pnpm live:frecency; run it as scripts/live/live-lock.sh frecency pnpm live:frecency)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP + host RPC only; never the user's data or screen). Three projects in
// the window. Checks:
//   1. Frecency is finished: labs.set off still records opens. Opening gamma twice, alpha once and beta last records them;
//      the "In:" row and Go to project put the habit (gamma) first, then the rest by recency;
//   2. labs.set off again does not drop the scores or restore most-recently-opened order;
//   3. a page address is remembered without its query; Forget empties the list.
// Exit 0 only when every check passes. Written without a Mac to run it on: the first Mac run may need selector fixes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, see, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-frecency-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-frecency-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const GAP = 3300; // FRECENCY.minGapMs + slack: two opens closer than this count once
let run;
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);

try {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const ids = {};
  for (const name of ['alpha', 'beta', 'gamma']) {
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    ids[name] = (await host.call('project.create', { path, name })).id;
  }
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await see('intro', () => C.eval(`!![...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))`), 2000);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await openAllProjects(C);
  const open = async (name) => { await T(C, `s.actions.openChat(${JSON.stringify(ids[name])}); return 1`); await sleep(GAP); };
  const inRow = async () => {
    await T(C, `s.actions.newChat(); return 1`);
    await until('In row', () => C.eval(`!!document.querySelector('[data-in-row]')`), 10000);
    await C.eval(`window.dispatchEvent(new Event('focus'))`); // the window re-reads the scores on focus
    await sleep(800);
    return C.eval(`[...document.querySelectorAll('[data-in-option]')].map((b) => b.dataset.inOption).filter((x) => x !== 'none')`);
  };
  const goTo = async () => {
    await T(C, `s.actions.setPaletteOpen(true, 'projects'); return 1`);
    await sleep(900);
    const names = await C.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.innerText.trim().split('\\n')[0])`);
    await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await T(C, `s.actions.setPaletteOpen(false); return 1`);
    return names.filter((n) => ['alpha', 'beta', 'gamma'].includes(n));
  };
  const scores = async (kind = 'project') => (await host.call('frecency.scores', { kind })).scores;

  // ---------- 1. Finished: labs.set off still records ----------
  await host.call('labs.set', { id: 'nav.frecency', state: 'off' });
  await sleep(400);
  for (const n of ['gamma', 'alpha', 'gamma', 'beta']) await open(n);
  const s = await scores();
  check('1 finished: opens are recorded after labs.set off, gamma (twice) above alpha and beta', s[0]?.key === ids.gamma && s.length >= 3, s);
  const onIn = await inRow();
  check('1 the In: row puts the habit first (gamma), then the rest by recency (beta, alpha)', JSON.stringify(onIn.slice(0, 3)) === JSON.stringify([ids.gamma, ids.beta, ids.alpha]), onIn);
  const onGo = await goTo();
  check('1 Go to project puts gamma first', onGo[0] === 'gamma', onGo);

  // ---------- 2. labs.set off again keeps the scores and the habit order ----------
  await host.call('labs.set', { id: 'nav.frecency', state: 'off' });
  await until('scores kept', async () => (await scores()).length >= 3, 8000);
  check('2 labs.set off again keeps the scores', (await scores()).length >= 3);
  const backIn = await inRow();
  check('2 the habit order stays (not most-recently-opened)', JSON.stringify(backIn.slice(0, 3)) === JSON.stringify([ids.gamma, ids.beta, ids.alpha]), backIn);

  // ---------- 3. privacy and Forget ----------
  await host.call('frecency.record', { kind: 'url', key: 'https://example.com/a/b?token=secret#frag' });
  await host.call('frecency.record', { kind: 'url', key: 'file:///Users/x/private.html' });
  const urls = await scores('url');
  check('3 a page address is kept without its query or fragment; a file: address is not kept', urls.length === 1 && urls[0].key === 'https://example.com/a/b', urls);
  const gone = await host.call('frecency.forget', {});
  check('3 Forget clears everything', gone.removed >= 4 && (await scores()).length === 0 && (await scores('url')).length === 0, gone);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'frecency-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
