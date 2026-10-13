import { MODELS } from '#config';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { buildModelMenu, isAutoChoice, modelLabel, parseModelId, tierHint } from './models';

// Synthetic ids only: real model names never appear in IDX source or tests.
const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, ...extra });
const DEF = m(MODELS.defaultAlias, 'Default (recommended)', { description: 'Fam A 5.5', resolvedModel: 'fam-a-5-5', isDefault: true });
const LIST: ModelInfo[] = [
  DEF,
  m('fam-b-4-6', 'Fam B 4.6'),
  m('fam-a', 'Fam A 5.5', { resolvedModel: 'fam-a-5-5', description: 'Biggest' }),
  m('fam-a-5-1', 'Fam A 5.1'),
  m('fam-b-5-1', 'Fam B 5.1'),
  m('fam-c-4-6', 'Fam C 4.6'),
  m('fam-a-4-6-20250101', 'Fam A 4.6'),
  m('mystery', 'Mystery'),
];

describe('parseModelId', () => {
  it('splits family from trailing version numbers, ignoring date stamps and tags', () => {
    expect(parseModelId('fam-a-5-5')).toEqual({ family: 'fam-a', version: [5, 5] });
    expect(parseModelId('fam-a-4-6-20250101')).toEqual({ family: 'fam-a', version: [4, 6] });
    expect(parseModelId('fam-a-5-1[1m]')).toEqual({ family: 'fam-a', version: [5, 1] });
    expect(parseModelId('mystery')).toEqual({ family: 'mystery', version: null });
    expect(parseModelId('g-2.5-flash-lite')).toEqual({ family: 'g-flash-lite', version: [2, 5] });
  });
});

describe('buildModelMenu', () => {
  it('is flat: Auto first (explained, naming the resolved model), then every model, families newest first in CLI order', () => {
    const menu = buildModelMenu(LIST, 'claude');
    expect(menu.providerLabel).toBe(MODELS.providerLabel.claude);
    expect(menu.auto).toEqual({ value: MODELS.defaultAlias, label: MODELS.autoLabel, description: MODELS.autoHint.claude('Fam A 5.5') });
    expect(menu.rows.map((r) => r.value)).toEqual(['fam-b-5-1', 'fam-b-4-6', 'fam-a', 'fam-a-5-1', 'fam-a-4-6-20250101', 'fam-c-4-6', 'mystery']);
    expect(menu.rows.find((r) => r.value === 'fam-a')?.description).toBe('Biggest');
  });
  it('compares versions numerically (5-10 beats 5-9)', () => {
    expect(buildModelMenu([m('x-5-9', 'X 5.9'), m('x-5-10', 'X 5.10')], 'claude').rows.map((x) => x.value)).toEqual(['x-5-10', 'x-5-9']);
  });
  it('without a list there is still an Auto row on the default alias', () => {
    const menu = buildModelMenu([], 'claude');
    expect(menu.auto.value).toBe(MODELS.defaultAlias);
    expect(menu.auto.description).toBe(MODELS.autoHint.claude(null));
    expect(menu.rows).toEqual([]);
  });
  it('Gemini: the auto alias row becomes Auto, no "Other" group, tier hints when the CLI gives no description', () => {
    // Shapes from the Gemini CLI ACP fixture, with synthetic ids.
    const list = [
      m(MODELS.autoAlias, 'Auto', { description: 'Let the CLI decide the best model for the task: g-2.5-pro, g-3.8-flash' }),
      m('g-2.5-pro', 'g-2.5-pro'), m('g-3.8-flash', 'g-3.8-flash'), m('g-3.5-flash-lite', 'g-3.5-flash-lite'),
      m('g-3.9-flash-preview', 'g-3.9-flash-preview'), m('g-1.0-pro', 'g-1.0-pro'),
    ];
    const menu = buildModelMenu(list, 'gemini');
    expect(menu.providerLabel).toBe(MODELS.providerLabel.gemini);
    expect(menu.auto).toEqual({ value: MODELS.autoAlias, label: MODELS.autoLabel, description: MODELS.autoHint.gemini() });
    expect(menu.rows.map((r) => r.value)).toEqual(['g-2.5-pro', 'g-1.0-pro', 'g-3.8-flash', 'g-3.5-flash-lite', 'g-3.9-flash-preview']);
    expect(menu.rows.map((r) => r.description)).toEqual(['Most capable', 'Most capable', 'Fast', 'Fastest, lightest', 'Fast · Preview']);
    expect(isAutoChoice(MODELS.autoAlias, menu)).toBe(true);
    expect(isAutoChoice(MODELS.defaultAlias, menu)).toBe(true);
    expect(isAutoChoice('g-2.5-pro', menu)).toBe(false);
    // The chip names the auto row plainly, never its long CLI description.
    expect(modelLabel(MODELS.defaultAlias, list)).toBe('Auto');
    expect(modelLabel(MODELS.autoAlias, list)).toBe('Auto');
  });
  it('truncates a long CLI description', () => {
    const long = 'word '.repeat(MODELS.descriptionMaxChars);
    const d = buildModelMenu([m('x-1', 'X 1', { description: long })], 'claude').rows[0]?.description ?? '';
    expect(d.length).toBeLessThanOrEqual(MODELS.descriptionMaxChars);
    expect(d.endsWith('…')).toBe(true);
  });
  it('tierHint reads whole words only', () => {
    expect(tierHint('x-prolific-2')).toBeNull();
    expect(tierHint('x-2-lite-preview')).toBe('Fastest, lightest · Preview');
  });
});

describe('modelLabel', () => {
  it('names the default by the row it resolves to', () => {
    expect(modelLabel(undefined, LIST)).toBe('Fam A 5.5');
    expect(modelLabel(MODELS.defaultAlias, LIST)).toBe('Fam A 5.5');
  });
  it('falls back to the default row description, then to the unknown label', () => {
    expect(modelLabel(undefined, [m(MODELS.defaultAlias, 'Default', { description: 'Fam Z 9' })])).toBe('Fam Z 9');
    expect(modelLabel(undefined, [])).toBe(MODELS.unknownLabel);
  });
  it('shows the display name of an explicit choice, by alias or resolved id', () => {
    expect(modelLabel('fam-b-5-1', LIST)).toBe('Fam B 5.1');
    expect(modelLabel('fam-a-5-5', LIST)).toBe('Fam A 5.5');
    expect(modelLabel('not-in-list', LIST)).toBe('not-in-list');
  });
});
