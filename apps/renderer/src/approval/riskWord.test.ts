import { expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { riskTier, riskWord } from './riskWord';

/** IDX-1163: one table for desktop and phone (mirrors phone-core `riskOf` + `isSeriousRequest` + a Bypass-held request). */
const p = (risk: 'safe' | 'caution' | 'serious' | null, command = 'pnpm test', held = false) =>
  makePermission({ tool: 'Bash', input: { command }, ...(risk ? { risk: { level: risk, reason: 'x' } } : {}), ...(held ? { held: { key: 'k', reason: 'r', label: 'L' } } : {}) });

it('judge level to tier and word', () => {
  expect([riskTier(p('safe')), riskWord(p('safe'))]).toEqual(['low', 'Low risk']);
  expect([riskTier(p('caution')), riskWord(p('caution'))]).toEqual(['medium', 'Medium risk']);
  expect([riskTier(p('serious')), riskWord(p('serious'))]).toEqual(['high', 'High risk']);
});
it('no verdict is Medium, never Low', () => {
  expect(riskTier(p(null))).toBe('medium');
});
it('a held request, an irreversible command and a delete with no verdict are High whatever the judge said', () => {
  expect(riskTier(p('safe', 'ls', true))).toBe('high');
  expect(riskTier(p('safe', 'git reset --hard HEAD~1'))).toBe('high');
  expect(riskTier(p(null, 'rm -rf dist'))).toBe('high');
});
