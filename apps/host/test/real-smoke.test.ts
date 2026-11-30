import { mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRpcClient } from '@idx/protocol/rpc';
import { startHost, type RunningHost } from '../src/start-host.js';
import { REAL_SMOKE } from '@idx/protocol/config';
import { runAskProbe, START_MARK, afterMark, realExec, RealSmokeScheduler, SmokeStore, classify, harnessStatus, removeTrustKeys, runRealSmoke, type Exec, type ExecResult } from '../src/smoke/real-smoke.js';

// IDX-709: fakes only. Nothing here starts a real CLI or reads the real home folder.
const ok = (stdout = '', over: Partial<ExecResult> = {}): ExecResult => ({ code: 0, stdout, stderr: '', timedOut: false, ms: 5, ...over });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'idx-smoke-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('classify', () => {
  it('a reply with ok passes; no ok is a changed shape; timeout and signed-out are their own words', () => {
    expect(classify(ok('ok\n')).status).toBe('pass');
    expect(classify(ok('Sure! Here you go.')).status).toBe('fail');
    expect(classify({ ...ok(), code: null, timedOut: true }).status).toBe('timeout');
    expect(classify({ ...ok(), code: 1, stderr: 'Error: Not logged in. Run /login' }).status).toBe('signed-out');
    expect(classify({ ...ok(), code: 2, stderr: 'boom' })).toMatchObject({ status: 'fail', detail: 'Exit 2: boom' });
  });
  it('an OAuth link on a silent agy is signed out', () => {
    expect(classify({ ...ok(), code: 1, stderr: 'Open https://accounts.google.com/o/oauth2/auth?x and paste the code' }).status).toBe('signed-out');
  });
});

describe('harnessStatus', () => {
  it('newer than the verified version says check harness; a missing version is unknown', () => {
    expect(harnessStatus('agy', '1.4.13')).toBe('newer');
    expect(harnessStatus('agy', '1.4.12')).toBe('verified');
    expect(harnessStatus('agy', '1.4.2')).toBe('older');
    expect(harnessStatus('codex', '0.171.0')).toBe('verified');
    expect(harnessStatus('codex', '0.153.1')).toBe('older');
    expect(harnessStatus('claude', '2.1.290')).toBe('verified');
    expect(harnessStatus('claude', '9.0.0')).toBe('newer');
    expect(harnessStatus('grok', '1.0.70')).toBe('verified');
    expect(harnessStatus('grok', '1.0.71')).toBe('newer');
    expect(harnessStatus('cursor', '2026.10.22-27dcf5f')).toBe('verified');
    expect(harnessStatus('cursor', '2026.11.2-abc1234')).toBe('newer');
    expect(harnessStatus('gemini', null)).toBe('unknown');
  });
});

describe('removeTrustKeys', () => {
  it('removes only the temp folder from each CLI config and leaves the rest byte-equal', () => {
    const home = join(dir, 'home'); const temp = '/private/tmp/idx-real-smoke-abc';
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true }); mkdirSync(join(home, '.grok'), { recursive: true });
    mkdirSync(join(home, '.cursor', 'projects', 'mine'), { recursive: true }); mkdirSync(join(home, '.cursor', 'projects', 'tmp-x'), { recursive: true });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [temp]: { hasTrustDialogAccepted: true }, '/work/a': { hasTrustDialogAccepted: true } }, other: 1 }));
    writeFileSync(join(home, '.gemini', 'trustedFolders.json'), JSON.stringify({ [temp]: 'TRUST_FOLDER', '/work/a': 'TRUST_FOLDER' }));
    writeFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), JSON.stringify({ trustedWorkspaces: [temp, '/work/a'], x: true }));
    writeFileSync(join(home, '.grok', 'trusted_folders.toml'), `[folders."/work/a"]\ntrusted = true\n\n[folders."${temp}"]\ntrusted = true\ndecided_at = 1\n\n[folders."/work/b"]\ntrusted = true\n`);
    writeFileSync(join(home, '.cursor', 'projects', 'tmp-x', '.workspace-trusted'), JSON.stringify({ workspacePath: temp }));
    writeFileSync(join(home, '.cursor', 'projects', 'mine', '.workspace-trusted'), JSON.stringify({ workspacePath: '/work/a' }));
    const removed = removeTrustKeys(home, [temp]);
    expect(removed.sort()).toEqual([`agy:${temp}`, `claude:${temp}`, `cursor:${temp}`, `gemini:${temp}`, `grok:${temp}`]);
    expect(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'))).toEqual({ projects: { '/work/a': { hasTrustDialogAccepted: true } }, other: 1 });
    expect(JSON.parse(readFileSync(join(home, '.gemini', 'trustedFolders.json'), 'utf8'))).toEqual({ '/work/a': 'TRUST_FOLDER' });
    expect(JSON.parse(readFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'))).toEqual({ trustedWorkspaces: ['/work/a'], x: true });
    expect(readFileSync(join(home, '.grok', 'trusted_folders.toml'), 'utf8')).toBe('[folders."/work/a"]\ntrusted = true\n\n[folders."/work/b"]\ntrusted = true\n');
    expect(existsSync(join(home, '.cursor', 'projects', 'tmp-x'))).toBe(false);
    expect(existsSync(join(home, '.cursor', 'projects', 'mine', '.workspace-trusted'))).toBe(true);
    expect(removeTrustKeys(home, [temp])).toEqual([]); // nothing left: no rewrite
  });
  it('missing config files are fine', () => { expect(removeTrustKeys(join(dir, 'nothing'), ['/x'])).toEqual([]); });
});

