import { describe, expect, it } from 'vitest';
import { AGENT_FEATURES, APPROVAL_CONTROL } from '#config';
import { askGapRows } from './Pickers';

const label = (rows: ReturnType<typeof askGapRows>) => rows.find((r) => r.kind === 'label') as { label?: string } | undefined;

describe('the mode menu says where Ask first does not cover every command', () => {
  it('a Claude chat with allow rules: one quiet line, only in Ask first and Edits only (ticket 1406)', () => {
    for (const mode of ['ask', 'accept-edits']) expect(label(askGapRows('claude', mode, 27))?.label, mode).toBe(AGENT_FEATURES.copy.claudeAllowRules(27));
    for (const mode of ['plan', 'bypass']) expect(askGapRows('claude', mode, 27), mode).toEqual([]);
    expect(AGENT_FEATURES.copy.claudeAllowRules(27)).toBe('27 Claude allow rules run without asking');
    expect(askGapRows('claude', 'ask', 0)).toEqual([]);
    expect(askGapRows('claude', 'auto', 27)).toEqual([]);
  });
  it('an agent proven to ask has no line; one not proven says so', () => {
    for (const [agent, c] of Object.entries(APPROVAL_CONTROL)) {
      if (agent === 'claude') continue;
      const rows = askGapRows(agent, 'ask', 0);
      if (c.state === 'controlled') expect(rows, agent).toEqual([]);
      else expect(label(rows)?.label, agent).toMatch(/Not checked|without asking/);
    }
  });
});
