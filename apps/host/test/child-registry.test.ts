import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { children, groupAlive, killGroup } from '@idx/protocol/proc';
import type { PtyExit, PtyLike, SpawnFn } from '@idx/salvage-pty';
import { ChildRegistry, leftoverGroups, parsePsRows, runsRecorded, trackedPtySpawn, type ChildrenFile } from '../src/proc/child-registry.js';

const until = async (fn: () => boolean, ms = 5000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return fn();
};

describe('IDX-158 leftover detection (never kills what IDX did not start)', () => {
  const rec = (pid: number, file: string, kind: 'gemini' | 'claude' | 'pty' = 'gemini') => ({ pid, kind, file, startedAt: 1 });

  it('parses ps rows and matches by the recorded executable, or spawn-helper for a terminal', () => {
    const rows = parsePsRows('  10    10  1000 node /Users/x/.nvm/bin/gemini --acp\n  11    10  2000 /Users/x/.nvm/bin/node --max-old-space-size=9 /Users/x/.nvm/bin/gemini --acp\n  20    20   10 /usr/bin/vim notes\n  30    30   10 /repo/node_modules/node-pty/build/Release/spawn-helper /tmp /bin/zsh --login\n');
    expect(rows).toHaveLength(4);
    expect(runsRecorded(rows[0]!, rec(10, '/Users/x/.nvm/bin/gemini'))).toBe(true);
    expect(runsRecorded(rows[2]!, rec(20, '/Users/x/.nvm/bin/gemini'))).toBe(false); // pid reused by something else
    expect(runsRecorded(rows[3]!, rec(30, '/bin/zsh', 'pty'))).toBe(true);
    const file: ChildrenFile = { hostPid: 1, writtenAt: 0, children: [rec(10, '/Users/x/.nvm/bin/gemini'), rec(20, '/Users/x/.nvm/bin/gemini'), rec(30, '/bin/zsh', 'pty'), rec(40, '/bin/x')] };
    expect(leftoverGroups(file, rows, 999).map((c) => c.pid)).toEqual([10, 30]);
    // Leader gone, its grandchild still in the group (an MCP server under a dead claude): reaped.
    const orphan = parsePsRows('  51    50  500 node mcp-server.js\n');
    expect(leftoverGroups({ hostPid: 1, writtenAt: 0, children: [rec(50, '/opt/claude')] }, orphan, 999).map((c) => c.pid)).toEqual([50]);
    expect(leftoverGroups({ ...file, hostPid: 999 }, rows, 999)).toEqual([]); // our own record
  });

  it('a longer path is not the recorded program, including as a whole argument', () => {
    const row = (command: string) => parsePsRows(`  1     1     1 ${command}`)[0]!;
    expect(runsRecorded(row('/usr/bin/nodejs server.js'), rec(1, '/usr/bin/node'))).toBe(false);
    expect(runsRecorded(row('vim /bin/shared/notes'), rec(1, '/bin/sh'))).toBe(false);
    expect(runsRecorded(row('/usr/bin/node script.js'), rec(1, '/usr/bin/node'))).toBe(true);
    expect(runsRecorded(row('node /Users/x/.nvm/bin/gemini --acp'), rec(1, '/Users/x/.nvm/bin/gemini'))).toBe(true);
    const rows = parsePsRows('  10    10  1000 vim /bin/shared/notes\n');
    expect(leftoverGroups({ hostPid: 1, writtenAt: 0, children: [rec(10, '/bin/sh')] }, rows, 999)).toEqual([]);
  });
});

