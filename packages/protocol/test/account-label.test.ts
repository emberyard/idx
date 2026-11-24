import { describe, expect, it } from 'vitest';
import { accountShortName, accountShortNames } from '../src/account-label.js';

describe('IDX-1402 account short names', () => {
  it("the owner's three Claude accounts read Main, Second and Dubmate", () => {
    expect(accountShortName('Main Claude Sub', 'Claude')).toBe('Main');
    expect(accountShortName('Second Claude Sub', 'Claude')).toBe('Second');
    expect(accountShortName('Claude Dubmate', 'Claude')).toBe('Dubmate');
  });
  it.each([
    ['Claude', 'Claude', 'Claude'],
    ['Personal', 'Claude', 'Personal'],
    ['Cursor', 'Cursor', 'Cursor'],
    ['Antigravity Google', 'Antigravity', 'Google'],
    ['Claude account 2', 'Claude', 'account 2'],
    ['Claude 2', 'Claude', 'Claude 2'],
    ['Claude #2', 'Claude', 'Claude #2'],
    ['claude · Work', 'Claude', 'Work'],
    ['Claude-Work', 'Claude', 'Work'],
    ['Claude/Work', 'Claude', 'Work'],
    ['  Work   Claude  ', 'Claude', 'Work'],
    ['claude main', 'Claude', 'main'],
    ['My subscription', 'Claude', 'My subscription'],
    ['Personal (Work)', 'Claude', 'Personal (Work)'],
    ['Claude (Work)', 'Claude', 'Work'],
    ['Test Harness', 'DeepSeek Harness', 'Test Harness'],
    ['DeepSeek Harness Team', 'DeepSeek Harness', 'Team'],
    ['Claude Max', 'Claude', 'Max'],
    ['🚀 Claude', 'Claude', '🚀'],
    ['工作 Claude', 'Claude', '工作'],
    ['Café Claude', 'Claude', 'Café'],
    ['', 'Claude', ''],
  ])('%s (agent %s) reads %s', (label, agent, want) => {
    expect(accountShortName(label, agent)).toBe(want);
  });
  it('two accounts that would read the same keep their full labels; full labels that still match are numbered', () => {
    expect(accountShortNames([{ id: 'a', label: 'Work Claude' }, { id: 'b', label: 'Claude Work Sub' }, { id: 'c', label: 'Claude Dubmate' }], 'Claude'))
      .toEqual({ a: 'Work Claude', b: 'Claude Work Sub', c: 'Dubmate' });
    expect(accountShortNames([{ id: 'm', label: 'Main Claude Sub' }, { id: 's', label: 'Second Claude Sub' }, { id: 'd', label: 'Claude Dubmate' }], 'Claude'))
      .toEqual({ m: 'Main', s: 'Second', d: 'Dubmate' });
    expect(accountShortNames([{ id: 'a', label: 'Work' }, { id: 'b', label: 'work' }], 'Claude')).toEqual({ a: 'Work', b: 'work (2)' });
    expect(accountShortNames([{ id: 'a', label: 'Claude 2' }, { id: 'b', label: 'Claude account 2' }], 'Claude')).toEqual({ a: 'Claude 2', b: 'account 2' });
  });
});
