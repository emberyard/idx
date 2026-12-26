import { describe, expect, it } from 'vitest';
import { isLogName, logLabel, logRowsText, parseLogText } from '../src/log-view.js';

describe('IDX-1419 log view', () => {
  it('turns JSON lines into time, level, component, message and the rest; plain lines stay as they are', () => {
    const now = Date.parse('2026-11-25T10:00:00Z');
    const ts = new Date(now - 60_000).toISOString();
    const text = [
      JSON.stringify({ ts, level: 'warn', component: 'host', msg: 'slow call', method: 'session.list', ms: 900 }),
      'raw stderr line',
      '{not json',
      '',
    ].join('\n');
    const rows = parseLogText(text, 100, now);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ level: 'warn', component: 'host', message: 'slow call', extra: 'method=session.list ms=900' });
    expect(rows[0]!.time).toMatch(/^\d\d:\d\d:\d\d$/);
    expect(rows[1]).toEqual({ message: 'raw stderr line' });
    expect(rows[2]).toEqual({ message: '{not json' });
    expect(logRowsText(rows)).toContain('slow call');
  });
  it('keeps only the newest lines, oldest first', () => {
    const rows = parseLogText(['a', 'b', 'c', 'd'].join('\n'), 2);
    expect(rows.map((r: { message: string }) => r.message)).toEqual(['c', 'd']);
  });
  it('names the known logs in words and refuses paths', () => {
    expect(logLabel('main.jsonl')).toBe('App');
    expect(logLabel('host.jsonl.1')).toBe('IDX in the background (older, 1)');
    expect(logLabel('other.log')).toBe('other.log');
    expect(isLogName('host.jsonl')).toBe(true);
    for (const bad of ['../idx.db', '/etc/passwd', '.hidden', 'a/b.log', 'x..log']) expect(isLogName(bad), bad).toBe(false);
  });
});