describe('runRealSmoke (fake CLIs)', () => {
  const fake = (log: Array<{ file: string; args: readonly string[]; cwd: string }>): Exec => async (file, args, o) => {
    log.push({ file, args, cwd: o.cwd });
    if (file === 'command') return args[1] === 'cursor-agent' ? { ...ok(), code: 1 } : ok(`/usr/bin/${args[1]}\n`);
    if (file === 'git') return ok();
    if (args[0] === '--version') return ok(file === 'agy' ? '1.4.12\n' : file === 'claude' ? '2.1.296 (Claude Code)\n' : file === 'grok' ? 'grok 1.0.70\n' : file === 'codex' ? 'codex-cli 0.171.0\n' : '0.64.0\n');
    if (file === 'grok') return { ...ok(), code: 1, stderr: 'Please sign in' };
    if (file === 'gemini') return { ...ok(), code: null, timedOut: true, ms: 90_000 };
    return ok('ok\n');
  };
  it('one prompt per installed CLI in a throwaway repo; records each result; removes the repo', async () => {
    const calls: Array<{ file: string; args: readonly string[]; cwd: string }> = [];
    const run = await runRealSmoke({ exec: fake(calls), tmpDir: dir, home: join(dir, 'home'), now: () => 42 });
    expect(run.at).toBe(42);
    expect(run.results.map((r) => [r.cli, r.status, r.version, r.harness])).toEqual([
      ['claude', 'pass', '2.1.296', 'verified'], ['gemini', 'timeout', '0.64.0', 'verified'], ['grok', 'signed-out', '1.0.70', 'verified'],
      ['cursor', 'missing', null, 'unknown'], ['agy', 'pass', '1.4.12', 'verified'], ['codex', 'pass', '0.171.0', 'verified'],
    ]);
    const prompts = calls.filter((c) => c.args.at(-1) === REAL_SMOKE.prompt);
    expect(prompts.map((c) => c.file)).toEqual(['claude', 'gemini', 'grok', 'agy', 'codex']); // cursor is not installed: no prompt
    expect(prompts.filter((c) => c.file !== 'codex').every((c) => c.args[0] === '-p')).toBe(true);
    // Codex runs headless in a read-only sandbox and keeps no session file.
    expect(prompts.find((c) => c.file === 'codex')!.args.slice(0, 4)).toEqual(['exec', '--sandbox', 'read-only', '--ephemeral']);
    const cwd = prompts[0]!.cwd;
    expect(cwd.includes(REAL_SMOKE.tempPrefix)).toBe(true);
    expect(existsSync(cwd)).toBe(false); // cleaned
    expect(readdirSync(dir)).toEqual([]);
  });
  it('removes the repo even when a CLI throws', async () => {
    const boom: Exec = async (file) => { if (file === 'claude') throw new Error('spawn failed'); return file === 'command' ? ok('/x\n') : ok(); };
    await expect(runRealSmoke({ exec: boom, tmpDir: dir, home: join(dir, 'home'), only: ['claude'] })).rejects.toThrow('spawn failed');
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('scheduler and store', () => {
  const run = { at: 1000, results: [] };
  it('does nothing while Off; runs when On and due; not again within a day; keeps at most keepRuns', async () => {
    const store = new SmokeStore(join(dir, 'smoke.json'));
    let on = false; let t = 1000; const runner = vi.fn(async () => ({ ...run, at: t }));
    const s = new RealSmokeScheduler({ enabled: () => on, store, run: runner, now: () => t, log: () => undefined });
    expect(await s.tick()).toBe(false); expect(runner).not.toHaveBeenCalled();
    on = true;
    expect(await s.tick()).toBe(true); expect(store.read()).toHaveLength(1);
    t += REAL_SMOKE.dailyMs - 1; expect(await s.tick()).toBe(false);
    t += 1; expect(await s.tick()).toBe(true); expect(store.read().map((r) => r.at)).toEqual([t, 1000]);
    for (let i = 0; i < 20; i++) store.add({ ...run, at: i });
    expect(store.read()).toHaveLength(REAL_SMOKE.keepRuns);
  });
  it('a failing run is logged, not thrown, and does not block the next look', async () => {
    const store = new SmokeStore(join(dir, 'smoke.json')); const log = vi.fn();
    const s = new RealSmokeScheduler({ enabled: () => true, store, run: async () => { throw new Error('x'); }, now: () => 1, log });
    expect(await s.tick()).toBe(false); expect(log).toHaveBeenCalled(); expect(store.read()).toEqual([]);
  });
  it('a corrupt results file reads as empty', () => {
    writeFileSync(join(dir, 'bad.json'), '{nope'); expect(new SmokeStore(join(dir, 'bad.json')).read()).toEqual([]);
  });
  it('start twice does not arm a second timer, and stop clears the one it armed', () => {
    vi.useFakeTimers();
    try {
      const s = new RealSmokeScheduler({ enabled: () => false, store: new SmokeStore(join(dir, 'sched.json')), run: async () => ({ at: 1, results: [] }), now: () => 1, log: () => undefined });
      const before = vi.getTimerCount();
      s.start();
      const armed = vi.getTimerCount();
      expect(armed).toBe(before + 1);
      s.start();
      expect(vi.getTimerCount()).toBe(armed);
      s.stop();
      expect(vi.getTimerCount()).toBe(before);
    } finally { vi.useRealTimers(); }
  });
});

describe('smoke.last RPC', () => {
  it('is Off with no runs by default, follows the setting, and shows the stored runs', async () => {
    const host: RunningHost = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, noSmokeScheduler: true });
    try {
      const client = createRpcClient(new WebSocket(host.url));
      await client.ready;
      expect(await client.call('smoke.last', {})).toEqual({ enabled: false, runs: [] });
      new SmokeStore(join(host.paths.root, REAL_SMOKE.fileName)).add({ at: 7, results: [{ cli: 'claude', status: 'pass', version: '2.1.296', ms: 1, detail: 'ok', harness: 'verified' }] });
      await client.call('settings.set', { dailyRealCliCheck: true });
      expect(await client.call('smoke.last', {})).toMatchObject({ enabled: true, runs: [{ at: 7 }] });
    } finally { await host.close(); }
  });
});

describe('realExec banner handling', () => {
  it('drops what a shell start-up prints before the CLI output', () => {
    expect(afterMark(`Welcome! all ok here\n${START_MARK}\nok\n`)).toBe('ok\n');
    expect(afterMark('no marker')).toBe('no marker');
  });
  it.skipIf(process.platform !== 'darwin')('kills a command that outlives its timeout (macOS: uses /bin/zsh)', async () => {
    const r = await realExec('sleep', ['30'], { cwd: dir, env: {}, timeoutMs: 500 });
    expect(r.timedOut).toBe(true);
  }, 15_000);
});

describe('IDX-1272: the live Ask-first probe', () => {
  const fakeDriver = (behaviour: 'asks' | 'runs' | 'silent', repo: () => string) => {
    let st = 'idle'; let onPerm: ((p: { id: string }) => void) | undefined; const answers: string[] = [];
    const d = {
      get status() { return st; }, answers,
      events: { on: (_e: 'permission', f: (p: { id: string }) => void) => { onPerm = f; } },
      start: async () => undefined,
      send: async () => { st = 'working'; if (behaviour === 'asks') onPerm?.({ id: 'p1' }); else if (behaviour === 'runs') { rmSync(join(repo(), REAL_SMOKE.askProbe.file)); st = 'done'; } else st = 'done'; },
      answerPermission: (_id: string, a: { decision: string }) => { answers.push(a.decision); st = 'done'; },
      stop: async () => undefined,
    };
    return d;
  };
  it('passes when the delete came as a request (refused) and the file is kept; fails when it ran without asking', async () => {
    const repo = mkdtempSync(join(dir, 'ask-'));
    const asks = fakeDriver('asks', () => repo);
    expect(await runAskProbe({ cli: 'grok-ask-first', make: () => asks }, repo, 2000)).toMatchObject({ cli: 'grok-ask-first', status: 'pass', detail: REAL_SMOKE.askProbe.passDetail });
    expect(asks.answers).toEqual(['deny']);
    expect(await runAskProbe({ cli: 'grok-ask-first', make: () => fakeDriver('runs', () => repo) }, repo, 2000)).toMatchObject({ status: 'fail', detail: REAL_SMOKE.askProbe.ranDetail });
    expect(await runAskProbe({ cli: 'grok-ask-first', make: () => fakeDriver('silent', () => repo) }, repo, 2000)).toMatchObject({ status: 'fail', detail: REAL_SMOKE.askProbe.noRequestDetail });
  });
});
