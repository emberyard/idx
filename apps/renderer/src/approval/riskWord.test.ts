import { expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { riskTier, riskWord } from './riskWord';

/** IDX-1163: one table for desktop and phone (mirrors phone-core `riskOf` + `isSeriousRequest` + a Bypass-held request). */
const p = (risk: 'safe' | 'caution' | 'serious' | null, command = 'pnpm test', held = false) =>
  makePermission({ tool: 'Bash', input: { command }, ...(risk ? { risk: { level: risk, reason: 'x' } } : {}), ...(held ? { held: { key: 'k', reason: 'r', label: 'L' } } : {}) });

it('a shell command’s tier comes from the command, so a fixture level cannot disagree', () => {
  expect([riskTier(p('serious', 'pnpm test')), riskWord(p('safe', 'pnpm test'))]).toEqual(['low', 'Low risk']);
  expect(riskTier(p('safe', 'git push origin feat'))).toBe('medium');
  expect(riskTier(p('safe', 'rm -rf ~/Documents/a ~/Desktop/b'))).toBe('high');
  expect(riskTier(p('caution', 'pnpm test'))).toBe(riskTier(p('safe', 'pnpm test')));
});
it('a command the judge does not know keeps the host verdict; no verdict is Medium', () => {
  expect(riskTier(p('serious', 'frobnicate --x'))).toBe('high');
  expect(riskTier(p(null, 'frobnicate --x'))).toBe('medium');
});
it('a held request and an irreversible command are High whatever the command’s grade', () => {
  expect(riskTier(p('safe', 'ls', true))).toBe('high');
  expect(riskTier(p('safe', 'git reset --hard HEAD~1'))).toBe('high');
  expect(riskTier(p(null, 'rm -rf ~/Documents'))).toBe('high');
});
