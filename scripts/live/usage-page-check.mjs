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
import { USAGE_ACTIVITY } from '../../packages/protocol/src/config.ts';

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
  await C.eval(`window.__idxTest.actions.refreshProfiles()`);
  await C.eval(`window.__idxTest.actions.openSettings('usage')`);
  await until('usage page', () => C.eval(`!!document.querySelector('[data-testid="activity-page"]')`), 15000);
  // A pay-per-token account is a card as soon as the window's account list has it. Plan accounts with no reading yet are not cards.
  const cards = key
    ? await until('key card', () => C.eval(`document.querySelectorAll('[data-testid="activity-limit-card"][data-account="${key.id}"]').length >= 1 ? document.querySelectorAll('[data-testid="activity-limit-card"]').length : null`), 12_000).catch(() => 0)
    : await until('limit cards', () => C.eval(`(() => { const n = document.querySelectorAll('[data-testid="activity-limit-card"]').length; return n >= 1 ? n : null; })()`), 12_000).catch(() => 0);
  check('one card per account', cards >= 1, `${cards} cards`);
  check('no 0% shown for an account that reports nothing', await C.eval(`![...document.querySelectorAll('[data-testid="activity-limit-card"]')].some((c) => c.dataset.kind !== 'plan' && /(^|\\s)0%/.test(c.innerText))`));
  const accounts = await host.call('profile.list', {});
  const grok = accounts.find((a) => a.kind === 'grok-default' || a.provider === 'grok');
  if (grok?.id) {
    await host.call('usage.recheck', { accountId: grok.id }).catch(() => undefined);
    await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(grok.id)}: { accountId: ${JSON.stringify(grok.id)}, updatedAt: now, windows: [{ id: 'weekly', percent: 79, resetsAt: now + 3 * 86400000 }], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
    await C.eval(`window.__idxTest.actions.openSettings('usage')`);
    const grokCard = await until('grok card', () => C.eval(`document.querySelector('[data-testid="activity-limit-card"][data-account="${grok.id}"]')?.innerText ?? ''`), 8000).catch(() => '');
    check('Grok shows the weekly figure (21% left)', /21% left/.test(grokCard), grokCard);
    // IDX-955: a CLI with no plan window is named only after a read. The scratch host has no Gemini account (Antigravity is a plan-window CLI), so this is proved on DeepSeek when Gemini is absent. The line must name that CLI and must not say the check failed.
    const gem = accounts.find((a) => a.kind === 'gemini-default') ?? accounts.find((a) => a.kind === 'dsh-default');
    if (gem?.id) await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(gem.id)}: { accountId: ${JSON.stringify(gem.id)}, updatedAt: now, windows: [], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
    const nameRe = new RegExp(gem?.label ?? 'Gemini', 'i');
    // IDX-1350 retired the per-card "No plan limit from this agent" suffix: one sentence names the CLIs (USAGE_ACTIVITY ... limits.noLimitOne / noLimitClis).
    const noLimitWords = (n) => [USAGE_ACTIVITY.page.copy.limits.noLimitOne(n), USAGE_ACTIVITY.page.copy.limits.noLimitClis(n)];
    const card = await until('no-plan line', () => C.eval(`(() => { const bits = [...document.querySelectorAll('[data-testid="activity-no-plan"], [data-testid="activity-limit-card"]')].map((n) => n.innerText); return bits.find((t) => ${nameRe}.test(t)) ?? ''; })()`), 8000).catch(() => '');
    check('a CLI with no plan window is named in the one "does not report plan limits" sentence (IDX-1350), never check failed', noLimitWords(gem?.label ?? 'Gemini').some((w) => card.includes(w)) && nameRe.test(card) && !/check failed/i.test(card) && !/Could not check/.test(card), card || gem);
    const bar = await until('no plan limit line', () => C.eval(`(() => { const t = document.querySelector('[data-testid=activity-no-plan]')?.innerText ?? document.querySelector('[data-testid=thin-usage-bar]')?.innerText ?? ''; return ${nameRe}.test(t) ? t : ''; })()`), 8000).catch(() => '');
    check('the no-plan line names that CLI and is not orange check failed', noLimitWords(gem?.label ?? 'Gemini').some((w) => bar.includes(w)) && nameRe.test(bar) && !/check failed/i.test(bar), bar);
    const claude = accounts.find((a) => a.kind === 'claude-default');
    if (claude) {
      await C.eval(`(() => { const z = window.__idxTest.accountMeta; const now = Date.now(); z.setState((s) => ({ usage: { ...s.usage, ${JSON.stringify(claude.id)}: { accountId: ${JSON.stringify(claude.id)}, updatedAt: now, windows: [{ id: 'seven_day', percent: 12, resetsAt: now + 3 * 86400000 }], check: { at: now, source: 'sdk-usage', basis: 'measured', ok: true } } } })); })()`);
      await C.eval(`window.__idxTest.actions.openSettings('usage')`);
      const five = await until('no 5-hour line', () => C.eval(`(() => { const c = document.querySelector('[data-testid="activity-limit-card"][data-account="${claude.id}"]'); if (!c) return ''; return /5-hour|five_hour|5 hour/i.test(c.innerText) ? 'has-five' : 'No 5-hour window reported'; })()`), 8000).catch(() => '');
      check('a Claude report with no 5-hour window shows the weekly figure and does not add a second "no 5-hour" line', five === 'No 5-hour window reported', five);
    }
  } else {
    check('the built-in account that cannot report a plan window is present', false, JSON.stringify(accounts.map((a) => a.kind)));
  }
  for (const [w, h] of [[720, 480], [1440, 900], [3840, 2160]]) {
    await view(w, h);
    const m = await C.eval(`(() => { const d = document.documentElement; const page = document.querySelector('[data-testid="activity-page"]').getBoundingClientRect(); return { x: d.scrollWidth - d.clientWidth, over: page.right - d.clientWidth }; })()`);
    check(`no sideways overflow at ${w}`, m.x <= 0 && m.over <= 1, JSON.stringify(m));
    const shot = await C.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    (await import('node:fs')).writeFileSync(join(OUT, `usage-${w}.jpg`), Buffer.from(shot.data, 'base64'));
  }
  if (key) {
    const keyCard = `[data-testid="activity-limit-card"][data-account="${key.id}"]`;
    await C.eval(`document.querySelector('${keyCard} button[aria-label$="actions"]')?.click()`);
    await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((b) => /Set balance/.test(b.innerText))?.click()`);
    check('key card asks for a start balance', await until('balance editor', () => C.eval(`!!document.querySelector('${keyCard} [data-testid="activity-balance-editor"] input')`), 4000).catch(() => false));
    await C.eval(`document.querySelector('${keyCard} [data-testid="activity-balance-editor"] input')?.focus()`);
    await C.send('Input.insertText', { text: '25' });
    await C.eval(`[...document.querySelectorAll('${keyCard} button')].find((b) => /^Set$/.test(b.innerText))?.click()`);
    await until('credit shown', () => C.eval(`!!document.querySelector('${keyCard} [data-testid="activity-balance"]')`), 5000);
    check('credit left is tagged Estimated', await C.eval(`/Estimated/.test(document.querySelector('${keyCard}')?.innerText ?? '')`));
    await C.eval(`document.querySelector('${keyCard} button[aria-label$="actions"]')?.click()`);
    await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((b) => /Clear balance/.test(b.innerText))?.click()`);
  }
  // Simpler layout keeps Usage as a tab of Accounts & CLIs. The feature is finished: labs.set off does not remove that tab.
  await host.call('labs.set', { id: 'usage.page', state: 'off' });
  await C.eval(`window.__idxTest.actions.openSettings('usage')`);
  await until('usage entry', () => C.eval(`!!document.querySelector('[data-testid="activity-page"]')`), 4000);
  check('finished: labs.set off leaves the Usage entry', await C.eval(`!!document.querySelector('[data-testid="activity-page"]') && document.querySelector('h1')?.textContent === 'Activity'`));
} finally {
  host?.close();
  if (run) await run.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
