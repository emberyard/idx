import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HostSettings } from '@idx/protocol/schemas';
import type { ProcRow } from '@idx/protocol/self-kill';
import { SELF_KILL } from '@idx/protocol/config-self-kill';
import { ApprovalService } from '../src/approvals/approval-service.js';
import { parseProcessList, SelfKillGuard } from '../src/approvals/self-kill-guard.js';

/** IDX-1719: a kill by name that would stop IDX is held in every mode. A fake process list throughout: the real one is never read and nothing is signalled. */
const roots = { pid: 5000, ppid: 4000 };
const procs: ProcRow[] = [
  { pid: 4000, ppid: 1, name: 'IDX', command: '/Applications/IDX.app/Contents/MacOS/IDX' },
  { pid: 4101, ppid: 4000, name: 'IDX Helper (Rend', command: '/Applications/IDX.app/Contents/Frameworks/IDX Helper (Renderer).app/Contents/MacOS/IDX Helper (Renderer) --type=renderer --idx-window-id=w-0356180123' },
  { pid: 5000, ppid: 4000, name: 'node', command: '/Applications/IDX.app/Contents/Resources/node host/main.js' },
  { pid: 6002, ppid: 900, name: 'python3', command: 'python3 server.py --port 8000' },
];

describe('SelfKillGuard', () => {
  const guard = (list: (() => ProcRow[] | null) | undefined = () => procs) => new SelfKillGuard({ list, roots: () => roots });
  it('holds the incident command with plain words, and lets a kill that cannot touch IDX through', () => {
    expect(guard().reason('Bash', { command: 'pkill -f "server.py" -0' })).toBe('This would close an IDX window. It matches “-0”.');
    expect(guard().reason('Bash', { command: 'pkill -f my-server' })).toBeNull();
    expect(guard().reason('run_shell_command', { command: 'killall IDX' })).toContain('quit IDX');
  });
  it('reads the process list only for a command that kills by name', () => {
    let reads = 0;
    const g = guard(() => { reads++; return procs; });
    g.reason('Bash', { command: 'pnpm test' });
    g.reason('Bash', { command: 'kill $PID' });
    g.reason('Write', { file_path: '/x' });
    expect(reads).toBe(0);
    g.reason('Bash', { command: 'pkill -f x' });
    expect(reads).toBe(1);
  });
  it('IDX-1726: definiteOnly never holds on "could not tell"; assess reports it as unreadable', () => {
    const only = { definiteOnly: true };
    expect(guard(() => null).reason('Bash', { command: 'pkill -f my-server' }, only)).toBeNull();
    expect(guard(() => { throw new Error('boom'); }).reason('Bash', { command: 'pkill -f my-server' }, only)).toBeNull();
    expect(guard().reason('Bash', { command: 'kill 4101' }, only)).toBe('This would close an IDX window.');
    expect(guard().reason('Bash', { command: 'kill 6002' }, only)).toBeNull();
    expect(guard().assess('Bash', { command: 'kill 4101' })).toMatchObject({ kind: 'window', pid: 4101 });
    expect(guard().assess('Bash', { command: "kill $(ps -ax | awk '{print $1}')" })).toMatchObject({ kind: 'unreadable' });
    expect(guard().assess('Bash', { command: 'ls' })).toBeNull();
  });
  it('holds when the process list cannot be read or the check throws', () => {
    expect(guard(() => null).reason('Bash', { command: 'pkill -f my-server' })).toBe(SELF_KILL.copy.unreadable);
    expect(guard(() => { throw new Error('boom'); }).reason('Bash', { command: 'pkill -f my-server' })).toBe(SELF_KILL.copy.unreadable);
  });
  it('joins the two ps outputs by pid (names with spaces, full command lines)', () => {
    const rows = parseProcessList('    1     0 launchd\n 4101  4000 IDX Helper (Rend\n 6002   900 python3\n', '    1 /sbin/launchd\n 4101 /A/IDX Helper (Renderer) --idx-window-id=w-1\n 6002 python3 server.py\n');
    expect(rows).toEqual([
      { pid: 1, ppid: 0, name: 'launchd', command: '/sbin/launchd' },
      { pid: 4101, ppid: 4000, name: 'IDX Helper (Rend', command: '/A/IDX Helper (Renderer) --idx-window-id=w-1' },
      { pid: 6002, ppid: 900, name: 'python3', command: 'python3 server.py' },
    ]);
    expect(parseProcessList('', '')).toBeNull();
  });
});

