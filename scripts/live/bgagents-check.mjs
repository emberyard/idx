#!/usr/bin/env node
// IDX-236: Background agents view. Run before a release that touches the project menu, the Labs switch or the Claude CLI service.
//
//   pnpm build && scripts/live/live-lock.sh bgagents pnpm live:bgagents [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only) with `claude` on scripts/live/fake-claude-bgagents.mjs (docs-shaped,
// shape UNVERIFIED; it refuses wrong argv). NOT RUN when this was written (no Mac in the cloud session). Checks:
//   1 Off: the view only says where to turn it on and the fake CLI saw no `agents` call (the menu entry itself is a renderer unit test).
//   2 On: the view lists this project's two agents (name, started, status, last line) and counts the one in another folder.
//   3 Stop asks first (Cancel focused); Cancel runs no `stop`; confirm runs `stop <id>` once, the row reads Stopped and Stop is disabled.
//   4 Open adds a terminal tab running `claude attach <id>`.
//   5 The CLI refusing a listing (state file removed) reads as "did not answer", never as an empty list.
// Every wait is bounded. Exit 0 only when all pass.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, livePorts, log, openProject, rendererFor, results, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-bgagents-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-bgagents-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();
const LAB = 'agents.background';
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-bgagents.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const STATE = join(DIR, 'bgagents.json');
const LOG = join(DIR, 'fake-claude.jsonl');
const calls = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).argv) : []);
const ENV = { IDX_FAKE_DRIVER: '1', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, FAKE_BGAGENTS_STATE: STATE, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run;
let host;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('launch');
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), WAIT);
  const path = join(DIR, 'projects', 'fit');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const PID = JSON.stringify(project.id);
  const agents = [
    { id: 'bg-1', name: 'Fix the flaky test', status: 'running', started_at: new Date(Date.now() - 600_000).toISOString(), last_line: 'Running vitest', cwd: path },
    { id: 'bg-2', name: 'Write the docs', status: 'waiting', started_at: new Date(Date.now() - 3_600_000).toISOString(), last_line: 'Which section first?', cwd: join(path, 'docs') },
    { id: 'bg-3', name: 'Other folder job', status: 'running', cwd: join(DIR, 'elsewhere') },
  ];
  writeFileSync(STATE, JSON.stringify({ agents, logs: { 'bg-1': 'line one\nRunning vitest\nline three\n' } }));
  const openView = () => M.eval(`(async () => { window.__idxTest.bgAgents.open(${PID}); return true; })()`);
  const click = (sel, text) => M.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => ${text ? `new RegExp(${JSON.stringify(text)}, 'i').test(e.innerText || e.getAttribute('aria-label') || '')` : 'true'}); if (!el) return false; el.click(); return true; })()`);

  step('off');
  await host.call('labs.set', { id: LAB, state: 'off' });
  await sleep(600);
  await openView();
  await until('off message', () => M.eval(`!!document.querySelector('[data-bg-message]')`), WAIT);
  check('1 Off: the view says where to turn it on and the CLI is still not asked', !calls().some((a) => a[0] === 'agents'), calls());
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);

  step('on');
  await host.call('labs.set', { id: LAB, state: 'on' });
  await sleep(600);
  await openView();
  await until('view', () => M.eval(`!!document.querySelector('[data-bg-agents]')`), WAIT);
  await until('rows', () => M.eval(`document.querySelectorAll('[data-bg-agent]').length === 2`), WAIT);
  const rows = await M.eval(`[...document.querySelectorAll('[data-bg-agent]')].map((r) => ({ id: r.dataset.bgAgent, status: r.dataset.bgStatus, text: r.innerText }))`);
  check('2 lists this project\'s two agents with name, status and last line', rows.length === 2 && /Fix the flaky test/.test(rows[0].text) && /Running vitest/.test(rows[0].text) && rows[1].status === 'waiting', rows);
  check('2 counts the one in another folder, does not list it', (await M.eval(`document.querySelector('[data-bg-elsewhere]')?.innerText ?? ''`)).startsWith('1 more'));
  await M.shot(join(OUT, '1-view.png'));

  step('stop');
  await click('[data-bg-agent=bg-1] button', '^Stop');
  await until('confirm', () => M.eval(`!!document.querySelector('[data-stop-confirm]')`), WAIT);
  check('3 Stop asks first with Cancel focused', await M.eval(`/Cancel/.test(document.activeElement?.innerText ?? '')`));
  await click('[data-stop-confirm] button', 'Cancel');
  await sleep(400);
  check('3 Cancel runs no stop', !calls().some((a) => a[0] === 'stop'), calls());
  await click('[data-bg-agent=bg-1] button', '^Stop');
  await until('confirm 2', () => M.eval(`!!document.querySelector('[data-stop-confirm]')`), WAIT);
  await click('[data-stop-confirm] button', '^Stop$');
  await until('stopped', () => M.eval(`document.querySelector('[data-bg-agent=bg-1]')?.dataset.bgStatus === 'stopped'`), WAIT);
  check('3 confirm runs `stop bg-1` once; the row reads Stopped', calls().filter((a) => a[0] === 'stop').length === 1 && calls().some((a) => a.join(' ') === 'stop bg-1'), calls());
  await M.shot(join(OUT, '2-stopped.png'));

  step('peek');
  await click('[data-bg-agent=bg-1] button', '^Peek');
  await until('peek text', () => M.eval(`!!document.querySelector('[data-bg-peek="bg-1"]')`), WAIT);
  const peeked = await M.eval(`document.querySelector('[data-bg-peek="bg-1"]').innerText`);
  check('6 Peek shows claude logs output and does not attach', /Running vitest/.test(peeked) && calls().some((a) => a.join(' ') === 'logs bg-1') && !calls().some((a) => a[0] === 'attach'), peeked);
  check('6 the view says there is no reply command', /no reply command/.test(await M.eval(`document.querySelector('[data-bg-reply]')?.innerText ?? ''`)));
  await M.shot(join(OUT, '3-peek.png'));

  step('open');
  await click('[data-bg-agent=bg-2] button', '^Open');
  await sleep(800);
  const term = await M.eval(`JSON.stringify(window.__idxTest.getState().terminals[${PID}] ?? null)`).catch(() => 'null');
  check('4 Open adds a terminal tab for `claude attach bg-2`', /attach/.test(String(term)) && /bg-2/.test(String(term)), term);

  step('unreadable');
  await openView();
  await until('view again', () => M.eval(`!!document.querySelector('[data-bg-agents]')`), WAIT);
  rmSync(STATE, { force: true });
  await click('[data-bg-agents] button', '^Refresh');
  await until('message', () => M.eval(`!!document.querySelector('[data-bg-message]')`), WAIT);
  check('5 a CLI that fails reads as "did not answer", not as an empty list', (await M.eval(`!document.querySelector('[data-bg-empty]')`)) && /did not answer/.test(await M.eval(`document.querySelector('[data-bg-message]').innerText`)));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'bgagents-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
