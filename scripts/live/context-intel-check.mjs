#!/usr/bin/env node
// Ticket 757 slice 3: Details ▸ Layers. Hidden scratch app, no coding CLI, no network.
//
//   pnpm build && scripts/live/live-lock.sh context-intel pnpm live:context-intel [outDir]
//
// Two memory notes on one ticket (different claims), one pull-request url, a local git subject.
// Layers shows the newer date and one conflict. Confluence stays "Not connected".
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-context-intel-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-context-intel-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const LAB = 'chats.context-intel';
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: { ...GENV, ...env }, encoding: 'utf8' });

let run; let host;
try {
  const repo = join(DIR, 'projects', 'layers');
  mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'notes.md'), 'old\n');
  git(repo, ['add', 'notes.md']);
  const old = '2026-10-01T00:00:00Z';
  git(repo, ['commit', '-q', '-m', 'IDX-9: the work shipped'], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const project = await host.call('project.create', { path: repo, name: 'layers' });
  await expectOff(host);

  await host.call('labs.set', { id: LAB, state: 'on' });
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', deferStart: true, title: 'Layers chat' });
  await host.call('context.append', { chatId: chat.id, entry: { kind: 'link', text: 'Ticket IDX-9 stays open' } });
  await sleep(30);
  await host.call('context.append', { chatId: chat.id, entry: { kind: 'link', text: 'Pull request https://github.com/acme/app/pull/3' } });
  await sleep(30);
  const newer = await host.call('context.append', { chatId: chat.id, entry: { kind: 'link', text: 'IDX-9: keep the old wording' } });

  const layers = await host.call('context.layers', { projectId: project.id, chatId: chat.id });
  const win = layers.rows.find((r) => r.newest && r.ticket === 'IDX-9');
  const conflicts = layers.rows.filter((r) => r.conflict);
  check('newer dated claim on the ticket wins', win?.claim === 'IDX-9: keep the old wording' && win.at === newer.source.ts, win);
  check('the two different claims conflict', conflicts.length >= 2 && conflicts.some((r) => r.claim === 'Ticket IDX-9 stays open') && conflicts.some((r) => r.claim === win.claim));
  check('the pull request url is a row', layers.rows.some((r) => r.claim.includes('pull/3')));
  check('Confluence is not connected', layers.confluence === 'not-connected');
  check('no ticket status was fetched', layers.jira.includes('not read'));

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('app', () => M.eval(`!!window.__idxTest`), 30000);
  await sleep(800);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await openProject(M, project.id);
  await M.eval(`(() => { const s = window.__idxTest; return s.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(chat.id)}); })()`);
  await sleep(400);
  await M.eval(`window.__idxTest.actions.openPanel('details')`);
  await until('layers toggle', () => M.eval(`!!document.querySelector('[data-testid=context-layers-toggle]')`), 15000);
  await M.eval(`document.querySelector('[data-testid=context-layers-toggle]').click()`);
  await until('layers list', () => M.eval(`!!document.querySelector('[data-testid=context-layers] [data-newest]')`), 15000);
  const ui = await M.eval(`(() => { const n = document.querySelector('[data-newest]'); const c = document.querySelector('[data-testid=context-layers-confluence]'); return { claim: n?.innerText ?? '', confluence: c?.innerText ?? '' }; })()`);
  const day = new Date(newer.source.ts).toISOString().slice(0, 10);
  check('the list shows the newer date and a conflict', ui.claim.includes(day) && ui.claim.includes('Conflicts') && ui.claim.includes('IDX-9: keep the old wording'), ui);
  check('the list says Confluence is not connected', ui.confluence.includes('Not connected'), ui);
} finally {
  host?.close();
  await run?.close();
}
const passed = list.filter((r) => r.ok).length;
console.log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

async function expectOff(host) {
  await host.call('labs.set', { id: 'chats.context-intel', state: 'off' });
  const refused = await host.call('context.layers', { projectId: '11111111-1111-4111-8111-111111111111' }).then(() => false, (e) => String(e?.message ?? e).includes('Context layers is off'));
  check('Off: the call is refused', refused);
}
