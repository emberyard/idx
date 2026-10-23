import { describe, expect, it } from 'vitest';
import { CLAUDE_SESSION_POLL, FILES, GEMINI, TERMINAL } from '../src/config.js';
import { events } from '../src/schemas/events.js';
import { methods } from '../src/schemas/methods.js';

/** Every subsystem-E method and event round-trips through the ONE set of protocol schemas the RPC server validates. */
const roundTrip = (schema: { parse(v: unknown): unknown }, v: unknown): unknown => schema.parse(JSON.parse(JSON.stringify(schema.parse(v))));

const E_METHODS = {
  'terminal.open': {
    params: { terminalId: 't1', projectId: '11111111-1111-4111-8111-111111111111', cwd: '/tmp', cols: 100, rows: 30, profileId: 'personal', launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } },
    result: { terminalId: 't1', replay: '\x1b[32mhi\x1b[0m', replayEnd: 11, cols: 100, rows: 30, reattached: true },
  },
  'terminal.write': { params: { terminalId: 't1', data: 'ls\r' }, result: { ok: true } },
  'terminal.resize': { params: { terminalId: 't1', cols: 90, rows: 20 }, result: { ok: true } },
  'terminal.close': { params: { terminalId: 't1' }, result: { ok: true } },
  'files.tree': {
    params: { root: '/r', dir: 'src', depth: 2 },
    result: { root: '/r', dir: 'src', entries: [{ path: 'src/a.ts', name: 'a.ts', kind: 'file', size: 1, mtimeMs: 2 }], truncated: false },
  },
  'files.watchDirs': { params: { root: '/r', owner: 'v1', dirs: ['src', 'src/a'] }, result: { watching: true, watched: 3, budget: 200, fallback: 'budget' } },
  'files.read': { params: { root: '/r', path: 'a.md', as: 'base64' }, result: { path: 'a.md', size: 4, kind: 'text', encoding: 'base64', content: 'IyBoaQ==' } },
  'files.watch': { params: { root: '/r', on: true }, result: { watching: true } },
  'files.reveal': { params: { path: '/r/a.md', app: 'cursor' }, result: { ok: true } },
  'profile.list': {
    params: {},
    result: [{ id: 'personal', label: 'Personal', provider: 'claude', env: {} }, { id: 'gemini', label: 'Gemini', provider: 'gemini', env: { GEMINI_API_KEY: '••••' }, model: 'alias' }],
  },
} as const;

const E_EVENTS = {
  'terminal.data': { terminalId: 't1', offset: 3, data: 'abc' },
  'terminal.exit': { terminalId: 't1', exitCode: 2 },
  'terminal.resized': { terminalId: 't1', cols: 100, rows: 30 },
  'terminal.claudeSession': { terminalId: 't1', providerSessionId: '81ac8133-50a6-46ee-8cb7-9ee120db94ad' },
  'files.changed': { root: '/r', changes: [{ type: 'add', path: 'a.txt' }] },
} as const;

describe('subsystem E wire', () => {
  it('round-trips every E method params and result', () => {
    for (const [name, v] of Object.entries(E_METHODS)) {
      const spec = methods[name as keyof typeof methods];
      expect(roundTrip(spec.params, v.params), `${name} params`).toBeTruthy();
      expect(roundTrip(spec.result, v.result), `${name} result`).toEqual(v.result);
    }
  });
  it('round-trips every E event', () => {
    for (const [name, v] of Object.entries(E_EVENTS)) expect(roundTrip(events[name as keyof typeof events], v), name).toEqual(v);
    expect(events['files.changed'].parse({ root: '/r', changes: [], error: 'EACCES: locked' }).error).toMatch(/EACCES/);
    expect(events['files.changed'].parse({ root: '/r', changes: [], fallback: 'emfile' }).fallback).toBe('emfile');
    expect(events['files.changed'].safeParse({ root: '/r', changes: [], fallback: 'nope' }).success).toBe(false);
    expect(methods['files.tree'].result.parse({ root: '/r', dir: '', entries: [], truncated: true, limit: 'time' }).limit).toBe('time');
    expect(methods['files.watch'].params.parse({ root: '/r', on: false, owner: 'v1' }).owner).toBe('v1');
  });
  it('applies files defaults and rejects unsafe or degenerate input', () => {
    expect(methods['files.tree'].params.parse({ root: '/r' })).toEqual({ root: '/r', dir: '', depth: 1 });
    expect(methods['files.read'].params.parse({ root: '/r', path: 'a' }).as).toBe('text');
    expect(methods['terminal.open'].params.safeParse({ projectId: '11111111-1111-4111-8111-111111111111', cwd: '/', cols: 0, rows: 1 }).success).toBe(false);
    expect(methods['terminal.open'].params.safeParse({ projectId: '11111111-1111-4111-8111-111111111111', cwd: '/', cols: 1, rows: 1, launch: { type: 'claude', resumeId: 'x; rm -rf ~' } }).success).toBe(false);
    expect(events['terminal.data'].safeParse({ terminalId: 't', data: 'x' }).success).toBe(false);
    expect(methods['terminal.resize'].params.safeParse({ terminalId: 't', cols: 2000, rows: 1000 }).success).toBe(true);
    expect(methods['terminal.resize'].params.safeParse({ terminalId: 't', cols: 2001, rows: 10 }).success).toBe(false);
    expect(methods['terminal.resize'].params.safeParse({ terminalId: 't', cols: 10, rows: 1001 }).success).toBe(false);
    expect(events['terminal.exit'].parse({ terminalId: 't', exitCode: null, closed: true }).closed).toBe(true);
  });
  it('pins subsystem E constants', () => {
    expect(TERMINAL.scrollbackLines).toBe(5000);
    expect(TERMINAL.flushMs).toBe(16);
    expect(CLAUDE_SESSION_POLL.maxAttempts).toBe(15);
    expect(FILES.readMaxBytes).toBe(2 * 1024 * 1024);
    expect(GEMINI.agyLastConversations).toBe('.gemini/antigravity-cli/cache/last_conversations.json');
  });
});
