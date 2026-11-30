#!/usr/bin/env node
// What's new check (IDX-331): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/whatsnew-check.mjs [outDir]
//
// A hidden scratch IDX Dev; never the user's data, Keychain, CLIs or screen.
//   1. A first install (no version recorded yet) shows NO card, and the running version is remembered (IDX-336).
//   2. The next launch of the same version shows nothing (once per version).
//   3. A launch after an update (an older version remembered): one quiet card "What's new in ...", not a dialog, and it takes no focus.
//   4. Its button opens Settings > About at the What's new list: the running version first, the first release last, scrollable.
//   5. Help > What's New opens the same list.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, clickButton, hold, killLeftovers, launch, log, rendererFor, results, settled, until, livePorts } from './lib.mjs';
import { readFileSync } from 'node:fs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-whatsnew-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-whatsnew-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']); // a fixed renderer port keeps localStorage across relaunches
const { list, check } = results();
const VERSION = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8')).version;
const ENV = { IDX_FAKE_DRIVER: '1', IDX_LIVE_WHATS_NEW: '1' }; // IDX-334: the other checks start with the version already told

let run;
let M;
const open = async () => {
  run = await launch(DIR, PORTS, ENV);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
};
const quit = async () => { M?.close(); await run.close().catch(() => {}); await settled(run); };
const seen = () => M.eval(`localStorage.getItem('idx.whatsnew.seen')`);
const card = () => M.eval(`(() => { const t = [...document.querySelectorAll('[role=status]')].find((e) => /What.s new in/.test(e.innerText)); return t ? { text: t.innerText.replace(/\\s+/g, ' '), focused: t.contains(document.activeElement) } : null; })()`);
const dialogs = () => M.eval(`document.querySelectorAll('[role=dialog], [role=alertdialog]').length`);

try {
  await open();
  check('first install (no version recorded): no card, and the running version is remembered', (await until('version remembered', async () => (await seen()) === VERSION, 6000).catch(() => false)) === true && (await card()) === null, { card: await card(), seen: await seen() });
  await quit();
  await open();
  check('same version again: no card (once per version)', await hold('no second whats-new card', async () => (await card()) === null, 1500), await card());
  // an update: an older version was the last one told
  await M.eval(`localStorage.setItem('idx.whatsnew.seen', '0.1.20'); true`);
  await quit();
  await open();
  const c = await until('card', card, 8000).catch(() => null);
  check('after an update: one quiet "What\'s new in" card for this version', !!c && c.text.includes(VERSION), c);
  check('the card shows the headlines and a button to the full list', !!c && /See what.s new/.test(c.text), c?.text);
  check('the card is not a dialog and takes no focus', (await dialogs()) === 0 && c?.focused === false, { dialogs: await dialogs(), focused: c?.focused });
  check('the version is marked as told at once', (await seen()) === VERSION, await seen());
  check('the card button opens the list', await clickButton(M, "^See what.s new$"));
  await until('list', () => M.eval(`!!document.querySelector('[data-testid=whats-new]')`), 8000);
  // IDX-1433 (IDX-1327): About shows WHATS_NEW.shownFirst versions and folds the rest behind "All release notes · N older"; open it to read the whole list.
  await M.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=whats-new] button')].find((x) => /^All release notes/.test(x.innerText.trim())); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); })()`);
  await until('older versions listed', () => M.eval(`document.querySelectorAll('[data-testid=whats-new] section[data-version]').length >= 27`), 8000);
  const info = await M.eval(`(() => { const r = document.querySelector('[data-testid=whats-new]'); const v = [...r.querySelectorAll('section[data-version]')].map((s) => s.getAttribute('data-version')); return { v, nested: !!r.querySelector('.overflow-y-auto, .overflow-auto'), text: r.innerText.length }; })()`);
  check('Settings > About lists the running version first and the first release last', info.v[0] === VERSION && info.v[info.v.length - 1] === '0.1.0' && info.v.length >= 27, { first: info.v[0], last: info.v[info.v.length - 1], n: info.v.length });
  check('the list is one list in the Settings page, not a scroller inside a scroller', info.nested === false && info.v.length >= 27, info);
  check('no ticket numbers in the shown text', !(await M.eval(`/\\b[A-Z][A-Z0-9]+-\\d+\\b/.test(document.querySelector('[data-testid=whats-new]').innerText)`)));
  const groups = await M.eval(`(() => { const secs = [...document.querySelectorAll('[data-testid=whats-new] section[data-version]')]; const bad = secs.filter((s) => !s.querySelector('[data-whats-new-group=see]') || [...s.querySelectorAll('h1, h2, h3, h4, h5, [role=heading]')].some((h) => /You will see this|Behind the scenes/.test(h.innerText)) || !/\\d{1,2} [A-Z][a-z]{2}.* · v\\d/.test(s.innerText) || s.querySelector('[data-whats-new-group=behind]')); return { n: secs.length, badVersions: bad.map((s) => s.getAttribute("data-version")).slice(0, 5), bad: bad.length, first: (secs[0] && secs[0].innerText) || '' }; })()`);
  // Each version is a date plus a summary. Engineering notes stay in the changelog and out of About.
  const listed = await M.eval(`document.querySelector('[data-testid=whats-new]')?.innerText ?? ''`);
  // v0.1.68's own notes name the two old groups in a sentence, so the group labels are looked for as headings, not as any text.
  const headings = await M.eval(`[...document.querySelectorAll('[data-testid=whats-new] h1, [data-testid=whats-new] h2, [data-testid=whats-new] h3, [data-testid=whats-new] h4, [data-testid=whats-new] [role=heading]')].map((h) => h.innerText.trim())`);
  const hint = await M.eval(`document.querySelector('[data-testid=whats-new]')?.innerText.includes('What changed in each version, newest first.') ?? false`);
  check('each version leads with its date, and Behind the scenes stays out of About', groups.bad === 0 && groups.n >= 27 && hint === true && headings.every((h) => !/You will see this|Behind the scenes/.test(h)) && !listed.includes('A changelog fragment can mark a line as behind the scenes'), { ...groups, hint, leaked: listed.includes('A changelog fragment can mark a line as behind the scenes') });
  await M.shot(join(OUT, 'whatsnew-about.png'));
  await quit();
  await open();
  check('next launch after the card: no card again', await hold('card stays gone', async () => (await card()) === null, 1500), await card());

  // Help > What's New opens the same list from anywhere
  const helped = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const help = Menu.getApplicationMenu().items.find((i) => i.role === 'help' || i.label === 'Help'); const it = help.submenu.items.find((i) => /^What.s New/.test(i.label)); if (it) it.click(); return it ? it.label : null; })()`).catch((e) => String(e));
  check('Help menu has What\'s New', typeof helped === 'string' && /^What.s New/.test(helped), helped);
  check('Help > What\'s New opens Settings > About at the list', (await until('list via menu', () => M.eval(`!!document.querySelector('[data-testid=whats-new]')`), 8000).catch(() => false)) === true);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'whatsnew-results.json'), JSON.stringify({ list }, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
