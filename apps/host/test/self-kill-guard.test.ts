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
    g.reason('Bash', { command: 'kill 123' });
    g.reason('Write', { file_path: '/x' });
    expect(reads).toBe(0);
    g.reason('Bash', { command: 'pkill -f x' });
    expect(reads).toBe(1);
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

describe('ApprovalService: held in every mode', () => {
  it('Bypass with no kind held (the default) still holds it, says why, and no learned key lifts it', () => {
    const { svc } = approvals('bypass', g());
    expect(svc.bypassAllows('s1', { id: 'a', tool: 'Bash', input: incident })).toBe(false);
    expect(svc.entries().find((e) => e.id === 'a')).toMatchObject({ outcome: 'held', level: 'serious', ruleId: SELF_KILL.ruleId, selfKill: true });
    expect(svc.heldOf('a')).toEqual({ reason: 'This would close an IDX window. It matches “-0”.', label: SELF_KILL.label, key: SELF_KILL.ruleId });
  });
  it('a kill that cannot touch IDX is not held in Bypass (no new friction)', () => {
    const { svc } = approvals('bypass', g());
    expect(svc.bypassAllows('s1', { id: 'b', tool: 'Bash', input: { command: 'pkill -f my-server' } })).not.toBe(false);
    expect(svc.entries().find((e) => e.id === 'b')?.outcome).toBe('allowed-bypass');
  });
  it('Ask, Balanced and the other modes show it as a serious card that is never auto-allowed', () => {
    const { svc, allowed } = approvals('ask', g());
    expect(svc.riskOf('s1', { tool: 'Bash', input: incident })).toMatchObject({ level: 'serious', ruleId: SELF_KILL.ruleId });
    expect(svc.plan('s1', { id: 'c', tool: 'Bash', input: incident })).toEqual({});
    expect(svc.entries().find((e) => e.id === 'c')).toMatchObject({ outcome: 'held', level: 'serious', selfKill: true });
    expect(allowed).toEqual([]);
  });
  it('a card that waited on a placeholder is re-judged when the real command arrives', () => {
    const { svc } = approvals('ask', g());
    svc.plan('s1', { id: 'd', tool: 'Bash', input: { command: 'pnpm test' } });
    svc.rejudge('s1', 'd', 'Bash', incident);
    expect(svc.entries().find((e) => e.id === 'd')).toMatchObject({ outcome: 'held', selfKill: true, ruleId: SELF_KILL.ruleId });
  });
  it('a failing check holds; no check wired = today’s behaviour', () => {
    const boom = approvals('bypass', null);
    expect(boom.svc.bypassAllows('s1', { id: 'e', tool: 'Bash', input: incident })).not.toBe(false);
    const { svc } = approvals('bypass', { reason: () => { throw new Error('x'); } } as unknown as SelfKillGuard);
    expect(svc.bypassAllows('s1', { id: 'f', tool: 'Bash', input: { command: 'ls' } })).toBe(false);
    expect(svc.heldOf('f')?.reason).toBe(SELF_KILL.copy.unreadable);
  });
});
