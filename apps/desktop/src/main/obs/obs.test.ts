import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { OBSERVABILITY } from '@idx/protocol/config';
import { parseArgs } from '../ipc/schemas';
import { IPC } from '../../shared/ipc';
import { buildBundle, bundleFileName, previewOf } from './bundle';
import { MainObservability, type ObsNotice } from './main-obs';
import { readZip, writeZip } from '@idx/protocol/zip';

const HOME = '/Users/tester';
const SECRET = 'sk-ant-api03-SUPERSECRETVALUE1234567890';
const PROMPT = 'PLEASE REFACTOR MY PRIVATE PAYROLL CODE';

function setup(now = () => 1_000_000) {
  const dataDir = mkdtempSync(join(tmpdir(), 'idx-mainobs-'));
  let hostPid: number | undefined = 4242;
  const obs = new MainObservability({
    dataDir, home: HOME, version: '9.9.9', now,
    app: { name: 'IDX Dev', version: '9.9.9', flavor: 'dev', packaged: false },
    runtime: { electron: '44', chrome: '1', node: '22', v8: '1' },
    os: { platform: 'darwin', release: '25', arch: 'arm64' },
    uptimeMs: () => 731.4, rssBytes: () => 123, hostPid: () => hostPid,
  });
  return { obs, dataDir, setHostPid: (p: number | undefined) => { hostPid = p; } };
}

