import { describe, expect, it } from 'vitest';
import { accentSlot, projectAccent } from './projectAccent';

describe('projectAccent', () => {
  it('is deterministic and within the seven calm slots', () => {
    expect(accentSlot('abc')).toBe(accentSlot('abc'));
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', '3f2a-91c0']) {
      const n = accentSlot(id);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(7);
      expect(projectAccent(id)).toBe(`var(--idx-project-${n})`);
    }
  });
  it('spreads projects over the slots', () => {
    const used = new Set(Array.from({ length: 60 }, (_, i) => accentSlot(`project-${i}`)));
    expect(used.size).toBeGreaterThanOrEqual(6);
  });
});
