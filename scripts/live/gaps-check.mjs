#!/usr/bin/env node
// Claude-support-gaps live check (tickets 198, 234, 201, 202, 200, 243): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/gaps-check.mjs      (pnpm live:gaps)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP only) with the REAL Claude driver on scripts/live/fake-claude-gaps.mjs, a
// fake `claude` that speaks the SDK's stream-json protocol and scripts the feature from the prompt. No sign-in, no model, no Keychain.
//   198: `!usage` makes the CLI report plan usage (rate_limit_event); the composer shows the chip with the fullest window, its panel
//        lists both windows and "As last reported at <time>"; a reached limit turns it red; Settings ▸ Accounts shows the same
//        with the time. An API-key account shows no chip.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-gaps-scratch-')));
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9541 + PORT_OFFSET, inspector: 9542 + PORT_OFFSET };
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-gaps.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const chat = (profileId = 'personal') => host.call('session.create', { projectId: project.id, kind: 'claude', profileId, permissionMode: 'ask' });
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const status = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const calm = (s) => until('chat calm', async () => ['idle', 'done'].includes(await status(s)), 30000);
  const openChat = async (id) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000);
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
    await sleep(900);
  };
  const pressKey = (key, code, vk) => M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk }).then(() => M.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }));
  const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);

  // ---------- 198. Plan usage chip ----------
  const a = await chat();
  await openChat(a.id);
  check('198: no chip before the CLI has reported any usage', (await q('[data-testid=plan-usage]')) === null);
  await send(a, '!usage warn');
  await calm(a);
  const chipText = await until('chip', () => q('[data-testid=plan-usage]'), 8000).catch(() => null);
  check('198: the composer shows the fullest window ("5-hour 86%") once the CLI reported', chipText === '5-hour 86%', chipText);
  check('198: approaching is amber (data-tone)', (await M.eval(`document.querySelector('[data-testid=plan-usage]')?.dataset.tone`)) === 'approaching');
  check('198: the chip sits inside the composer, not the page header', await M.eval(`!!document.querySelector('form[aria-label=Composer] [data-testid=plan-usage]')`));
  await M.eval(`document.querySelector('[data-testid=plan-usage]').click()`);
  const panel = await until('panel', () => q('[data-testid=plan-usage-panel]'), 4000).catch(() => null);
  check('198: the panel lists both windows, their reset times and "As last reported at <time>"', !!panel && /Current session/.test(panel) && /This week/.test(panel) && (panel.match(/Resets/g) ?? []).length === 2 && /As last reported at \d/.test(panel), panel);
  await pressKey('Escape', 'Escape', 27);
  check('198: Escape closes the panel and focus returns to the chip', await until('closed', async () => (await q('[data-testid=plan-usage-panel]')) === null, 3000).catch(() => false) && (await M.eval(`document.activeElement?.dataset?.testid`)) === 'plan-usage');
  await send(a, '!usage:reached');
  await calm(a);
  const reached = await until('reached chip', async () => (await q('[data-testid=plan-usage]')) === '5-hour limit reached', 8000).catch(() => false);
  check('198: a reached limit says so, in red', !!reached && (await M.eval(`document.querySelector('[data-testid=plan-usage]').dataset.tone`)) === 'reached' && (await M.eval(`getComputedStyle(document.querySelector('[data-testid=plan-usage]')).color`)) !== (await M.eval(`getComputedStyle(document.body).color`)));
  const usage = await host.call('account.usage', {});
  check('198: the host persisted it per account with a time', usage.length === 1 && usage[0].accountId === 'personal' && usage[0].updatedAt > 0 && usage[0].windows.some((w) => w.id === 'seven_day' && w.percent === 40), usage);
  // Settings ▸ Accounts
  await host.call('account.create', { kind: 'claude-api-key', label: 'Work key', config: { apiKey: 'sk-fake-never-used' } });
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(500);
  await until('Accounts page', async () => { await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Accounts/.test((b.getAttribute('aria-label') || b.innerText || '').trim()))?.click()`); return M.eval(`!!document.querySelector('[data-account]')`); }, 10000);
  const row = await until('usage in the row', () => M.eval(`document.querySelector('[data-account] [data-testid=usage-asof]')?.innerText ?? null`), 8000).catch(() => null);
  check('198: Settings ▸ Accounts shows "As last reported at <time>" under the bars', !!row && /^As last reported at \d/.test(row), row);
  await until('key row', () => M.eval(`!![...document.querySelectorAll('[data-account]')].find((r) => r.innerText.includes('Work key'))`), 8000);
  check('198: an API-key account shows the one-line reason, not bars', await M.eval(`/billed per token/.test([...document.querySelectorAll('[data-account]')].find((r) => r.innerText.includes('Work key'))?.querySelector('[data-testid=account-no-plan-usage]')?.innerText ?? '')`));
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
