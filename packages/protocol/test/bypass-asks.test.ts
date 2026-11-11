import { describe, expect, it } from 'vitest';
import { BYPASS_ASK_PHRASE, BYPASS_ASKS_NONE, BYPASS_HELD, bypassAsksSentence, type SettableHeld } from '../src/config-bypass.js';

describe('bypassAsksSentence', () => {
  it('says the app runs everything when nothing is held', () => {
    expect(bypassAsksSentence([])).toBe(BYPASS_ASKS_NONE);
    expect(bypassAsksSentence(BYPASS_HELD.defaultHeld)).toBe(BYPASS_ASKS_NONE);
    expect(BYPASS_ASKS_NONE).not.toMatch(/Asks only before/);
  });

  it('lists exactly the kinds that are on, in row order', () => {
    expect(bypassAsksSentence(['spend'])).toBe('Asks only before spending.');
    expect(bypassAsksSentence(['delete-outside', 'publish'])).toBe('Asks only before publishing or deleting outside the project.');
    expect(bypassAsksSentence(['force-push', 'spend', 'publish'])).toBe('Asks only before publishing, force-pushing main or spending.');
  });

  it('covers every combination of the settable kinds', () => {
    const kinds = BYPASS_HELD.rowOrder;
    const masks = 1 << kinds.length;
    for (let mask = 0; mask < masks; mask++) {
      const on: SettableHeld[] = kinds.filter((_, i) => (mask & (1 << i)) !== 0);
      const sentence = bypassAsksSentence(on);
      if (on.length === 0) expect(sentence).toBe(BYPASS_ASKS_NONE);
      else {
        expect(sentence.startsWith('Asks only before ')).toBe(true);
        for (const k of kinds) expect(sentence.includes(BYPASS_ASK_PHRASE[k])).toBe(on.includes(k));
      }
    }
  });
});
