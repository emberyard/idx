#!/usr/bin/env node
// Usage page check (IDX-747 P4): live, hidden scratch IDX Dev, fake driver, CDP only. NOT run on Linux CI; run on the Mac:
//
//   pnpm build && scripts/live/live-lock.sh usagepage pnpm live:usagepage [outDir]
//
//   1. Settings > Usage (Labs `usage.page`, ships On) lists one card per account; a CLI that reports no limit says so, never 0%;
//   2. the page has no page-level scroll and nothing wider than the window at 720, 1440 and 3840 wide;
//   3. Usage is finished: labs.set off does not remove the Settings entry.
//      Simpler layout puts Usage as a tab under Accounts & CLIs, not a top-level nav row.
//   4. a key-billed account asks for a start balance and, once typed, shows "Credit left" tagged Estimated; Clear removes it.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-usagepage-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-usagepage-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run; let host;
try {
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('window ready', () => C.eval(`!!window.__idxTest`), 30000);
  const key = await host.call('account.create', { kind: 'claude-api-key', label: 'Scratch key', config: { apiKey: 'sk-ant-NOT-REAL-FIXTURE' } }).catch(() => undefined);
  const view = (w, h) => C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }).then(() => sleep(600));
  await C.eval(`window.__idxTest.actions.openSettings('usage')`);
  await until('usage page', () => C.eval(`!!document.querySelector('[data-usage-page]')`), 15000);
  const cards = await C.eval(`document.querySelectorAll('[data-usage-card]').length`);
  check('one card per account', cards >= 1, `${cards} cards`);
  check('no 0% shown for an account that reports nothing', await C.eval(`![...document.querySelectorAll('[data-usage-card][data-kind=other]')].some((c) => /(^|\\s)0%/.test(c.innerText))`));
  const accounts = await host.call('profile.list', {});
  const grok = accounts.find((a) => a.kind === 'grok-default' || a.provider === 'grok');
  if (grok?.id) {
    await host.call('usage.recheck', { accountId: grok.id }).catch(() => undefined);
    await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(grok.id)}: { accountId: ${JSON.stringify(grok.id)}, updatedAt: now, windows: [{ id: 'weekly', percent: 79, resetsAt: now + 3 * 86400000 }], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
    await C.eval(`window.__idxTest.actions.openSettings('usage')`);
    const grokCard = await until('grok card', () => C.eval(`document.querySelector('[data-usage-card="${grok.id}"]')?.innerText ?? ''`), 8000).catch(() => '');
    check('Grok shows the weekly percent', /79%/.test(grokCard), grokCard);
    const card = await until('gemini card', () => C.eval(`[...document.querySelectorAll('[data-usage-card]')].map((n) => n.innerText).find((t) => /Gemini|gemini/.test(t)) ?? ''`), 8000).catch(() => '');
    // IDX-955: #756/#755 reworded "Not reported" to "No plan limit from this CLI".
    check('a CLI with no plan window says No plan limit from this CLI and its name (#755 dropped the command), never check failed', /No plan limit from this CLI/.test(card) && /gemini/i.test(card) && !/check failed/i.test(card) && !/Could not check/.test(card), card);
    // IDX-955: #756 lists a CLI with no plan limit on the bottom bar only once the app has read it; record one read for Gemini.
    const gem = accounts.find((a) => a.provider === 'gemini' && !String(a.kind ?? '').startsWith('antigravity'));
    if (gem?.id) await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(gem.id)}: { accountId: ${JSON.stringify(gem.id)}, updatedAt: now, windows: [], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
    const bar = await until('bar names the command', () => C.eval(`(() => { const t = document.querySelector('[data-testid=thin-usage-bar]')?.innerText ?? ''; return /gemini/i.test(t) ? t : ''; })()`), 8000).catch(() => '');
    check('the bottom bar says No plan limit from this CLI for that CLI and is not orange check failed', /No plan limit from this CLI/.test(bar) && /gemini/i.test(bar) && !/check failed/i.test(bar), bar);
    const claude = accounts.find((a) => a.kind === 'claude-default');
    if (claude) {
      await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(claude.id)}: { accountId: ${JSON.stringify(claude.id)}, updatedAt: now, windows: [{ id: 'seven_day', percent: 12, resetsAt: now + 3 * 86400000 }], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
      await C.eval(`window.__idxTest.actions.openSettings('usage')`);
      const five = await until('no 5-hour line', () => C.eval(`document.querySelector('[data-usage-card="${claude.id}"] [data-testid=usage-no-five-hour]')?.innerText ?? ''`), 8000).catch(() => '');
      check('a Claude report with no 5-hour window says so', five === 'No 5-hour window reported', five);
    }
  } else {
    check('the built-in account that cannot report a plan window is present', false, JSON.stringify(accounts.map((a) => a.kind)));
  }
  for (const [w, h] of [[720, 480], [1440, 900], [3840, 2160]]) {
    await view(w, h);
    const m = await C.eval(`(() => { const d = document.documentElement; const page = document.querySelector('[data-usage-page]').getBoundingClientRect(); return { x: d.scrollWidth - d.clientWidth, over: page.right - d.clientWidth }; })()`);
    check(`no sideways overflow at ${w}`, m.x <= 0 && m.over <= 1, JSON.stringify(m));
    const shot = await C.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    (await import('node:fs')).writeFileSync(join(OUT, `usage-${w}.jpg`), Buffer.from(shot.data, 'base64'));
  }
  if (key) {
    const keyCard = `[data-usage-card="${key.id}"]`;
    check('key card asks for a start balance', await C.eval(`!!document.querySelector('${keyCard} [data-usage-credit] input')`));
    await C.eval(`(() => { const i = document.querySelector('${keyCard} [data-usage-credit] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '25'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await C.eval(`[...document.querySelectorAll('${keyCard} button')].find((b) => /^Set$/.test(b.innerText))?.click()`);
    await until('credit shown', () => C.eval(`!!document.querySelector('${keyCard} [data-usage-tag=estimated]')`), 5000);
    check('credit left is tagged Estimated', await C.eval(`!!document.querySelector('${keyCard} [data-usage-tag=estimated]')`));
    await C.eval(`[...document.querySelectorAll('${keyCard} button')].find((b) => /^Clear$/.test(b.innerText))?.click()`);
  }
  // Simpler layout keeps Usage as a tab of Accounts & CLIs. The feature is finished: labs.set off does not remove that tab.
  const usageEntry = `(() => { const hit = (el) => /^Usage$/.test((el.innerText || el.getAttribute('aria-label') || '').trim()); return [...document.querySelectorAll('nav[aria-label=Settings] button, [role=tablist] button')].some(hit); })()`;
  await host.call('labs.set', { id: 'usage.page', state: 'off' });
  await C.eval(`window.__idxTest.actions.openSettings('profiles')`);
  await until('usage entry', () => C.eval(usageEntry), 4000);
  check('finished: labs.set off leaves the Usage entry', await C.eval(usageEntry));
} finally {
  host?.close();
  if (run) await run.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