describe('IDX-158 ChildRegistry', () => {
  let dir = '';
  const pids: number[] = [];
  afterEach(async () => {
    for (const p of pids.splice(0)) await killGroup(p, 200);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('reaps a crashed host\'s recorded groups (grandchildren too) and leaves an unrelated reused pid alone', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-reap-'));
    // What a SIGKILLed host left behind: a CLI group with a grandchild, and a record whose pid now runs something else.
    const cli = spawn('/bin/sh', ['-c', 'sleep 31 & sleep 31 & wait'], { detached: true, stdio: 'ignore' });
    const other = spawn('/bin/sleep', ['32'], { detached: true, stdio: 'ignore' });
    pids.push(cli.pid!, other.pid!);
    await until(() => groupAlive(cli.pid!));
    const path = join(dir, 'children.json');
    writeFileSync(path, JSON.stringify({ hostPid: 2 ** 22 - 7, writtenAt: 0, children: [
      { pid: cli.pid, kind: 'gemini', file: '/bin/sh', startedAt: 0 },
      { pid: other.pid, kind: 'claude', file: '/opt/claude/claude', startedAt: 0 },
    ] }));
    const logs: string[] = [];
    const reg = new ChildRegistry({ path, log: (m) => logs.push(m) });
    expect(await reg.start()).toEqual([cli.pid]);
    expect(await until(() => !groupAlive(cli.pid!))).toBe(true);
    expect(groupAlive(other.pid!)).toBe(true);
    expect(logs.join('\n')).toMatch(/stopped 1 process group/);
    expect((JSON.parse(readFileSync(path, 'utf8')) as ChildrenFile).hostPid).toBe(process.pid);
    reg.stop();
  });
});

describe('IDX-1702 a live host or another folder owns its groups', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  const setup = (extra: Record<string, unknown>) => {
    dir = mkdtempSync(join(tmpdir(), 'idx-reap2-'));
    const path = join(dir, 'children.json');
    writeFileSync(path, JSON.stringify({ hostPid: 4_000_001, writtenAt: 0, children: [{ pid: 4_000_002, kind: 'claude', file: '/bin/sh', startedAt: 0 }], ...extra }));
    const rows = parsePsRows('4000002 4000002 10 /bin/sh -c x\n');
    const killed: number[] = [];
    const logs: string[] = [];
    return { path, killed, logs, mk: (o: { alive: (p: number) => boolean; dataDir?: string }) => new ChildRegistry({ path, log: (m) => logs.push(m), ps: async () => rows, kill: async (g) => { killed.push(g); }, ...o }) };
  };

  it('a live other host (two hosts) is never reaped', async () => {
    const t = setup({});
    const reg = t.mk({ alive: (p) => p === 4_000_001 });
    expect(await reg.reapPrevious()).toEqual([]);
    expect(t.killed).toEqual([]);
    expect(t.logs.join()).toMatch(/still running/);
  });

  it('a copied file from another data folder is skipped, not reaped', async () => {
    const t = setup({ dataDir: '/somewhere/else/Nightly' });
    const reg = t.mk({ alive: () => false });
    expect(await reg.reapPrevious()).toEqual([]);
    expect(t.killed).toEqual([]);
    expect(t.logs.join()).toMatch(/another data folder/);
  });

  it('a dead host of this folder still has its orphans cleaned, and the record names the folder', async () => {
    const t = setup({});
    const reg = t.mk({ alive: () => false });
    expect(await reg.reapPrevious()).toEqual([4_000_002]);
    expect(t.killed).toEqual([4_000_002]);
    reg.write();
    expect((JSON.parse(readFileSync(t.path, 'utf8')) as ChildrenFile).dataDir).toBe(realpathSync(dir));
    const same = setup({});
    writeFileSync(same.path, JSON.stringify({ hostPid: 4_000_001, writtenAt: 0, dataDir: realpathSync(dir), children: [{ pid: 4_000_002, kind: 'claude', file: '/bin/sh', startedAt: 0 }] }));
    expect(await same.mk({ alive: () => false }).reapPrevious()).toEqual([4_000_002]);
  });
});

describe('IDX-158 trackedPtySpawn', () => {
  it('tracks the shell; a kill that does not take is followed by SIGKILL after the grace', async () => {
    // A real process stands in for a stuck spawn-helper: it ignores SIGHUP (the helper never gets one).
    const proc = spawn('/bin/sh', ['-c', "trap '' HUP; sleep 30"], { detached: true, stdio: 'ignore' });
    const exitL = new Set<(e: PtyExit) => void>();
    proc.on('exit', (code) => { for (const l of exitL) l({ exitCode: code ?? 0 }); });
    const inner: SpawnFn = () => ({
      pid: proc.pid!, write: () => undefined, resize: () => undefined,
      kill: (s) => { try { process.kill(proc.pid!, (s as NodeJS.Signals | undefined) ?? 'SIGHUP'); } catch { /* gone */ } },
      onData: () => ({ dispose: () => undefined }),
      onExit: (cb) => { exitL.add(cb); return { dispose: () => exitL.delete(cb) }; },
    }) satisfies PtyLike;
    const pty = trackedPtySpawn(inner, 200)({ file: '/bin/zsh', args: ['--login'], cwd: '/', cols: 80, rows: 24, env: { IDX_TERMINAL_ID: 't-1' } });
    expect(children.get(pty.pid)).toMatchObject({ kind: 'pty', terminalId: 't-1', file: '/bin/zsh' });
    await new Promise((r) => setTimeout(r, 100));
    pty.kill();
    expect(await until(() => !groupAlive(pty.pid), 3000)).toBe(true);
    expect(await until(() => children.get(pty.pid) === undefined)).toBe(true);
  });

  it('a kill that already reaped the shell does not leave the grace timer', () => {
    vi.useFakeTimers();
    const exitL = new Set<(e: PtyExit) => void>();
    try {
      const inner: SpawnFn = () => ({
        pid: 4242, write: () => undefined, resize: () => undefined,
        kill: () => { for (const l of exitL) l({ exitCode: 0 }); },
        onData: () => ({ dispose: () => undefined }),
        onExit: (cb) => { exitL.add(cb); return { dispose: () => exitL.delete(cb) }; },
      }) satisfies PtyLike;
      const before = vi.getTimerCount();
      const pty = trackedPtySpawn(inner, 60_000)({ file: '/bin/zsh', args: [], cwd: '/', cols: 80, rows: 24, env: {} });
      pty.kill();
      expect(vi.getTimerCount()).toBe(before);
      expect(children.get(4242)).toBeUndefined();
    } finally {
      children.remove(4242);
      vi.useRealTimers();
    }
  });
});
