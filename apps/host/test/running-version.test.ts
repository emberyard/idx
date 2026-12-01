import { describe, expect, it } from 'vitest';
import { runningVersionState, trailAfterRead, type VersionTrail } from '../src/agent-updates/running-version.js';

const read = (t: VersionTrail | undefined, v: string, at: number): VersionTrail => trailAfterRead(t, v, at);

describe('running chat CLI version (IDX-1567)', () => {
  it('knows nothing without a read or without a recorded start', () => {
    expect(runningVersionState(undefined, { version: '1.0.0', at: 5 })).toEqual({ started: null, newer: null });
    expect(runningVersionState(read(undefined, '1.0.0', 1), undefined)).toEqual({ started: null, newer: null });
  });

  it('same version: no newer', () => {
    const t = read(read(undefined, '1.0.0', 1), '1.0.0', 50);
    expect(runningVersionState(t, { version: '1.0.0', at: 10 })).toEqual({ started: '1.0.0', newer: null });
  });

  it('a chat started before the version moved is on the older one', () => {
    let t = read(undefined, '1.0.0', 100);
    t = read(t, '1.0.0', 200); // last read that still showed 1.0.0
    t = read(t, '1.1.0', 300);
    expect(runningVersionState(t, { version: '1.0.0', at: 150 })).toEqual({ started: '1.0.0', newer: '1.1.0' });
  });

  it('a chat started after the last old read and before the new read is unknown, never a guess', () => {
    let t = read(undefined, '1.0.0', 100);
    t = read(t, '1.1.0', 300);
    expect(runningVersionState(t, { version: '1.0.0', at: 250 })).toEqual({ started: null, newer: null });
  });

  it('a chat started on the new version has nothing newer', () => {
    let t = read(undefined, '1.0.0', 100);
    t = read(t, '1.1.0', 300);
    expect(runningVersionState(t, { version: '1.1.0', at: 400 })).toEqual({ started: '1.1.0', newer: null });
  });

  it('a downgrade is not "newer installed"', () => {
    let t = read(undefined, '1.2.0', 100);
    t = read(t, '1.2.0', 150);
    t = read(t, '1.1.0', 300);
    expect(runningVersionState(t, { version: '1.2.0', at: 120 })).toEqual({ started: '1.2.0', newer: null });
  });
});

describe('Running now carries the started version (IDX-1567)', () => {
  it('adds startedVersion for a chat process that has one, and leaves it out otherwise', async () => {
    const { runningProcesses } = await import('../src/proc/running.js');
    const out = await runningProcesses({
      chat: () => ({ title: 't' }), live: () => [{ id: 's1', idleMs: 0 }, { id: 's2', idleMs: 0 }],
      startedVersion: (id) => (id === 's1' ? '2.1.300' : undefined), idleStopMs: () => 0, maxLive: () => 4,
      ps: async () => [{ pid: 10, pgid: 10, rssKb: 1 }, { pid: 11, pgid: 11, rssKb: 1 }] as never,
      list: () => [{ pid: 10, kind: 'claude', file: 'x', startedAt: 1, sessionId: 's1' }, { pid: 11, kind: 'claude', file: 'x', startedAt: 1, sessionId: 's2' }] as never,
    });
    expect(out.processes.find((p) => p.sessionId === 's1')?.startedVersion).toBe('2.1.300');
    expect(out.processes.find((p) => p.sessionId === 's2')).not.toHaveProperty('startedVersion');
  });
});