describe('IDX-1846: the desktop queues incident lines for the host (a code, never text)', () => {
  const lines = (dir: string): Array<{ kind: string; code: string; v: string }> => {
    try { return readFileSync(join(dir, 'incidents-pending.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
  };
  it('a host restart, a missed ping, a window error and a main fault each leave one line', () => {
    const { obs, dataDir } = setup();
    obs.hostDown('unresponsive adopted host', 1);
    obs.hostDown('exit code=1 signal=null', 2);
    obs.missedPing();
    obs.rendererError('w1', { component: 'The transcript', kind: 'boundary', message: `TypeError: cannot read ${HOME}/x ${PROMPT}` }, false);
    obs.fault('unhandledRejection', new Error(`${PROMPT} ${SECRET}`));
    const got = lines(dataDir);
    expect(got.map((l) => [l.kind, l.code])).toEqual([['host-restart', 'unresponsive'], ['host-restart', 'exit'], ['host-missed-ping', 'ping-miss'], ['renderer-error', 'boundary.TypeError'], ['host-error', 'main-unhandled-rejection']]);
    expect(got.every((l) => l.v === '9.9.9')).toBe(true);
    expect(JSON.stringify(got)).not.toMatch(/PAYROLL|sk-ant|tester/);
  });
});

describe('MainObservability capture paths', () => {
  it('records main faults, host exits and gone processes, and notices the user-visible ones', () => {
    const { obs } = setup();
    const notices: ObsNotice[] = [];
    obs.onNotice((n) => notices.push(n));
    obs.fault('unhandledRejection', new Error(`db write failed at ${HOME}/x with ${SECRET}`));
    obs.hostDown('exit code=null signal=SIGSEGV', 777);
    obs.processGone('renderer', 'crashed', 11, true);
    obs.processGone('renderer', 'clean-exit', 0, true); // not a failure
    const d = obs.diagnostics();
    expect(d.errors.map((e) => [e.component, e.kind])).toEqual([['renderer', 'gone'], ['host', 'exit'], ['main', 'unhandledRejection']]);
    expect(d.host).toMatchObject({ pid: 4242, restarts: 1, lastDown: { reason: 'exit code=null signal=SIGSEGV' } });
    expect(d.errors[1]!.context).toMatchObject({ pid: 777, restarts: 1 });
    expect(notices.map((n) => n.where)).toEqual(['the app', 'the background service', 'this window']);
    const raw = readFileSync(join(obs.errors.path), 'utf8');
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(HOME);
    expect(raw).toContain('~/x');
  });

  it('IDX-1710: a renderer that is gone leaves a line in logs/main.jsonl with its reason; a clean exit does not', () => {
    const { obs } = setup();
    obs.processGone('renderer', 'killed', 15, true);
    obs.processGone('renderer', 'clean-exit', 0, true);
    const lines = readFileSync(obs.logFile.path, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { level: string; msg: string });
    expect(lines.filter((l) => l.msg.includes('process ended'))).toEqual([expect.objectContaining({ level: 'error', msg: 'renderer process ended: killed (exit 15)' })]);
  });

  it('caps renderer reports per window per minute', () => {
    let t = 0;
    const { obs } = setup(() => t);
    let accepted = 0;
    for (let i = 0; i < 50; i++) if (obs.rendererError('w1', { component: 'The transcript', kind: 'boundary', message: `boom ${i}` }, false)) accepted++;
    expect(accepted).toBe(OBSERVABILITY.errors.rendererReportsPerMinute);
    t += 61_000;
    expect(obs.rendererError('w1', { component: 'x', kind: 'onerror', message: 'later' }, false)).toBe(true);
    expect(obs.diagnostics().errors[0]).toMatchObject({ component: 'renderer.x', context: { windowId: 'w1' } });
  });

  it('IDX-1679: a window error also leaves one line in logs/main.jsonl, once per distinct error per minute, without chat text', () => {
    let t = 0;
    const { obs, dataDir } = setup(() => t);
    const e = { component: 'The transcript', kind: 'boundary', message: `render failed at ${HOME}/x`, stack: `Error: render failed\n    at ${HOME}/y.tsx:1:1` };
    for (let i = 0; i < 20; i++) obs.rendererError('w1', e, false);
    const lines = readFileSync(join(dataDir, 'logs', OBSERVABILITY.log.mainFile), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    const mine = lines.filter((l) => l.component === 'renderer');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ level: 'error' });
    expect(String(mine[0]!.msg)).toContain('The transcript');
    expect(JSON.stringify(mine[0])).not.toContain(HOME);
    t += 61_000;
    obs.rendererError('w1', e, false);
    const again = readFileSync(join(dataDir, 'logs', OBSERVABILITY.log.mainFile), 'utf8').trim().split('\n').filter((l) => l.includes('"renderer"'));
    expect(again).toHaveLength(2);
  });

  it('records each new crash dump once and keeps at most maxDumps', () => {
    const { obs } = setup();
    mkdirSync(join(obs.crashDir, 'completed'), { recursive: true });
    for (let i = 0; i < OBSERVABILITY.crashes.maxDumps + 3; i++) writeFileSync(join(obs.crashDir, 'completed', `d${i}.dmp`), 'MDMP');
    expect(obs.scanCrashDumps()).toBe(OBSERVABILITY.crashes.maxDumps + 3);
    expect(obs.scanCrashDumps()).toBe(0);
    expect(obs.diagnostics().crashDumps).toBe(OBSERVABILITY.crashes.maxDumps);
  });

  it('error records survive a restart (new instance, same data dir)', () => {
    const { obs, dataDir } = setup();
    obs.fault('uncaught', new Error('first run'));
    const again = new MainObservability({
      dataDir, home: HOME, version: '9.9.10', now: () => 1_000_000, app: { name: 'IDX', version: '9.9.10', flavor: 'prod', packaged: true },
      runtime: { electron: '', chrome: '', node: '', v8: '' }, os: { platform: '', release: '', arch: '' },
      uptimeMs: () => 0, rssBytes: () => 0, hostPid: () => undefined,
    });
    expect(again.diagnostics().errors.map((e) => e.message)).toEqual(['first run']);
  });

  it('ticket 1751: the data folder is measured in the background; diagnostics() answers at once and never walks it itself', async () => {
    const { obs, dataDir } = setup();
    mkdirSync(join(dataDir, 'sandboxes', 'a'), { recursive: true });
    for (let i = 0; i < 300; i++) writeFileSync(join(dataDir, 'sandboxes', 'a', `f${i}.txt`), 'x'.repeat(100));
    writeFileSync(join(dataDir, 'idx.db'), 'd'.repeat(500));
    const first = obs.diagnostics();
    // Nothing measured yet: an empty figure marked as measuring, not a walk of the folder.
    expect(first.disk).toMatchObject({ totalBytes: 0, parts: [], measuring: true });
    await obs.diskReady();
    const done = obs.diagnostics().disk;
    expect(done.measuring).toBeUndefined();
    expect(done.parts.find((p) => p.label === 'Scratch folders')?.bytes).toBe(30_000);
    expect(done.parts.find((p) => p.label === 'Chats database')?.bytes).toBe(500);
    expect(done.totalBytes).toBeGreaterThanOrEqual(30_500);
  });

  it('gives the startup time to the first window only', () => {
    const { obs } = setup();
    expect(obs.claimStartup()).toBe(731);
    expect(obs.claimStartup()).toBeNull();
    expect(obs.diagnostics().startupMs).toBe(731);
  });

  it('writes the main log as redacted JSON lines', () => {
    const { obs } = setup();
    obs.logger('ipc')('warn', `bad request from ${HOME}/p token=${SECRET}`);
    const line = JSON.parse(readFileSync(obs.logFile.path, 'utf8').trim()) as Record<string, string>;
    expect(line).toMatchObject({ level: 'warn', component: 'ipc' });
    expect(line.msg).not.toContain(SECRET);
    expect(line.msg).toContain('~/p');
  });
});

describe('diagnostics bundle', () => {
  it('contains versions, errors, metrics, scrubbed config and redacted log tails, and no content or secrets', async () => {
    const { obs, dataDir } = setup();
    obs.fault('uncaught', new Error(`failed ${SECRET}`));
    mkdirSync(join(dataDir, 'logs'), { recursive: true });
    // A raw host.log line the host printed before redaction existed.
    writeFileSync(join(dataDir, 'logs', 'host.log'), `boot at ${HOME}/Library ANTHROPIC_API_KEY=${SECRET}\n`);
    obs.logger('main')('info', 'started');
    const host = vi.fn(async (method: string) => {
      if (method === 'settings.get') return { claudePath: `${HOME}/.local/bin/claude`, apiKey: SECRET, profiles: [{ env: { GEMINI_API_KEY: 'AIzaSECRETSECRETSECRET123' } }] };
      if (method === 'diagnostics.info') return { hostVersion: '1.0.0', sessions: { total: 3 } };
      if (method === 'metrics.week') return { days: [{ day: '2026-10-13', values: { 'prompts.claude': 4 } }], timings: {} };
      throw new Error('host not connected (gemini.check)');
    });
    const b = await buildBundle({ obs, host, home: HOME, system: () => ({ platform: 'darwin' }), now: () => new Date(2026, 9, 13, 5, 7, 9) }, `It froze when I typed ${SECRET} in ${HOME}/repo`);
    expect(b.fileName).toBe('IDX-diagnostics-20261013-050709.zip');
    const zip = readZip(writeZip(b.entries));
    expect([...zip.keys()].sort()).toEqual(['README.txt', 'config.json', 'diagnostics.json', 'errors.json', 'logs/host.jsonl', 'logs/host.log', 'logs/main.jsonl', 'manifest.json', 'metrics.json', 'system.json', 'what-happened.txt']);
    const all = [...zip.values()].map((v) => v.toString('utf8')).join('\n');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain('AIzaSECRET');
    expect(all).not.toContain(HOME);
    expect(all).not.toContain(PROMPT);
    expect(JSON.parse(zip.get('config.json')!.toString())).toMatchObject({ claudePath: '~/.local/bin/claude', apiKey: '[redacted]' });
    expect(JSON.parse(zip.get('diagnostics.json')!.toString()).gemini).toEqual({ unavailable: 'host not connected (gemini.check)' });
    expect(JSON.parse(zip.get('metrics.json')!.toString()).days[0].values['prompts.claude']).toBe(4);
    expect(zip.get('what-happened.txt')!.toString()).toContain('It froze when I typed');
    const preview = previewOf(b.fileName, b.entries);
    expect(preview.files.map((f) => f.name)).toContain('errors.json');
    expect(preview.totalBytes).toBeGreaterThan(0);
  });

  it('names the zip from the clock', () => {
    expect(bundleFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('IDX-diagnostics-20260102-030405.zip');
  });
});

describe('observability IPC arguments', () => {
  it('accept a well-formed renderer report and reject extra fields or oversized notes', () => {
    expect(parseArgs(IPC.obsReport, [{ component: 'The transcript', kind: 'boundary', message: 'x' }])).toBeTruthy();
    expect(() => parseArgs(IPC.obsReport, [{ component: 'x', kind: 'boundary', message: 'x', prompt: 'leak' }])).toThrow();
    expect(() => parseArgs(IPC.obsReport, [{ component: 'x', kind: 'nope', message: 'x' }])).toThrow();
    expect(() => parseArgs(IPC.obsBundleSave, ['n'.repeat(OBSERVABILITY.bundle.noteMaxChars + 1)])).toThrow();
  });
});

describe('verifier round (IDX-67)', () => {
  it('repeats of one renderer error never starve a different one; drops past the cap are counted', () => {
    const { obs } = setup();
    for (let i = 0; i < 25; i++) obs.rendererError('w1', { component: 'Loop', kind: 'boundary', message: 'loop error' }, false);
    expect(obs.rendererError('w1', { component: 'Sidebar', kind: 'boundary', message: 'other' }, false)).toBe(true);
    for (let i = 0; i < 40; i++) obs.rendererError('w1', { component: 'X', kind: 'onerror', message: `distinct ${i}` }, false);
    const errs = obs.diagnostics().errors;
    expect(errs.find((e) => e.message === 'loop error')?.count).toBe(25);
    expect(errs.some((e) => e.message === 'other')).toBe(true);
    expect(errs.find((e) => e.kind === 'dropped')).toBeTruthy();
  });

  it('the bundle log tail stays valid JSON after redaction', async () => {
    const { obs } = setup();
    obs.logger('main')('warn', 'request token=abc123 password=hunter2');
    const tail = obs.logTail(OBSERVABILITY.log.mainFile).trim().split('\n');
    for (const l of tail) expect(() => JSON.parse(l)).not.toThrow();
    expect(tail.join('\n')).not.toMatch(/abc123|hunter2/);
  });

  it('IDX-82: leaves out log lines an earlier version wrote, keeps this version\'s', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'idx-mainobs-ver-'));
    mkdirSync(join(dataDir, 'logs'), { recursive: true });
    writeFileSync(join(dataDir, 'logs', OBSERVABILITY.log.versionSinceFile), JSON.stringify({ version: '0.1.8', since: 0 }));
    const old = JSON.stringify({ ts: new Date(1_000).toISOString(), level: 'info', component: 'main', msg: 'old build line about payroll-project' });
    writeFileSync(join(dataDir, 'logs', OBSERVABILITY.log.mainFile), `${old}\n`);
    const deps = {
      dataDir, home: HOME, version: '0.1.11', now: () => 5_000,
      app: { name: 'IDX', version: '0.1.11', flavor: 'prod', packaged: true },
      runtime: { electron: '44', chrome: '1', node: '22', v8: '1' }, os: { platform: 'darwin', release: '25', arch: 'arm64' },
      uptimeMs: () => 1, rssBytes: () => 1, hostPid: () => undefined,
    };
    const obs = new MainObservability(deps);
    expect(obs.versionSince).toBe(5_000);
    obs.logger('main')('info', 'new build line');
    const tail = obs.logTail(OBSERVABILITY.log.mainFile);
    expect(tail).toContain('new build line');
    expect(tail).not.toContain('payroll-project');
    // The marker is kept: a later start of the same version filters from the same moment.
    expect(new MainObservability({ ...deps, now: () => 9_000 }).versionSince).toBe(5_000);
  });

  it('IDX-1419: readLog reads only a log from the logs folder, redacted, with older lines kept', () => {
    const { obs, dataDir } = setup();
    obs.logger('main')('warn', 'request token=abc123 password=hunter2');
    writeFileSync(join(dataDir, 'idx.db'), 'SECRET DATABASE');
    const r = obs.readLog(OBSERVABILITY.log.mainFile);
    expect(r.found).toBe(true);
    expect(r.text).toContain('request');
    expect(r.text).not.toMatch(/abc123|hunter2/);
    expect(r.bytes).toBeGreaterThan(0);
    expect(r.files).toContain(OBSERVABILITY.log.mainFile);
    // The host's raw output is not written through the redactor: readLog must redact it when it reads.
    writeFileSync(join(dataDir, 'logs', OBSERVABILITY.log.hostRawFile), `boot token=rawsecret99 ${SECRET} at ${HOME}/x\n`);
    const raw = obs.readLog(OBSERVABILITY.log.hostRawFile);
    expect(raw.found).toBe(true);
    expect(raw.text).toContain('boot');
    expect(raw.text).not.toMatch(/rawsecret99|SUPERSECRETVALUE|\/Users\/tester/);
    for (const bad of ['../idx.db', 'idx.db', '/etc/passwd', 'nope.jsonl']) {
      const x = obs.readLog(bad);
      expect(x.found, bad).toBe(false);
      expect(x.text).toBe('');
    }
    expect(parseArgs(IPC.obsReadLog, ['main.jsonl'])).toBeTruthy();
    expect(() => parseArgs(IPC.obsReadLog, ['x'.repeat(500)])).toThrow();
  });

  it('counts this week\'s errors over every record, not only the shown ones', () => {
    let t = Date.now();
    const { obs } = setup(() => t);
    for (let i = 0; i < 60; i++) { t += 20_000; obs.fault('uncaught', new Error(`e${i}`)); }
    expect(obs.diagnostics().errors).toHaveLength(OBSERVABILITY.errors.shown);
    expect(obs.diagnostics().errorsThisWeek).toBe(60);
  });
});
