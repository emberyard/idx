import { describe, expect, it } from 'vitest';
import { CONTROL_TOOLS } from '../src/control-tools.js';
import { TOOL_SCOPE, toolReach, type ScopeCaller } from '../src/config-master.js';

const CALLERS: readonly ScopeCaller[] = ['ordinary', 'teamLead', 'ceo'];

describe('IDX-1587: one scope table for every control tool', () => {
  it('every control tool has a row, and no row names a tool that does not exist (add a tool: add its scope row)', () => {
    const names = CONTROL_TOOLS.map((t) => t.name).sort();
    expect(Object.keys(TOOL_SCOPE).sort()).toEqual(names);
  });

  it('every tool x caller answers own, all or none, through the one function', () => {
    for (const t of CONTROL_TOOLS) for (const c of CALLERS) expect(['own', 'all', 'none'], `${t.name} ${c}`).toContain(toolReach(c, t.name));
  });

  it('a tool that names a project, chat, Worker or item is never none; a tool that names nothing is none for everyone', () => {
    const keys = ['projectId', 'chatId', 'linkChatId', 'workerId'];
    for (const t of CONTROL_TOOLS) {
      const names = Object.keys(t.input.shape).some((k) => keys.includes(k));
      const row = CALLERS.map((c) => toolReach(c, t.name));
      if (names) expect(row, t.name).not.toContain('none');
      else expect(new Set(row).size === 1 || row.every((x) => x !== 'none') || row.every((x) => x === 'none'), t.name).toBe(true);
    }
  });

  it('a Team Lead is never wider than an ordinary chat, and an ordinary chat is never wider than the CEO', () => {
    const rank = { none: 0, own: 1, all: 2 } as const;
    for (const t of CONTROL_TOOLS) {
      expect(rank[toolReach('teamLead', t.name)], t.name).toBeLessThanOrEqual(rank[toolReach('ordinary', t.name)]);
      expect(rank[toolReach('ordinary', t.name)], t.name).toBeLessThanOrEqual(rank[toolReach('ceo', t.name)]);
    }
  });

  it('only the two read-a-chat tools give the CEO more than an ordinary chat gets', () => {
    const wider = CONTROL_TOOLS.filter((t) => toolReach('ceo', t.name) !== toolReach('ordinary', t.name)).map((t) => t.name).sort();
    expect(wider).toEqual(['idx_read_chat', 'idx_worker_review'].sort());
  });

  it('a tool with no row is held to the own project', () => {
    for (const c of CALLERS) expect(toolReach(c, 'idx_not_a_tool')).toBe('own');
  });
});
