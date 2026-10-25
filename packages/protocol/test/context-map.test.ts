import { describe, expect, it } from 'vitest';
import { CLI_FEATURES, CONTEXT_MAP } from '../src/config.js';
import { claudeContextMap } from '../src/context-map.js';
import { ContextMap } from '../src/schemas/entities.js';

/** The shape of the SDK's getContextUsage({ detail: 'full' }) answer (sdk.d.ts 0.3.302), trimmed to what IDX reads. */
const usage = () => ({
  categories: [
    { name: 'System prompt', tokens: 3200, color: 'x', kind: 'used' },
    { name: 'System tools', tokens: 11800, color: 'x', kind: 'used' },
    { name: 'MCP tools', tokens: 5100, color: 'x', kind: 'used' },
    { name: 'Custom agents', tokens: 900, color: 'x', kind: 'used' },
    { name: 'Memory files', tokens: 2600, color: 'x', kind: 'used' },
    { name: 'Skills', tokens: 700, color: 'x', kind: 'used' },
    { name: 'Messages', tokens: 20400, color: 'x', kind: 'used' },
    { name: 'System tools (deferred)', tokens: 9000, color: 'x', kind: 'deferred' },
    { name: 'Free space', tokens: 120000, color: 'x', kind: 'free' },
    { name: 'Autocompact buffer', tokens: 33000, color: 'x', kind: 'buffer' },
  ],
  totalTokens: 44700, maxTokens: 200000, rawMaxTokens: 200000, percentage: 22.3, model: 'claude-sonnet-x',
  memoryFiles: [{ path: '/p/CLAUDE.md', type: 'Project', tokens: 2000 }, { path: '/h/CLAUDE.md', type: 'User', tokens: 600 }],
  mcpTools: [{ name: 'a', serverName: 'github', tokens: 3000 }, { name: 'b', serverName: 'github', tokens: 1000 }, { name: 'c', serverName: 'figma', tokens: 1100, isLoaded: true }, { name: 'd', serverName: 'late', tokens: 999, isLoaded: false }],
  agents: [{ agentType: 'Explore', source: 'built-in', tokens: 900 }],
});

describe('IDX-537: Claude /context as a ContextMap', () => {
  it('maps every category to a slice in drawing order, keeps deferred out of the window, and validates against the schema', () => {
    const m = claudeContextMap(usage(), 's1', 1000)!;
    expect(ContextMap.parse(m)).toEqual(m);
    expect(m.slices.map((s) => s.key)).toEqual(['system', 'tools', 'mcp', 'skills', 'agents', 'rules', 'messages', 'buffer', 'free']);
    expect(m.slices.find((s) => s.key === 'tools')!.tokens).toBe(11800);
    expect(m.deferredTokens).toBe(9000);
    expect(m).toMatchObject({ cli: 'claude', level: 'breakdown', usedTokens: 44700, maxTokens: 200000, model: 'claude-sonnet-x', takenAt: 1000 });
  });
  it('lists MCP tokens per server (largest first, not-loaded tools left out) and rule files by path', () => {
    const m = claudeContextMap(usage(), 's1', 0)!;
    expect(m.slices.find((s) => s.key === 'mcp')!.items).toEqual([{ name: 'github', tokens: 4000 }, { name: 'figma', tokens: 1100 }]);
    expect(m.slices.find((s) => s.key === 'rules')!.items).toEqual([{ name: '/p/CLAUDE.md', tokens: 2000 }, { name: '/h/CLAUDE.md', tokens: 600 }]);
  });
  it('the row kind decides free and buffer, whatever the English name says; an unknown used row keeps the CLI\'s own name under other', () => {
    const u = usage();
    u.categories = [{ name: 'Libre', tokens: 5, color: 'x', kind: 'free' }, { name: 'Tampon', tokens: 6, color: 'x', kind: 'buffer' }, { name: 'Plugin docs', tokens: 7, color: 'x', kind: 'used' }, { name: 'Plugin docs', tokens: 3, color: 'x', kind: 'used' }];
    const m = claudeContextMap(u, 's1', 0)!;
    expect(m.slices).toEqual([{ key: 'other', label: 'Plugin docs', tokens: 10 }, { key: 'buffer', tokens: 6 }, { key: 'free', tokens: 5 }]);
  });
  it('more rows than itemsMax are counted, not listed', () => {
    const u = usage();
    u.memoryFiles = Array.from({ length: CONTEXT_MAP.itemsMax + 3 }, (_, i) => ({ path: `/f${i}`, type: 'Project', tokens: 100 + i }));
    const rules = claudeContextMap(u, 's1', 0)!.slices.find((s) => s.key === 'rules')!;
    expect(rules.items).toHaveLength(CONTEXT_MAP.itemsMax);
    expect(rules.more).toBe(3);
  });
  it('a wrong shape is null, never a half-filled map', () => {
    for (const bad of [null, undefined, {}, { ...usage(), categories: 'x' }, { ...usage(), totalTokens: 'a' }, { ...usage(), maxTokens: NaN },
      { ...usage(), categories: [{ name: 'Messages', tokens: 1 }] }, { ...usage(), categories: [{ name: 'Messages', tokens: -1, kind: 'used' }] }]) {
      expect(claudeContextMap(bad, 's1', 0)).toBeNull();
    }
  });
});

describe('IDX-537: CONTEXT_MAP covers every CLI honestly', () => {
  it('has one row per CLI, and a CLI whose driver reports a context reading is never `none`', () => {
    expect(Object.keys(CONTEXT_MAP.cli).sort()).toEqual([...CLI_FEATURES.clis].sort());
    for (const cli of CLI_FEATURES.contextFrom) expect(CONTEXT_MAP.cli[cli].level, cli).not.toBe('none');
    for (const cli of CLI_FEATURES.clis) if (!(CLI_FEATURES.contextFrom as readonly string[]).includes(cli)) expect(CONTEXT_MAP.cli[cli].level, cli).toBe('none');
  });
  it('only Claude claims a breakdown, and Grok claims nothing past the total until /context output is captured', () => {
    expect(CONTEXT_MAP.cli.claude.level).toBe('breakdown');
    expect(CONTEXT_MAP.cli.grok.level).toBe('total');
    expect(Object.entries(CONTEXT_MAP.cli).filter(([, v]) => v.level === 'breakdown').map(([k]) => k)).toEqual(['claude']);
  });
  it('every slice in the drawing order has a label, and every Claude name maps to a labelled slice', () => {
    for (const k of CONTEXT_MAP.order) expect(CONTEXT_MAP.labels[k], k).toBeTruthy();
    for (const v of Object.values(CONTEXT_MAP.claudeNames)) expect(CONTEXT_MAP.order).toContain(v);
  });
});
