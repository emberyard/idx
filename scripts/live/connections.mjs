#!/usr/bin/env node
// Ticket 203: Settings > Connections overview. Hidden window, fake CLIs only, no sign-in.
//
//   pnpm build && pnpm live:connections
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-connections-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-connections-scratch-')));
const bin = join(DIR, 'bin');
mkdirSync(bin, { recursive: true });
const fake = (name, text) => {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${text}'\n`);
  chmodSync(path, 0o755);
  return path;
};
const claude = fake('claude', '0.9.0');
const gemini = fake('gemini', '9.9.9');
const grok = fake('grok', '9.9.9');
const agy = fake('agy', '9.9.9');
const cursor = fake('cursor-agent', '2026.10.22-abc');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
let host;
try {
  run = await launch(DIR, PORTS, {
    IDX_CLAUDE_PATH: claude, IDX_GEMINI_PATH: gemini, IDX_GROK_PATH: grok, IDX_AGY_PATH: agy, IDX_CURSOR_PATH: cursor,
  });
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const projectDir = join(DIR, 'proj');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, '.mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'not-run', env: { TOKEN: 'nope' } } } }));
  const project = await host.call('project.create', { path: projectDir, name: 'Demo' });
  await host.call('account.create', { kind: 'claude-subscription', label: 'Work' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('window ready', () => C.eval(`!!window.__idxTest`), 30000);
  const raw = await host.call('connections.overview', {}).catch((e) => ({ error: String(e?.message ?? e) }));
  writeFileSync(join(OUT, 'overview.json'), JSON.stringify(raw, null, 2));
  check('host overview read', !raw.error, raw.error ?? raw.next);
  await C.eval(`window.__idxTest.actions.openSettings('connections')`);
  await until('overview', () => C.eval(`!!document.querySelector('[data-connections-overview]')`), 60000);
  const text = await C.eval(`document.querySelector('[data-connections-overview]').innerText`);
  // IDX-790: the account, CLI and next-step dump left this page. Tool servers stay; Accounts and Phone are links.
  check('account and CLI dump is gone', !/Work/.test(text) && !/Not checked yet/.test(text) && !/Update Claude/.test(text) && !/Gemini · 9\.9\.9/.test(text), text.slice(0, 400));
  check('project server is saved, not started', text.includes('Demo') && text.includes('github') && text.includes('Saved in the project'));
  check('phone line is present', await C.eval(`!!document.querySelector('[data-testid="settings-nav-phone"]') && !!document.querySelector('[data-testid="settings-nav-agents"]')`));
  const next = await C.eval(`document.querySelector('[data-testid=connections-next]')`);
  check('the next-step line is gone from this page', next === null, next);
  check('Agents and accounts and Phone are the way out (the nav row is `agents` since the settings look list)', await C.eval(`(() => { const nav = document.querySelector('[data-testid="settings-nav"]'); const phone = document.querySelector('[data-testid="settings-nav-phone"]'); const accounts = document.querySelector('[data-testid="settings-nav-agents"]'); return !!nav && !!phone && !!accounts && /Phone/.test(phone.innerText) && /Agents and accounts/.test(accounts.innerText); })()`));
  const methods = await host.call('host.ping', {}).then(() => true);
  check('host still answers', methods === true);
  check('project id came back', typeof project.id === 'string');
  const calls = await C.eval(`(window.__idxTest.calls || []).map((c) => c.method)`).catch(() => []);
  check('the page did not ask to sign in', !JSON.stringify(calls).match(/account\.status|phone\.startPairing|mcp\.toggle|mcp\.reconnect/));
} finally {
  host?.close();
  if (run) await run.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
