import { describe, expect, it } from 'vitest';
import { HEALTH } from '../src/config.js';
import { explain, summarizeHealth } from '../src/log-health.js';

const NOW = Date.parse('2026-10-31T12:00:00Z');
const line = (msBefore: number, level: string, msg: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ ts: new Date(NOW - msBefore).toISOString(), level, component: 'host', msg, ...extra });
const M = 60_000;

describe('summarizeHealth (ticket 521)', () => {
  it('groups warnings and errors by message with counts, first and last seen; info and debug never appear', () => {
    const lines = [
      line(50 * M, 'warn', 'files watcher failed', { err: { message: 'EMFILE: too many open files, watch /a' } }),
      line(40 * M, 'warn', 'files watcher failed', { err: { message: 'EMFILE: too many open files, watch /b' } }),
      line(30 * M, 'warn', 'files watcher failed [×684 in 60s]', { repeats: 684, err: { message: 'EMFILE: too many open files, watch /c' } }),
      line(20 * M, 'info', 'chat budget: up to 6 live'),
      line(10 * M, 'debug', 'x'),
      line(5 * M, 'error', 'rpc handler failed', { err: { message: 'boom' } }),
      'not json', '',
    ];
    const g = summarizeHealth({ lines }, NOW, HEALTH.windows.hour);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ level: 'warn', count: 686, firstTs: NOW - 50 * M, lastTs: NOW - 30 * M });
    expect(g[0]!.explanation).toMatch(/Too many files are open/);
    expect(g[1]).toMatchObject({ level: 'error', count: 1 });
  });

  it('respects the window: the hour leaves out older lines, the day keeps them', () => {
    const lines = [line(3 * 60 * M, 'warn', 'old'), line(10 * M, 'warn', 'new')];
    expect(summarizeHealth({ lines }, NOW, HEALTH.windows.hour).map((x) => x.message)).toEqual(['new']);
    expect(summarizeHealth({ lines }, NOW, HEALTH.windows.day)).toHaveLength(2);
  });

  it('folds error records in (their own count and times) and explains known messages', () => {
    const g = summarizeHealth({ lines: [], errors: [{ id: 'a', ts: NOW - 20 * M, lastTs: NOW - 5 * M, count: 9, version: '1', component: 'host.rpc', kind: 'rpc', message: 'request timed out', context: {} }] }, NOW, HEALTH.windows.hour);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ level: 'error', count: 9, firstTs: NOW - 20 * M, lastTs: NOW - 5 * M });
    expect(g[0]!.explanation).toMatch(/too long/);
  });

  it('explain returns null for an unknown message', () => { expect(explain('something unusual')).toBeNull(); });
});
