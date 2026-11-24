import { describe, expect, it } from 'vitest';
import { accountShortName, accountShortNames } from '../src/account-label.js';

describe('IDX-1402 account short names', () => {
  it("the owner's three Claude accounts read Main, Second and Dubmate", () => {
    expect(accountShortName('Main Claude Sub', 'Claude')).toBe('Main');
    expect(accountShortName('Second Claude Sub', 'Claude')).toBe('Second');
    expect(accountShortName('Claude Dubmate', 'Claude')).toBe('Dubmate');
  });
  it('keeps a label that is only the agent or a plain name', () => {
    expect(accountShortName('Claude', 'Claude')).toBe('Claude');
    expect(accountShortName('Personal', 'Claude')).toBe('Personal');
    expect(accountShortName('Cursor', 'Cursor')).toBe('Cursor');
    expect(accountShortName('Antigravity Google', 'Antigravity')).toBe('Google');
  });
  it('a number alone keeps its noun; joining marks go; case and spaces do not matter', () => {
    expect(accountShortName('Claude account 2', 'Claude')).toBe('Account 2');
    expect(accountShortName('claude · Work', 'Claude')).toBe('Work');
    expect(accountShortName('  Work   Claude  ', 'Claude')).toBe('Work');
    expect(accountShortName('My subscription', 'Claude')).toBe('My subscription');
    expect(accountShortName('', 'Claude')).toBe('');
  });
  it('two accounts that would read the same keep their full labels', () => {
    expect(accountShortNames([{ id: 'a', label: 'Work Claude' }, { id: 'b', label: 'Claude Work Sub' }, { id: 'c', label: 'Claude Dubmate' }], 'Claude'))
      .toEqual({ a: 'Work Claude', b: 'Claude Work Sub', c: 'Dubmate' });
    expect(accountShortNames([{ id: 'm', label: 'Main Claude Sub' }, { id: 's', label: 'Second Claude Sub' }, { id: 'd', label: 'Claude Dubmate' }], 'Claude'))
      .toEqual({ m: 'Main', s: 'Second', d: 'Dubmate' });
  });
});
