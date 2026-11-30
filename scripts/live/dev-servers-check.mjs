#!/usr/bin/env node
// IDX-735: dev servers a chat started: which chat, "Left running" after the chat ends, and Stop (asked first, that exact process
// tree by pid). Run before a release that touches the Browser start page or the dev-server scanner.
//
//   pnpm build && scripts/live/live-lock.sh devservers pnpm live:devservers [outDir]
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP only; no real CLI, no sign-in, no spend). The REAL Claude driver runs on
// scripts/live/fake-claude-bgjobs.mjs; its `!devserver` makes a REAL node http server in the project folder, a child of the chat.
// Checks (the scanner reads the real `lsof` / `ps` of this Mac):
//   1 the server is listed for the project, HTTP-verified, and names the chat that started it (no "Left running" yet)
//   2 the Browser start page row says "Started by chat ..." and has a Stop button
//   3 Stop asks first: Cancel keeps the server answering HTTP
//   4 the chat ends (host Stop): the server keeps running and its row says "Left running"
//   5 a decoy process in the same folder that is not listed is never touched by Stop; Stop (confirmed) on the leaked server
//     ends exactly that pid: the port stops answering, the row goes away, the decoy and the app are still alive
// Pictures go to outDir. Every wait is bounded; the run is capped by the stall watch. Exit 0 only when all pass.
import { spawnKeepAlive } from './fake-lifeline.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-devservers-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-devservers-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 20000;
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-bgjobs.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const answers = async (port) => { try { return (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };

let run;
let host;
let decoy;
const stop = stallWatch(120000, async () => { if (run) await run.close(); });
try {
  step('launch');
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), WAIT);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), WAIT);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);

  step('chat starts a server');
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: chat.id, input: { text: '!devserver' } });
  const portFile = join(path, 'devserver.port');
  const port = Number(await until('server port file', () => (existsSync(portFile) ? readFileSync(portFile, 'utf8') : false), WAIT));
  // A second process in the same folder that listens on nothing: Stop on the server must never touch it.
  decoy = spawnKeepAlive('', { cwd: path, stdio: 'ignore' }); // ticket 1377: ends with this check even if it is killed
  const servers = () => run.main.eval(`__idxWindows.devServers(${JSON.stringify(project.id)})`);
  const mine = async () => (await servers()).find((s) => s.port === port) ?? null;
  const s1 = await until('server listed with its chat', async () => { const s = await mine(); return s?.chatId ? s : false; }, WAIT);
  check('1 listed, verified, and names the chat that started it', s1.chatId === chat.id && !s1.leaked && s1.url === `http://localhost:${port}`, s1);

  step('start page');
  // The Browser start page: a new tab with no address.
  await run.main.eval(`__idxWindows.browserState(${JSON.stringify(project.id)})`);
  await M.eval(`(() => { const s = window.__idxTest; s.setState({ view: 'chat', activeProjectId: ${JSON.stringify(project.id)}, activeSessionByProject: { ${JSON.stringify(project.id)}: ${JSON.stringify(chat.id)} }, rightPanel: { open: true, tab: 'browser' } }); })()`);
  await until('browser panel', () => M.eval(`!!document.querySelector('[data-testid=browser-view]')`), WAIT);
  if (!(await M.eval(`!!document.querySelector('[data-testid=browser-start]')`))) await M.eval(`window.idx.browser.open(${JSON.stringify(project.id)})`);
  await until('start page', () => M.eval(`!!document.querySelector('[data-testid=browser-start]')`), WAIT).catch(async () => {
    log('no start page yet; panel text:', await M.eval(`document.body.innerText.slice(0, 400)`));
    throw new Error('start page did not show');
  });
  const rowOf = () => M.eval(`(() => { const r = document.querySelector('[data-dev-server="${port}"]'); return r ? { text: r.innerText.replace(/\\s+/g, ' '), stop: !!r.querySelector('[data-action=stop-dev-server]'), leaked: !!r.querySelector('[data-dev-server-leaked]'), asking: !!r.querySelector('[data-stop-confirm]') } : null; })()`);
  const row1 = await until('row', async () => { const r = await rowOf(); return r?.stop ? r : false; }, WAIT);
  check('2 the start page row says which chat started it and has Stop', /Started by chat/.test(row1.text) && !row1.leaked, row1);
  await M.shot(join(OUT, 'dev-server-row.png'));

  step('stop asks first');
  const click = (sel) => M.eval(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (b) b.click(); return !!b; })()`);
  await click(`[data-dev-server="${port}"] [data-action=stop-dev-server]`);
  await until('question', async () => (await rowOf())?.asking, WAIT);
  await M.shot(join(OUT, 'dev-server-stop-asks.png'));
  await M.eval(`[...document.querySelectorAll('[data-dev-server="${port}"] [data-stop-confirm] button')].find((b) => b.innerText.trim() === 'Cancel').click()`);
  check('3 Cancel keeps the server answering', await hold('server stays up', async () => (await answers(port)) && (await mine()) !== null && !(await rowOf()).asking, 1500));

  step('chat ends');
  await host.call('processes.stop', { sessionId: chat.id });
  const leaked = await until('left running', async () => { const s = await mine(); return s?.leaked ? s : false; }, WAIT);
  const row2 = await until('row flagged', async () => { const r = await rowOf(); return r?.leaked ? r : false; }, WAIT);
  check('4 the chat ended, the server still answers and is flagged Left running', leaked.chatId === chat.id && (await answers(port)) && /Left running/.test(row2.text), { leaked, row2 });
  await M.shot(join(OUT, 'dev-server-left-running.png'));

  step('stop');
  await click(`[data-dev-server="${port}"] [data-action=stop-dev-server]`);
  await until('question 2', async () => (await rowOf())?.asking, WAIT);
  await M.eval(`[...document.querySelectorAll('[data-dev-server="${port}"] [data-stop-confirm] button')].find((b) => b.innerText.trim() === 'Stop').click()`);
  await until('port closed', async () => !(await answers(port)), WAIT);
  await until('row gone', async () => (await rowOf()) === null, WAIT);
  check('5 Stop ended exactly that server: port closed, row gone, the decoy beside it and the app still alive',
    !alive(leaked.pid) && alive(decoy.pid) && (await run.main.eval('1+1')) === 2, { serverAlive: alive(leaked.pid), decoyAlive: alive(decoy.pid) });
  check('5 the scanner no longer lists it', (await mine()) === null);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  try { decoy?.kill('SIGKILL'); } catch { /* gone */ }
  try { host?.close(); } catch { /* gone */ }
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
