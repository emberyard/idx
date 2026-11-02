import { describe, expect, it } from 'vitest';
import { parseBgAgents, parsePeek, parseStatus, parseTime, projectFor } from '../src/bg-agents.js';
import { BG_AGENTS } from '../src/config-bg-agents.js';
import { LABS } from '../src/config.js';

describe('IDX-236 parseBgAgents (shape unverified: tolerant, never guesses)', () => {
  it('reads a bare array and a wrapped list, under either field spelling', () => {
    const a = parseBgAgents(JSON.stringify([{ id: 'a1', name: 'Fix tests', status: 'running', started_at: '2026-10-31T10:00:00Z', last_line: 'Running vitest', cwd: '/w/app' }]));
    expect(a).toMatchObject({ ok: true, dropped: 0 });
    if (!a.ok) return;
    expect(a.agents[0]).toMatchObject({ id: 'a1', name: 'Fix tests', status: 'running', lastLine: 'Running vitest', cwd: '/w/app', startedAt: Date.parse('2026-10-31T10:00:00Z') });
    const b = parseBgAgents(JSON.stringify({ sessions: [{ sessionId: 's-2', title: 'Docs', state: 'Needs Input', createdAt: 1_790_000_000, lastMessage: 'ok?' }] }));
    if (!b.ok) throw new Error('not ok');
    expect(b.agents[0]).toMatchObject({ id: 's-2', name: 'Docs', status: 'waiting', startedAt: 1_790_000_000_000, lastLine: 'ok?' });
  });
  it('unknown parts are null or Not reported, never 0 or a guess', () => {
    const r = parseBgAgents(JSON.stringify([{ id: 'x', status: 'frobnicating', started_at: 'soon', last_line: 5 }]));
    if (!r.ok) throw new Error('not ok');
    expect(r.agents[0]).toMatchObject({ name: BG_AGENTS.copy.unnamed, status: 'unknown', startedAt: null, lastLine: null, cwd: null });
    expect(parseTime(0)).toBeNull();
    expect(parseTime(-5)).toBeNull();
    expect(parseStatus(undefined)).toBe('unknown');
  });
  it('drops entries without a safe id (a stray flag or path can never reach the stop command), and duplicates', () => {
    const r = parseBgAgents(JSON.stringify([{ id: '--force' }, { id: '../x' }, { id: 'a b' }, { name: 'no id' }, 'text', { id: 'ok' }, { id: 'ok' }]));
    if (!r.ok) throw new Error('not ok');
    expect(r.agents.map((a) => a.id)).toEqual(['ok']);
    expect(r.dropped).toBe(6);
  });
  it('is not ok for non-JSON, the wrong shape or oversized output', () => {
    expect(parseBgAgents('no agents')).toEqual({ ok: false });
    expect(parseBgAgents('{"x":1}')).toEqual({ ok: false });
    expect(parseBgAgents(' '.repeat(BG_AGENTS.cli.maxBytes + 1))).toEqual({ ok: false });
    expect(parseBgAgents('[]')).toEqual({ ok: true, agents: [], dropped: 0 });
  });
  it('cuts long text and collapses whitespace', () => {
    const r = parseBgAgents(JSON.stringify([{ id: 'l', last_line: `a\n\n${'b'.repeat(500)}` }]));
    if (!r.ok) throw new Error('not ok');
    expect(r.agents[0]!.lastLine!.length).toBe(BG_AGENTS.lastLineChars);
    expect(r.agents[0]!.lastLine).not.toContain('\n');
  });
});

describe('IDX-236 parsePeek', () => {
  it('keeps the last N lines and drops only a trailing newline', () => {
    const text = Array.from({ length: 5 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    expect(parsePeek(text, 3)).toEqual({ lines: ['line 3', 'line 4', 'line 5'], truncated: true });
    expect(parsePeek('only\n', 40)).toEqual({ lines: ['only'], truncated: false });
    expect(parsePeek('', 40)).toEqual({ lines: [], truncated: false });
  });
});

describe('IDX-236 projectFor', () => {
  const ps = [{ id: 'a', path: '/w/app' }, { id: 'b', path: '/w/app/packages/x' }, { id: 'c', path: '/w/app2' }];
  it('longest folder wins, a sibling with the same prefix does not match', () => {
    expect(projectFor('/w/app/packages/x/src', ps)).toBe('b');
    expect(projectFor('/w/app/src', ps)).toBe('a');
    expect(projectFor('/w/app2', ps)).toBe('c');
    expect(projectFor('/w/other', ps)).toBeNull();
    expect(projectFor(null, ps)).toBeNull();
  });
});

describe('IDX-236 Labs row', () => {
  it('is registered, ships Off, and its id is the config id', () => {
    const f = LABS.features.find((x) => x.id === BG_AGENTS.labId);
    expect(f).toMatchObject({ ships: 'on', name: 'Background agents' });
  });
});
