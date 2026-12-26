import { describe, expect, it } from 'vitest';
import { CURSOR_CLI } from '../src/config.js';
import { cursorModelBilled, phoneModelChoices, phoneModelRefusal } from '../src/phone-model.js';

describe('IDX-1689: phone model rules', () => {
  const inc = `Fast · ${CURSOR_CLI.copy.includedBadge}`;
  it('a Cursor model is billed unless its badge says included', () => {
    expect(cursorModelBilled(inc)).toBe(false);
    expect(cursorModelBilled(CURSOR_CLI.copy.includedBadge)).toBe(false);
    expect(cursorModelBilled(CURSOR_CLI.copy.meteredBadge)).toBe(true);
    expect(cursorModelBilled(undefined)).toBe(true);
  });
  it('the offered list drops billed Cursor rows and leaves other CLIs whole', () => {
    const rows = [{ value: 'a', description: inc }, { value: 'b', description: CURSOR_CLI.copy.meteredBadge }];
    expect(phoneModelChoices('cursor', rows).map((r) => r.value)).toEqual(['a']);
    expect(phoneModelChoices('claude', rows).map((r) => r.value)).toEqual(['a', 'b']);
  });
  it('names the first reason', () => {
    const base = { kind: 'claude', terminal: false, account: { provider: 'claude' }, models: [{ value: 'opus' }], model: 'opus' };
    expect(phoneModelRefusal(base)).toBeNull();
    expect(phoneModelRefusal({ ...base, terminal: true })).toBe('terminal');
    expect(phoneModelRefusal({ ...base, model: 'x' })).toBe('unlisted');
    expect(phoneModelRefusal({ ...base, account: null })).toBe('account');
  });
});
