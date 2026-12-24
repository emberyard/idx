import { describe, expect, it } from 'vitest';
import type { HostSettings } from '@idx/protocol/schemas';
import { APPROVALS } from '@idx/protocol/config';
import { ApprovalService } from '../src/approvals/approval-service.js';

/** Ticket 1928: one remembered "Always allow" never carries another held step through, and a waiting card is never dropped from memory. */
function setup(store: Partial<HostSettings>) {
  return new ApprovalService({
    now: () => 0, log: () => {}, home: '/Users/nobody', file: null,
    settings: { get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings, set: (p: Partial<HostSettings>) => Object.assign(store, p) as HostSettings },
    session: () => ({ cwd: '/Users/nobody/p', mode: 'bypass', projectId: 'pr1' }),
    allow: async () => {},
  });
}
const bash = (id: string, command: string) => ({ id, tool: 'Bash', input: { command } });

describe('approval memory (ticket 1928)', () => {
  const store = (): Partial<HostSettings> => ({ approvalBypassHeld: ['publish', 'delete-outside'], approvalBypassAllowed: { pr1: ['publish:npm publish'] } });

  it('the learned step alone runs; chained after it, another held step still asks', () => {
    const a = setup(store());
    expect(a.bypassAllows('s1', bash('a', 'npm publish'))).toBe('noted');
    expect(a.bypassAllows('s1', bash('b', 'npm publish && rm -rf ~/Documents'))).toBe(false);
    expect(a.bypassAllows('s1', bash('c', 'bash -c "npm publish; rm -rf ~/Documents"'))).toBe(false);
  });

  it('a waiting card survives many later answered entries', () => {
    const a = setup(store());
    a.bypassAllows('s1', bash('wait', 'rm -rf ~/Documents'));
    for (let i = 0; i < APPROVALS.logMax * 3; i++) a.bypassAllows('s1', bash(`q${i}`, 'npm publish'));
    expect(a.heldOf('wait')).toBeDefined();
  });
});

describe('cautious requests (ticket 1928)', () => {
  it('a focused window holds a cautious card even when the Mac is idle', () => {
    const due: (() => void)[] = [];
    const allowed: string[] = [];
    const a = new ApprovalService({
      now: () => 0, log: () => {}, home: '/Users/nobody', file: null,
      settings: { get: () => ({ approvalTimeoutSec: 5, approvalCautionWhenAway: true }) as unknown as HostSettings, set: (p: Partial<HostSettings>) => p as HostSettings },
      session: () => ({ cwd: '/Users/nobody/p', mode: 'default', projectId: 'pr1' }),
      allow: async (_s, id) => { allowed.push(id); },
      timers: { set: (fn) => due.push(fn), clear: () => {} },
    });
    a.presence({ idleMs: 600_000, locked: false, asleep: false, appFocused: true });
    a.setFocus('w', true, 's1');
    a.plan('s1', bash('c', 'some-unknown-tool --apply'));
    due.shift()!();
    expect(a.entries()[0]).toMatchObject({ level: 'caution', outcome: 'asked' });
    expect(allowed).toEqual([]);
    a.setFocus('w', false, 's1');
    due.pop()!();
    expect(allowed).toEqual(['c']);
  });
});
