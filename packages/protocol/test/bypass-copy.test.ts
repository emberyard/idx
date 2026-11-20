import { describe, expect, it } from 'vitest';
import { AWAY_ANSWER } from '../src/config-away.js';
import { BYPASS_HELD, MCP } from '../src/config.js';

const words = (t: string): Set<string> => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []);

describe('Bypass kinds say something their label does not', () => {
  it('every example adds a fact: it is not the label said again', () => {
    for (const [id, c] of Object.entries(BYPASS_HELD.categories)) {
      if (id === 'always-ask') continue;
      const label = words(c.label);
      const fresh = [...words(c.examples)].filter((w) => !label.has(w));
      expect(fresh.length, `${id}: "${c.examples}" only repeats "${c.label}"`).toBeGreaterThan(0);
      expect(c.examples.toLowerCase()).not.toBe(`${c.label.toLowerCase()}.`);
    }
  });
  it('the section heading does not contradict its choices', () => {
    expect(BYPASS_HELD.copy.section).toBe('When a chat runs without asking');
    expect([BYPASS_HELD.copy.notifyChoice, BYPASS_HELD.copy.holdChoice]).toEqual(['Run and tell me', 'Ask me first']);
  });
  it('the connections instruction is true and short', () => {
    expect(MCP.copy.howBody).toBe('Connections come from the Claude settings of this project.');
  });
  it('the wait choices are words from the shared copy', () => {
    expect(AWAY_ANSWER.copy.waitChoice).toBe('Wait');
    expect(AWAY_ANSWER.copy.afterChoice(5)).toBe('After 5 min');
  });
});
