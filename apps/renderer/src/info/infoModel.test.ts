import { describe, expect, it } from 'vitest';
import type { ContextMap } from '../host/rpc';
import { barSegments, contextBuckets, contextView, estimatedContext, projectRelative, usedInChat } from './infoModel';

const map = (over: Partial<ContextMap> = {}): ContextMap => ({
  sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: 1, usedTokens: 186_100, maxTokens: 1_000_000,
  slices: [
    { key: 'system', tokens: 11_000 }, { key: 'tools', tokens: 18_300 }, { key: 'mcp', tokens: 18_400, items: [{ name: 'search', tokens: 9_000 }, { name: 'fetch', tokens: 4_000 }], more: 939 },
    { key: 'skills', tokens: 9_900 }, { key: 'agents', tokens: 3_300, items: [{ name: 'reviewer', tokens: 3_300 }], more: 11 },
    { key: 'rules', tokens: 25_000, items: [{ name: '/p/CLAUDE.md', tokens: 25_000 }] }, { key: 'messages', tokens: 91_000 },
    { key: 'buffer', tokens: 33_000 }, { key: 'free', tokens: 780_900 },
  ],
  deferredTokens: 758_900,
  ...over,
});

describe('contextView', () => {
  it('a full breakdown: used share, rows largest first with shares of the window, reserve after', () => {
    const v = contextView(map(), null, 'breakdown');
    expect(v.level).toBe('breakdown');
    expect(v.usedShare).toBe('19%');
    expect(v.rows.map((r) => r.slice)).toEqual(['messages', 'rules', 'mcp', 'tools', 'system', 'skills', 'agents']);
    expect(v.rows[0]).toMatchObject({ label: 'Messages', share: '9.1%', tone: 'chart-1' });
    expect(v.rows.find((r) => r.slice === 'agents')?.share).toBe('0.3%');
    expect(v.reserve.map((r) => [r.slice, r.share])).toEqual([['buffer', '3.3%'], ['free', '78%']]);
    expect(v.deferredTokens).toBe(758_900);
  });

  it('counts the openable groups including the rows beyond the list', () => {
    const v = contextView(map(), null, 'breakdown');
    expect(v.groups.map((g) => [g.slice, g.count])).toEqual([['mcp', 941], ['rules', 1], ['agents', 12]]);
  });

  it('the bar draws used rows and the reserve, never the free space, and never more than the window', () => {
    const segs = barSegments(contextView(map(), null, 'breakdown'));
    expect(segs.some((s) => s.tone === 'free')).toBe(false);
    const total = segs.reduce((n, s) => n + s.percent, 0);
    expect(total).toBeCloseTo(20.99, 1);
    expect(total).toBeLessThanOrEqual(100);
  });

  it('a CLI that reports only the total shows the total and no rows', () => {
    const v = contextView(null, { usedTokens: 48_000, maxTokens: 272_000 }, 'total');
    expect(v).toMatchObject({ level: 'total', used: 48_000, max: 272_000, usedShare: '18%' });
    expect(v.rows).toEqual([]);
    expect(barSegments(v)).toHaveLength(1);
  });

  it('a total-only CLI before its first reply has no numbers (never zero)', () => {
    const v = contextView(null, null, 'total');
    expect(v.level).toBe('total');
    expect(v.used).toBeUndefined();
    expect(barSegments(v)).toEqual([]);
  });

  it('a CLI that reports no breakdown still shows the total the ring shows', () => {
    const v = contextView(null, { usedTokens: 50_000, maxTokens: 1_000_000 }, 'none');
    expect(v).toMatchObject({ level: 'total', used: 50_000, max: 1_000_000, usedShare: '5.0%', rows: [] });
  });

  it('nothing known at all stays none', () => {
    expect(contextView(null, null, 'none')).toMatchObject({ level: 'none', rows: [] });
  });

  it('a breakdown CLI that is not running waits, keeping the last total it reported', () => {
    const v = contextView(map({ waiting: true, slices: [] }), { usedTokens: 50_000, maxTokens: 200_000 }, 'breakdown');
    expect(v).toMatchObject({ level: 'waiting', usedShare: '25%' });
  });

  it('shares: under 0.1% says so, a whole window is 100%', () => {
    const v = contextView(map({ slices: [{ key: 'messages', tokens: 50 }, { key: 'free', tokens: 999_950 }], usedTokens: 50 }), null, 'breakdown');
    expect(v.rows[0]?.share).toBe('<0.1%');
    const full = contextView(map({ slices: [{ key: 'messages', tokens: 1_000_000 }], usedTokens: 1_000_000 }), null, 'breakdown');
    expect(full.usedShare).toBe('100%');
  });

  it('no max from the CLI: the window is the sum of the slices', () => {
    const v = contextView(map({ maxTokens: undefined, usedTokens: undefined, slices: [{ key: 'messages', tokens: 25 }, { key: 'free', tokens: 75 }] }), null, 'breakdown');
    expect(v).toMatchObject({ max: 100, used: 25, usedShare: '25%' });
  });
});

