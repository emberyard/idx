import { MODELS } from '#config';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { groupModels, modelLabel, OTHER_GROUP, parseModelId } from './models';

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
  });
});

describe('groupModels', () => {
  it('puts the default first, one newest model per family (CLI order), the rest under More', () => {
    const g = groupModels(LIST);
    expect(g.default).toBe(DEF);
    expect(g.latest.map((x) => x.value)).toEqual(['fam-a', 'fam-b-5-1', 'fam-c-4-6']);
    expect(Object.fromEntries(Object.entries(g.more).map(([k, v]) => [k, v.map((x) => x.value)]))).toEqual({
      'Fam A': ['fam-a-5-1', 'fam-a-4-6-20250101'],
      'Fam B': ['fam-b-4-6'],
      [OTHER_GROUP]: ['mystery'],
    });
  });
  it('compares versions numerically (5-10 beats 5-9)', () => {
    expect(groupModels([m('x-5-9', 'X 5.9'), m('x-5-10', 'X 5.10')]).latest.map((x) => x.value)).toEqual(['x-5-10']);
  });
  it('handles an empty list and a list with no default', () => {
    expect(groupModels([])).toEqual({ latest: [], more: {} });
    expect(groupModels([m('x-1', 'X 1')]).default).toBeUndefined();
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