function approvals(mode: string, guard: SelfKillGuard | null, held: HostSettings['approvalBypassHeld'] = []) {
  const store: Partial<HostSettings> = { approvalTimeoutSec: 30, approvalBypassHeld: held, approvalBypassAllowed: { pr1: ['self.kill', 'system:pkill'] } };
  const allowed: string[] = [];
  const svc = new ApprovalService({
    now: () => 1_000, log: () => {}, home: '/Users/me', file: null,
    settings: { get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings, set: (p) => { Object.assign(store, p); return { sandboxCleanupDays: 14, ...store } as HostSettings; } },
    session: () => ({ cwd: '/Users/me/proj', mode, projectId: 'pr1' }),
    allow: async (_s, id) => { allowed.push(id); },
    ...(guard ? { selfKill: (tool: string, input: unknown) => guard.reason(tool, input) } : {}),
  });
  return { svc, allowed };
}
const incident = { command: 'pkill -f "server.py" -0' };
const g = () => new SelfKillGuard({ list: () => procs, roots: () => roots });

describe('ApprovalService: Run without asking warns and audits, the asking modes hold', () => {
  const wired = (mode: string, guard: SelfKillGuard | null) => {
    const store: Partial<HostSettings> = { approvalTimeoutSec: 30, approvalBypassHeld: [] };
    const ran: unknown[] = [];
    const svc = new ApprovalService({
      now: () => 1_000, log: () => {}, home: '/Users/me', file: null,
      settings: { get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings, set: (p) => { Object.assign(store, p); return { sandboxCleanupDays: 14, ...store } as HostSettings; } },
      session: () => ({ cwd: '/Users/me/proj', mode, projectId: 'pr1' }),
      allow: async () => {},
      ran: (r) => { ran.push(r); },
      ...(guard ? { selfKill: (tool: string, input: unknown) => guard.reason(tool, input), selfKillWarn: (tool: string, input: unknown) => guard.assess(tool, input) } : {}),
    });
    return { svc, ran };
  };
  it('Bypass: the incident command RUNS, the person is warned, and the audit row says warned and ran', () => {
    const { svc, ran } = wired('bypass', g());
    expect(svc.bypassAllows('s1', { id: 'a', tool: 'Bash', input: incident })).toBe('noted');
    const row = svc.entries().find((e) => e.id === 'a')!;
    expect(row).toMatchObject({
      outcome: 'allowed-bypass', level: 'serious', ruleId: SELF_KILL.ruleId, sessionId: 's1', ts: 1_000, projectId: 'pr1',
      reason: 'This would close an IDX window. It matches “-0”.', selfKillWarned: { warned: true, pid: 4101 },
    });
    expect(row.summary).toContain('server.py');
    expect(row.selfKill).toBeUndefined();
    expect(svc.heldOf('a')).toBeUndefined();
    expect(ran).toHaveLength(1);
    expect(ran[0]).toMatchObject({ id: 'a', command: incident.command, notices: expect.arrayContaining([expect.objectContaining({ reason: 'This would close an IDX window. It matches “-0”.', ruleId: SELF_KILL.ruleId })]) });
  });
  it('Bypass: a literal kill of an IDX window warns; the owner’s tracker kill and a kill IDX cannot evaluate just run', () => {
    const { svc, ran } = wired('bypass', g());
    expect(svc.bypassAllows('s1', { id: 'k', tool: 'Bash', input: { command: 'kill 4101' } })).toBe('noted');
    expect(svc.entries().find((e) => e.id === 'k')).toMatchObject({ outcome: 'allowed-bypass', reason: 'This would close an IDX window.', selfKillWarned: { warned: true } });
    expect(svc.bypassAllows('s1', { id: 't', tool: 'Bash', input: { command: 'kill 6002' } })).toBe('quiet');
    expect(svc.entries().find((e) => e.id === 't')?.selfKillWarned).toBeUndefined();
    expect(ran).toHaveLength(1);
    // Cannot evaluate: no notice, a quiet audit row, not held.
    const unsure = { command: "kill $(ps -ax | awk '/x/ {print $1}')" };
    expect(svc.bypassAllows('s1', { id: 'u', tool: 'Bash', input: unsure })).not.toBe(false);
    const quiet = svc.entries().find((e) => e.id === 'u')!;
    expect(quiet).toMatchObject({ outcome: 'allowed-bypass', selfKillWarned: { warned: false } });
    expect(quiet.notices?.some((n) => n.ruleId === SELF_KILL.ruleId) ?? false).toBe(false);
    expect(ran.every((r) => JSON.stringify(r).includes('could not tell') === false)).toBe(true);
  });
  it('IDX-1729: pkill that hits IDX is ONE notice; the audit row keeps both facts', () => {
    const { svc, ran } = wired('bypass', g());
    expect(svc.bypassAllows('s1', { id: 'p', tool: 'Bash', input: incident })).toBe('noted');
    const row = svc.entries().find((e) => e.id === 'p')!;
    expect(row.notices).toHaveLength(1);
    expect(row.notices![0]).toMatchObject({ ruleId: SELF_KILL.ruleId });
    expect(row.selfKillWarned).toMatchObject({ warned: true, alsoMatched: ['system:pkill'] });
    expect((ran[0] as { notices: unknown[] }).notices).toHaveLength(1);
    // A kill that does not hit IDX keeps its own held-list notice.
    expect(svc.bypassAllows('s1', { id: 'q', tool: 'Bash', input: { command: 'pkill -f my-server' } })).toBe('noted');
    expect(svc.entries().find((e) => e.id === 'q')!.notices).toEqual([expect.objectContaining({ key: 'system:pkill' })]);
  });
  it('IDX-1729: Claude reports a kill it ran through ranInBypass and an unsure one through selfKillUnsure, same rows as the other CLIs', () => {
    const { svc } = wired('bypass', g());
    svc.ranInBypass('s1', { id: 'c1', tool: 'Bash', input: incident, notices: [{ category: 'system', key: SELF_KILL.ruleId, reason: 'This would close an IDX window.', ruleId: SELF_KILL.ruleId }] });
    expect(svc.entries().find((e) => e.id === 'c1')).toMatchObject({ outcome: 'allowed-bypass', selfKillWarned: { warned: true } });
    svc.selfKillUnsure('s1', { id: 'c2', tool: 'Bash', input: { command: "kill $(ps -ax | awk '/x/ {print $1}')" } });
    const quiet = svc.entries().find((e) => e.id === 'c2')!;
    expect(quiet).toMatchObject({ outcome: 'allowed-bypass', ruleId: SELF_KILL.ruleId, selfKillWarned: { warned: false }, projectId: 'pr1' });
    expect(quiet.notices).toBeUndefined();
  });
  it('IDX-1726: the audit row is on disk and the notice already handed over at the moment the allow is returned', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idx-1726-')), 'approvals.jsonl');
    const ran: unknown[] = [];
    const svc = new ApprovalService({
      now: () => 1_000, log: () => {}, home: '/Users/me', file,
      settings: { get: () => ({ sandboxCleanupDays: 14, approvalBypassHeld: [] }) as HostSettings, set: () => ({}) as HostSettings },
      session: () => ({ cwd: '/Users/me/proj', mode: 'bypass', projectId: 'pr1' }),
      allow: async () => {}, ran: (r) => { ran.push(r); },
      selfKillWarn: (tool, input) => g().assess(tool, input),
    });
    const answer = svc.bypassAllows('s1', { id: 'w', tool: 'Bash', input: incident });
    // Read straight after the answer, before anything else runs: a kill that takes the host down cannot lose the record.
    const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string; outcome: string; selfKillWarned?: { warned: boolean } });
    expect(answer).toBe('noted');
    expect(rows.find((r) => r.id === 'w')).toMatchObject({ outcome: 'allowed-bypass', selfKillWarned: { warned: true } });
    expect(ran).toHaveLength(1);
  });
  it('Ask: the same incident and the same unsure command are still held with a serious card', () => {
    const { svc, ran } = wired('ask', g());
    expect(svc.riskOf('s1', { tool: 'Bash', input: incident })).toMatchObject({ level: 'serious', ruleId: SELF_KILL.ruleId });
    expect(svc.plan('s1', { id: 'c', tool: 'Bash', input: incident })).toEqual({});
    expect(svc.entries().find((e) => e.id === 'c')).toMatchObject({ outcome: 'held', level: 'serious', selfKill: true });
    const unsure = { command: "kill $(ps -ax | awk '/x/ {print $1}')" };
    expect(svc.plan('s1', { id: 'c2', tool: 'Bash', input: unsure })).toEqual({});
    expect(svc.entries().find((e) => e.id === 'c2')).toMatchObject({ outcome: 'held', selfKill: true, reason: SELF_KILL.copy.unreadable });
    expect(ran).toEqual([]);
  });
  it('a card that waited on a placeholder is re-judged when the real command arrives', () => {
    const { svc } = wired('ask', g());
    svc.plan('s1', { id: 'd', tool: 'Bash', input: { command: 'pnpm test' } });
    svc.rejudge('s1', 'd', 'Bash', incident);
    expect(svc.entries().find((e) => e.id === 'd')).toMatchObject({ outcome: 'held', selfKill: true, ruleId: SELF_KILL.ruleId });
  });
  it('a failing check never holds in Bypass; it holds in Ask', () => {
    const boom = { reason: () => { throw new Error('x'); }, assess: () => { throw new Error('x'); } } as unknown as SelfKillGuard;
    const b = wired('bypass', boom);
    expect(b.svc.bypassAllows('s1', { id: 'f', tool: 'Bash', input: { command: 'ls' } })).toBe('quiet');
    expect(b.svc.entries().find((e) => e.id === 'f')).toMatchObject({ outcome: 'allowed-bypass', ruleId: SELF_KILL.ruleId, selfKillWarned: { warned: false } });
    const a = wired('ask', boom);
    expect(a.svc.riskOf('s1', { tool: 'Bash', input: { command: 'ls' } })).toMatchObject({ ruleId: SELF_KILL.ruleId });
  });
});
