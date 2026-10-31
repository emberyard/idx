import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { boardCounts, childState, ORCHESTRATION, overThreshold, quotaGate, type GateAccount } from '../src/config-orchestration.js';
import { labCap } from '../src/labs.js';
import { CHANGELOG } from '../src/changelog.js';

const a = (id: string, five?: number, seven?: number, extra: Partial<GateAccount> = {}): GateAccount => ({
  id, label: id, provider: 'claude', metered: false,
  windows: [...(five === undefined ? [] : [{ id: 'five_hour', percent: five }]), ...(seven === undefined ? [] : [{ id: 'seven_day', percent: seven }])], ...extra,
});

describe('IDX-729 orchestration rules', () => {
  it('the Labs row is Limited with the cap the table names', () => {
    const f = LABS.features.find((x) => x.id === ORCHESTRATION.labId)!;
    expect(f.name).toBe('Orchestration');
    expect(f.ships).toBe('limited');
    expect(f.limited).toMatchObject({ kind: 'cap', default: ORCHESTRATION.perMainDefault, min: 1, max: ORCHESTRATION.perMainMax });
    expect(labCap({ ...f, state: 'limited', projects: [], cap: null } as never)).toBe(4);
  });

  it('thresholds: 85% of 5 hours, 90% of 7 days, a missing figure never blocks', () => {
    expect(overThreshold(a('x', 84, 89))).toBeNull();
    expect(overThreshold(a('x', 85))).toEqual({ window: 'five_hour', percent: 85 });
    expect(overThreshold(a('x', 10, 90))).toEqual({ window: 'seven_day', percent: 90 });
    expect(overThreshold(a('x'))).toBeNull();
  });

  it('quota gate: use it, switch within the CLI, else ask; metered is only the person\'s click', () => {
    expect(quotaGate([a('x', 10)], 'x')).toEqual({ ok: true, profileId: 'x' });
    expect(quotaGate([a('x', 99), a('y', 10)], 'x')).toEqual({ ok: true, profileId: 'y', switchedFrom: 'x' });
    expect(quotaGate([a('x', 99), a('y', 99)], 'x')).toMatchObject({ ok: false, reason: 'quota', window: 'five_hour' });
    expect(quotaGate([a('x', 99), a('y', 99)], 'x', { confirmed: true })).toEqual({ ok: true, profileId: 'x' });
    expect(quotaGate([a('x', 99), a('m', 0, 0, { metered: true })], 'x')).toMatchObject({ ok: false, reason: 'quota' });
    expect(quotaGate([a('m', 0, 0, { metered: true })], 'm')).toMatchObject({ ok: false, reason: 'metered' });
    expect(quotaGate([a('m', 0, 0, { metered: true })], 'm', { allowMetered: true })).toEqual({ ok: true, profileId: 'm' });
    expect(quotaGate([], 'unknown')).toEqual({ ok: true, profileId: 'unknown' });
  });

  it('child state and counts', () => {
    const base = { queued: false, stopped: false, finished: null, status: 'working', lastEventAt: 0, now: 1000 } as const;
    expect(childState(base)).toBe('working');
    expect(childState({ ...base, now: ORCHESTRATION.stuckMs })).toBe('stuck');
    expect(childState({ ...base, status: 'needs_you', now: ORCHESTRATION.stuckMs * 2 })).toBe('needs_you');
    expect(childState({ ...base, queued: true })).toBe('queued');
    expect(childState({ ...base, finished: 'failed' })).toBe('failed');
    expect(childState({ ...base, stopped: true, finished: 'done' })).toBe('stopped');
    expect(boardCounts(['working', 'stuck', 'needs_you', 'queued', 'done'])).toEqual({ running: 2, needsYou: 1, queued: 1, stuck: 1 });
    expect(ORCHESTRATION.copy.summary(2, 1, 0)).toBe('2 running · 1 needs you');
    expect(ORCHESTRATION.copy.summary(0, 0, 0)).toBe('All quiet');
  });

  it('the changelog names the switch in the 0.1.60 entry', () => {
    const e = CHANGELOG.filter((x) => x.version === '0.1.60');
    expect(e).toHaveLength(1);
    expect(e[0]!.switches).toContain('Orchestration');
  });
});
