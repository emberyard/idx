#!/usr/bin/env node
// IDX-566: background work that does not die with the chat or the app. NOT RUN when this was written (no Mac in the cloud session).
//
//   pnpm build && scripts/live/live-lock.sh bgsurvive pnpm live:bgsurvive
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP only), REAL Claude driver on scripts/live/fake-claude-bgjobs.mjs (`!detach <n>` really
// spawns a detached node job that leads its own process group). The app and host are SIGKILLed (a crash), the job keeps running.
//   A  the job is recorded: pid, pgid (= pid, it leads its group), process start time, command, folder, owning chat, status running.
//   B  after SIGKILL of app + host and a relaunch the same job is watched again (Background work row, record still running); the job was
//      not signalled (its pid is alive) and the app's relaunch did not end it.
//   C  Stop on that job (RPC session.stopTask, after the confirm the window shows) ends the job's process group: the pid is gone, the record
//      reads stopped, and the app's own process group is untouched (the host still answers).
//   D  a second job killed from outside while the app is down: after the relaunch its record is ended ("It ended while IDX was closed") with
//      the last log lines, and nothing else was killed.
//   E  a third job whose record is edited to a different start time (what a reused pid looks like): after the relaunch it is finished and its
//      real process is NOT signalled (still alive).
// Every wait is bounded. Exit 0 only when all pass. Leaves no process behind (killLeftovers on the scratch folder, then a check).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-bgsurvive-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-bgjobs.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const detachPids = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'detach').map((e) => e.childPid); } catch { return []; } };
const ledger = () => { const db = new DatabaseSync(join(DIR, 'data', 'idx.db'), { readOnly: true }); try { return db.prepare('SELECT * FROM background_jobs ORDER BY started_at').all(); } finally { db.close(); } };

let run; let host; let M; let project; let path;
const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
};
/** The app dies without cleanup (host first, so it never sees its CLIs die). The detached jobs are not its children. */
const crash = async () => {
  const pids = detachPids();
  await hold('detached jobs alive up to the kill', () => pids.length > 0 && pids.every(alive), 1200);
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  host.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await until('killed app exited', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000).catch(() => null);
  run.dropAfterCrash();
  run = null;
};
const startJob = async (steps) => {
  // detachPids() already holds earlier jobs. until() returns the first truthy value, so "the last pid" would hand this
  // chat the previous job's pid. Stop would then look like it killed a sibling. Wait for a pid this call has not seen.
  const seen = new Set(detachPids());
  const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: s.id, input: { text: `!detach ${steps}` } });
  const pid = await until('job started', () => detachPids().find((p) => !seen.has(p)) ?? null, 30000);
  await until('record written', () => ledger().find((r) => r.pid === pid) ?? null, 15000);
  return { chat: s, pid };
};
const section = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}: section ran to the end`, false, String(e.stack ?? e).slice(0, 500)); } };

try {
  await boot();
  path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  project = await host.call('project.create', { path });
  await openProject(M, project.id);

  let a; let b; let c;
  await section('A', async () => {
    a = await startJob(600);
    const rec = ledger().find((r) => r.pid === a.pid);
    check('A: record has pid, pgid = pid, process start time, command, folder, owning chat, running', rec && rec.pgid === a.pid && rec.proc_started_at > 0 && /upload\.mjs/.test(rec.command) && rec.cwd === path && rec.session_id === a.chat.id && rec.status === 'running', rec);
    b = await startJob(600);
    c = await startJob(600);
  });

  await crash();
  await boot();
  await openProject(M, project.id);

  await section('B', async () => {
    const stayed = await hold('job stays after the kill', () => alive(a.pid) && ledger().find((r) => r.pid === a.pid)?.status === 'running', 3000);
    const rec = ledger().find((r) => r.pid === a.pid);
    check('B: after a SIGKILL of app + host the job is still alive and still recorded running (not signalled, not ended)', stayed && alive(a.pid) && rec?.status === 'running', { alive: alive(a.pid), rec });
  });

  await section('C', async () => {
    const before = await host.call('host.ping', {}).then(() => true).catch(() => false);
    await host.call('session.stopTask', { id: a.chat.id, taskId: ledger().find((r) => r.pid === a.pid).id });
    const gone = await until('job gone', () => !alive(a.pid), 8000).catch(() => false);
    check('C: Stop ends that job (its group), the record reads stopped, the host is untouched', gone && ledger().find((r) => r.pid === a.pid)?.status === 'stopped' && before && (await host.call('host.ping', {}).then(() => true).catch(() => false)), ledger().find((r) => r.pid === a.pid));
    check('C: the other jobs were not touched', alive(b.pid) && alive(c.pid), { b: alive(b.pid), c: alive(c.pid) });
  });

  // E first (needs the record edited while the host is down), D by killing b from outside.
  await crash();
  process.kill(b.pid, 'SIGKILL');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.prepare('UPDATE background_jobs SET proc_started_at = proc_started_at - 7200000 WHERE pid = ?').run(c.pid);
  db.close();
  await boot();
  await openProject(M, project.id);

  await section('D', async () => {
    const rec = await until('b ended', () => { const r = ledger().find((x) => x.pid === b.pid); return r && r.status !== 'running' ? r : null; }, 15000);
    check('D: a job that died while IDX was closed is ended with the reason and its last log lines', rec.status === 'ended' && /ended while IDX was closed/.test(rec.end_reason ?? '') && /step \d+\/600/.test(rec.last_output ?? ''), rec);
  });
  await section('E', async () => {
    const rec = await until('c finished', () => { const r = ledger().find((x) => x.pid === c.pid); return r && r.status !== 'running' ? r : null; }, 15000);
    check('E: a pid whose start time differs is not adopted, and its process is not signalled', rec.status === 'ended' && alive(c.pid), { rec, alive: alive(c.pid) });
  });
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 700));
} finally {
  host?.close();
  for (const pid of detachPids()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
