import { describe, expect, it } from 'vitest';
import { CLI_FEATURES, LIMIT_CARD, SEND_MODE } from '../src/config.js';
import { AGENT_FEATURES, agentFeatureMatrix } from '../src/config-capabilities.js';
import { APPROVAL_CONTROL } from '../src/config-approval-control.js';

describe('IDX-1269: what works with each agent', () => {
  const m = agentFeatureMatrix();

  it('has one cell per capability per agent', () => {
    expect(m.map((r) => r.id)).toEqual(AGENT_FEATURES.rows.map((r) => r.id));
    for (const r of m) expect(Object.keys(r.cells).sort()).toEqual([...CLI_FEATURES.clis].sort());
  });

  it('no agent silently lacks a capability: every cell that is not a plain yes says why, in one plain line', () => {
    for (const r of m) for (const [agent, c] of Object.entries(r.cells)) {
      expect(c.note.length, `${r.id} ${agent}`).toBeGreaterThan(12);
      expect(c.note, `${r.id} ${agent}`).not.toContain('\n');
      expect(c.note, `${r.id} ${agent}`).not.toMatch(/\bCLI\b|IDX-\d|undefined/);
    }
  });

  it('a note names only its own agent', () => {
    for (const r of m) for (const [agent, c] of Object.entries(r.cells)) {
      if (c.state === 'yes') continue;
      for (const other of CLI_FEATURES.clis) if (other !== agent && !(agent === 'antigravity' && other === 'gemini')) expect(c.note, `${r.id} ${agent}`).not.toContain(CLI_FEATURES.names[other]);
    }
  });

  it('follows the tables the chat runs on (no copy of its own to drift)', () => {
    const at = (id: string, a: (typeof CLI_FEATURES.clis)[number]) => m.find((r) => r.id === id)!.cells[a].state;
    for (const a of CLI_FEATURES.clis) {
      expect(at('context', a) === 'yes', a).toBe((CLI_FEATURES.contextFrom as readonly string[]).includes(a));
      expect(at('effort', a) === 'yes', a).toBe((CLI_FEATURES.effortFrom as readonly string[]).includes(a));
      const kind = a === 'antigravity' ? 'gemini' : a;
      expect(at('limitCard', a) === 'yes', a).toBe(a === 'claude' || (LIMIT_CARD.codes[kind]?.length ?? 0) > 0);
      expect(at('whileWorking', a) === 'app', a).toBe(SEND_MODE[kind] === 'host-hold');
    }
    expect(at('fork', 'claude')).toBe('yes');
    expect(at('rewind', 'claude')).toBe('yes');
  });

  it('IDX-1272: Ask first is shown as asking only where a real run proved it (APPROVAL_CONTROL); every other agent says so plainly', () => {
    const row = m.find((r) => r.id === 'askFirst')!;
    for (const a of CLI_FEATURES.clis) {
      const controlled = APPROVAL_CONTROL[a].state === 'controlled';
      expect(row.cells[a].state === 'yes', a).toBe(controlled);
      if (!controlled) expect(row.cells[a].note, a).toMatch(/Not checked|without asking/);
    }
    // Claude asks, but the person's own allow rules still run without a card: the table says so.
    expect(row.cells.claude.note).toMatch(/allow rules/);
  });
});
