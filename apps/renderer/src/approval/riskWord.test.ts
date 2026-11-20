import { expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { riskTier, riskWord } from './riskWord';

/** IDX-1163: one table for desktop and phone (mirrors phone-core `riskOf` + `isSeriousRequest` + a Bypass-held request). */
const p = (risk: 'safe' | 'caution' | 'serious' | null, command = 'pnpm test', held = false) =>
  makePermission({ tool: 'Bash', input: { command }, ...(risk ? { risk: { level: risk, reason: 'x' } } : {}), ...(held ? { held: { key: 'k', reason: 'r', label: 'L' } } : {}) });

const ctx = { cwd: '/proj/app', home: '/home/person' };

it('judge level to tier and word', () => {
  expect([riskTier(p('safe'), ctx), riskWord(p('safe'))]).toEqual(['low', 'Low risk']);
  expect([riskTier(p('caution'), ctx), riskWord(p('caution'))]).toEqual(['medium', 'Medium risk']);
  expect([riskTier(p('serious'), ctx), riskWord(p('serious'))]).toEqual(['high', 'High risk']);
});
it('no verdict is Medium, never Low', () => {
  expect(riskTier(p(null), ctx)).toBe('medium');
});
it('a held request, an irreversible command and a delete with no verdict are High whatever the judge said', () => {
  expect(riskTier(p('safe', 'ls', true), ctx)).toBe('high');
  expect(riskTier(p('safe', 'git reset --hard HEAD~1'), ctx)).toBe('high');
  expect(riskTier(p(null, 'rm -rf dist'), ctx)).toBe('high');
});
it('the host level is a floor: a safe command stays High when the host said serious', () => {
  expect(riskTier(p('serious', 'pnpm test'), ctx)).toBe('high');
  expect(riskTier(p('serious', 'git status'), ctx)).toBe('high');
});
it('a deploy, a delete, a hard reset, a path outside the project and a home path are High, never a low auto-allow', () => {
  for (const command of ['npm run deploy', 'rm -rf dist', 'rm -rf .', 'git reset --hard', 'rm -rf /var/lib/data', 'rm -rf ~/Documents', 'git clean -fd', 'git push --force origin main']) {
    expect(riskTier(p('safe', command), ctx)).toBe('high');
    expect(riskTier(p(null, command), ctx)).toBe('high');
  }
});
// ticket 1259: an unknown command asks first (Medium), never Low and never a one-press Allow; High is kept for High rules.
it('a command the judge does not know is Medium, never Low', () => {
  expect(riskTier(p('safe', 'frobnicate --x'), ctx)).toBe('medium');
  expect(riskTier(p(null, 'frobnicate --x'), ctx)).toBe('medium');
  expect(riskTier(p('serious', 'frobnicate --x'), ctx)).toBe('high');
});
it('equal known commands stay equal, and a push is raised above a safe host level', () => {
  expect(riskTier(p('safe', 'pnpm test'), ctx)).toBe(riskTier(p('safe', 'pnpm test'), { cwd: '/elsewhere', home: '/home/person' }));
  expect(riskTier(p('safe', 'git push origin feat'), ctx)).toBe('medium');
});
it('pnpm test does not replace the host level: safe stays low, caution stays medium, serious stays high', () => {
  expect(riskTier(p('safe', 'pnpm test'), ctx)).toBe('low');
  expect(riskTier(p('caution', 'pnpm test'), ctx)).toBe('medium');
  expect(riskTier(p('serious', 'pnpm test'), ctx)).toBe('high');
});
