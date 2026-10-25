import { APPROVAL_RISK } from '#config';
import { expect, it } from 'vitest';
import { glyphOfRisk, levelOf, riskIcon, riskStyle, worstRisk } from './risk';

const r = (level: 'safe' | 'caution' | 'serious') => ({ risk: { level, reason: 'x' } });

it('worstRisk is the most serious level, null when nothing carries a verdict', () => {
  expect(worstRisk(undefined)).toBeNull();
  expect(worstRisk([{}])).toBeNull();
  expect(worstRisk([r('safe'), r('caution')])).toBe('caution');
  expect(worstRisk([r('caution'), r('serious'), r('safe')])).toBe('serious');
});
it('a request with no verdict looks like caution (its old look)', () => {
  expect(levelOf({})).toBe('caution');
  expect(levelOf(r('serious'))).toBe('serious');
});
it('every level maps to its own icon, glyph and class set; red only for serious', () => {
  const levels = ['safe', 'caution', 'serious'] as const;
  expect(new Set(levels.map(riskIcon)).size).toBe(3);
  expect(new Set(levels.map(glyphOfRisk)).size).toBe(3);
  expect(levels.map((l) => glyphOfRisk(l))).toEqual(levels.map((l) => APPROVAL_RISK[l].glyph));
  for (const l of levels) {
    const red = Object.values(riskStyle(l)).some((c) => /error/.test(c));
    expect(red, l).toBe(l === 'serious');
  }
});
it('serious is stronger than caution: a heavier border', () => {
  expect(riskStyle('serious').shell).toMatch(/border-2/);
  expect(riskStyle('caution').shell).not.toMatch(/border-2/);
});
