import { describe, expect, it } from 'vitest';
import { NAME_HINT_CHARS } from '../src/config.js';
import { nameHintOf } from '../src/name-hint.js';
import { methods } from '../src/schemas/methods.js';

describe('nameHintOf', () => {
  it('keeps a short text and cuts a long one to the limit', () => {
    expect(nameHintOf('  fix the login  ')).toBe('fix the login');
    expect(Array.from(nameHintOf('x'.repeat(10_000))).length).toBe(NAME_HINT_CHARS);
  });
  it('never cuts inside an emoji, a joined emoji or a CJK character', () => {
    const family = '👨‍👩‍👧';
    expect(nameHintOf(family.repeat(50), 3)).toBe(family.repeat(3));
    expect(nameHintOf('你好世界你好', 4)).toBe('你好世界');
    expect(nameHintOf('😀'.repeat(300), 5)).toBe('😀'.repeat(5));
  });
  it('the start call takes a first message of any length as a naming hint', () => {
    const p = (methods['session.quickStart'] as { params: { safeParse(x: unknown): { success: boolean } } }).params;
    expect(p.safeParse({ firstPrompt: 'a'.repeat(10_000) }).success).toBe(true);
  });
});
