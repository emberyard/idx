#!/usr/bin/env node
// IDX-1838: the engine and its chats keep running while the app relaunches.
//
//   pnpm build && scripts/live/live-lock.sh enginestays pnpm live:enginestays
//
// Hidden scratch IDX Dev (scratch data dir and HOME, mock Keychain), REAL Claude driver on scripts/live/fake-claude-sendnow.mjs.
//   A  switch Off: a confirmed quit stops the engine, as before.
//   B  switch On: with a chat mid-turn, "Quit, Keep Chats Working" ends the app only; the engine and the agent stay.
//   C  the reopened app uses the SAME engine (same pid); the same turn finishes once: one agent start, one prompt, one message and one reply stored,
//      nothing marked interrupted, and a next message reaches the same agent process.
//   D  a real quit with nothing running leaves no engine and no agent.
//   E  left running with no app, the engine ends by itself after the last work is done.
// An unpackaged run has no app bundle to replace, so the copy of the app and the swap are not covered here (docs/design/engine-stays.md says how they were proven).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-enginestays-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const TURN_MS = 45_000;
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, FAKE_TOOL_MS: String(TURN_MS), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const events = (sid) => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.sessionId === sid); } catch { return []; } };
const lock = () => JSON.parse(readFileSync(join(DIR, 'data/host.json'), 'utf8'));
/** Engines started from this checkout that use this run's data folder (the folder is in the environment, not on the command line). */
const engines = () => execFileSync('ps', ['-axwwE', '-o', 'command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes('@idx/host/dist/main.js') && l.includes(`IDX_DATA_DIR=${join(DIR, 'data')}`));

let run; let host; let page;
const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  page = await rendererFor(PORTS, first.id);
};
/** Quits as the person does, answering the native question with button `response` (0 quit, 1 cancel, 2 keep). Resolves with the question's buttons, or null when it was not asked. */
const quit = async (response) => {
  await run.main.eval(`(() => { const { dialog } = process.mainModule.require('electron'); dialog.showMessageBox = async (o) => { process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(join(DIR, 'asked.json'))}, JSON.stringify(o.buttons)); return { response: ${response}, checkboxChecked: false }; }; return true; })()`);
  writeFileSync(join(DIR, 'asked.json'), 'null');
  host.close();
  await Promise.race([run.main.eval('__idxWindows.quit()').catch(() => null), sleep(1500)]);
  run.dropAfterCrash(); // closes the debugger connection: a process with one attached does not exit
  await until('the app exited', () => run.app.exitCode !== null || run.app.signalCode !== null, 30_000);
  return JSON.parse(readFileSync(join(DIR, 'asked.json'), 'utf8'));
};
const startTurn = async (projectId) => {
  const s = await host.call('session.create', { projectId, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: s.id, input: { text: '!long keep going' } });
  const cli = await until('the agent is mid-turn', async () => {
    const row = (await host.call('session.list', {})).find((x) => x.id === s.id);
    return row?.providerSessionId && events(row.providerSessionId).some((e) => e.event === 'turn') ? row.providerSessionId : null;
  }, 40_000);
  return { id: s.id, cli };
};
const rows = async (id) => { const m = await host.call('session.messages', { id, limit: 50 }); return Array.isArray(m) ? m : m.messages; };

try {
  await boot();
  const folder = join(DIR, 'projects/p');
  mkdirSync(folder, { recursive: true });
  const project = await host.call('project.create', { path: folder });
  await openProject(page, project.id);

  // A
  await host.call('labs.set', { id: 'engine.stays', state: 'off' });
  let enginePid = lock().pid;
  const off = await startTurn(project.id);
  let asked = await quit(0);
  await until('engine gone', () => !alive(enginePid), 10_000).catch(() => null);
  check('A: Off: the question has its two buttons and the quit stops the engine and the agent', asked?.length === 2 && !alive(enginePid) && !alive(events(off.cli)[0].pid), { asked, engine: alive(enginePid) });

  // The switch takes effect at the next start.
  await boot();
  await host.call('session.interrupt', { id: off.id }).catch(() => null);
  await until('the cut chat is quiet', async () => (await host.call('session.list', {})).every((x) => x.status !== 'working'), 30_000);
  await host.call('labs.set', { id: 'engine.stays', state: 'on' });
  await quit(0);
  await boot();
  enginePid = lock().pid;
  check('the engine says it may stay', lock().stays === true && lock().entry?.endsWith('@idx/host/dist/main.js'), lock().entry);

  // B
  const chat = await startTurn(project.id);
  const agent = events(chat.cli)[0].pid;
  asked = await quit(2);
  check('B: the quit offers to keep the chats working', asked?.length === 3, asked);
  check('B: the app is gone, the engine and the agent still run, mid-turn', alive(enginePid) && alive(agent) && !events(chat.cli).some((e) => e.event === 'end'), { engine: alive(enginePid), agent: alive(agent) });

  // C
  await boot();
  check('C: the reopened app uses the same engine, and there is one', lock().pid === enginePid && engines().length === 1, { before: enginePid, now: lock().pid, engines: engines().length });
  check('C: the turn was still running when the app came back', !events(chat.cli).some((e) => e.event === 'end'));
  await until('the same turn finished', async () => events(chat.cli).some((e) => e.event === 'end') && (await host.call('session.list', {})).find((x) => x.id === chat.id)?.status !== 'working', TURN_MS + 20_000);
  let ev = events(chat.cli);
  const count = (name) => ev.filter((e) => e.event === name).length;
  const stored = await rows(chat.id);
  const typed = stored.filter((m) => m.role === 'user' && JSON.stringify(m.parts).includes('!long keep going')).length;
  const tools = stored.filter((m) => m.parts.some((p) => p.type === 'tool_result')).length;
  check('C: one agent start, one prompt, one end, not cut', count('start') === 1 && count('turn') === 1 && count('end') === 1 && ev.find((e) => e.event === 'end').how !== 'interrupted' && count('sigterm') === 0, { start: count('start'), turn: count('turn'), end: count('end') });
  check('C: the message and the tool result are stored once', typed === 1 && tools === 1, { typed, tools });
  const row = (await host.call('session.list', {})).find((x) => x.id === chat.id);
  check('C: the chat is not marked interrupted', !row.interrupted && !JSON.stringify(stored).includes('Interrupted by restart'), row.interrupted ?? null);
  await host.call('session.send', { id: chat.id, input: { text: 'and one more' } });
  ev = await until('the next message was answered', () => { const e = events(chat.cli); return e.filter((x) => x.event === 'end').length === 2 ? e : null; }, 30_000);
  check('C: the next message reached the same agent process', ev.filter((e) => e.event === 'start').length === 1 && ev.filter((e) => e.event === 'turn').at(-1).pid === agent);

  // D
  await until('the chat is quiet', async () => (await host.call('session.list', {})).every((x) => x.status !== 'working'), 20_000);
  asked = await quit(1);
  await until('engine gone', () => !alive(enginePid), 10_000).catch(() => null);
  check('D: a quit with nothing running asks nothing and leaves no engine and no agent', asked === null && !alive(enginePid) && !alive(agent), { asked, engine: alive(enginePid), agent: alive(agent) });

  // E
  await boot();
  enginePid = lock().pid;
  const last = await startTurn(project.id);
  await quit(2);
  await until('the turn finished with no app', () => events(last.cli).some((e) => e.event === 'end' && e.how !== 'interrupted'), TURN_MS + 20_000);
  const t0 = Date.now();
  check('E: the engine stays a while after the last work, then ends by itself', alive(enginePid) && (await until('engine ended', () => !alive(enginePid), 130_000).catch(() => false)), `${Math.round((Date.now() - t0) / 1000)} s after the last work`);
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 900));
} finally {
  host?.close();
  if (run && run.app.exitCode === null && run.app.signalCode === null) await run.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 140)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED (scratch: ${DIR})`);
  process.exit(failed.length === 0 ? 0 : 1);
}