describe('usedInChat', () => {
  const call = (name: string, input: unknown = {}, isError = false) => ({ id: Math.random().toString(36), name, input, output: '', isError });
  it('counts tools, tool servers with their tools, instruction files and helpers', () => {
    const u = usedInChat([
      call('Read', { file_path: '/p/CLAUDE.md' }), call('Read', { file_path: '/p/src/a.ts' }), call('Read', { file_path: '/p/.claude/rules/style.md' }),
      call('Bash'), call('Bash', {}, true), call('Edit'),
      call('mcp__github__search_issues'), call('mcp__github__search_issues'), call('mcp__github__get_pr', {}, true), call('mcp__linear__list'),
      call('Agent', { subagent_type: 'Explore' }), call('Task', { subagent_type: 'Explore' }),
    ]);
    expect(u.tools.map((t) => [t.name, t.count, t.failed])).toEqual([['Read', 3, 0], ['Bash', 2, 1], ['Agent', 1, 0], ['Edit', 1, 0], ['Task', 1, 0]]);
    expect(u.servers.map((s) => [s.name, s.count, s.failed])).toEqual([['github', 3, 1], ['linear', 1, 0]]);
    expect(u.servers[0]?.tools.map((t) => [t.name, t.count])).toEqual([['search_issues', 2], ['get_pr', 1]]);
    expect(u.files.map((f) => f.name)).toEqual(['/p/.claude/rules/style.md', '/p/CLAUDE.md']);
    expect(u.agents).toEqual([{ name: 'Explore', count: 2, failed: 0 }]);
  });
  it('an empty chat used nothing', () => {
    expect(usedInChat([])).toEqual({ tools: [], servers: [], files: [], agents: [] });
  });
});

describe('projectRelative', () => {
  it('cuts the project folder, keeps outside paths whole', () => {
    expect(projectRelative('/p/src/a.ts', '/p')).toBe('src/a.ts');
    expect(projectRelative('/other/a.ts', '/p')).toBe('/other/a.ts');
  });
});

describe('estimatedContext', () => {
  const text = (role: 'user' | 'assistant', t: string) => ({ role, parts: [{ type: 'text' as const, text: t }] });
  const total = (used: number) => contextView(null, { usedTokens: used, maxTokens: 1_000_000 }, 'none');
  const sum = (v: ReturnType<typeof contextView>) => (v.estimate ?? []).reduce((n, e) => n + e.tokens, 0);

  it('total only: no messages known means no parts', () => {
    expect(estimatedContext(total(50_000), [])).toBeNull();
    expect(estimatedContext(contextView(null, null, 'none'), [text('user', 'hi')])).toBeNull();
  });

  it('the estimated parts sum to the total, with the rest as everything else', () => {
    const msgs = [text('user', 'x'.repeat(4000)), text('assistant', 'y'.repeat(8000)), { role: 'assistant' as const, parts: [
      { type: 'tool_use' as const, id: 'a', name: 'read_file', input: { path: '/p/GEMINI.md' } },
      { type: 'tool_result' as const, id: 'a', output: 'z'.repeat(2000), isError: false },
      { type: 'tool_use' as const, id: 'b', name: 'run', input: {} },
      { type: 'tool_result' as const, id: 'b', output: 'w'.repeat(400), isError: false },
    ] }];
    const v = estimatedContext(total(50_000), msgs)!;
    expect(v.level).toBe('estimate');
    expect(sum(v)).toBe(50_000);
    const by = Object.fromEntries(v.estimate!.map((e) => [e.id, e.tokens]));
    expect(by.yours).toBe(1000);
    expect(by.replies).toBe(2000);
    expect(by.memory).toBe(500);
    expect(by.other).toBeGreaterThan(40_000);
    const b = contextBuckets(v);
    expect(b.at(-1)).toMatchObject({ id: 'free', tokens: 950_000 });
    expect(b.filter((x) => x.id !== 'free').reduce((n, x) => n + x.tokens, 0)).toBe(50_000);
  });

  it('parts larger than the total are scaled down to fit, never past it', () => {
    const v = estimatedContext(total(1_000), [text('user', 'x'.repeat(40_000)), text('assistant', 'y'.repeat(40_000))])!;
    expect(sum(v)).toBe(1_000);
    expect(v.estimate!.some((e) => e.id === 'other')).toBe(false);
  });

  it('a reported breakdown is untouched', () => {
    const reported = contextView(map(), null, 'breakdown');
    expect(estimatedContext(reported, [text('user', 'hello')])).toBeNull();
    expect(reported.level).toBe('breakdown');
  });
});
