import { describe, expect, it } from 'vitest';
import { CLI_FEATURES, OPENCODE_CLI, DSH_CLI } from '#config';
import { effortControl } from './ChatOptionsPickers';

const model = (levels: Array<'low' | 'medium' | 'high' | 'xhigh' | 'max'>) => ({ value: 'm', displayName: 'M', description: '', supportsEffort: true, effortLevels: levels }) as never;
const ids = (c: ReturnType<typeof effortControl>) => (c.kind === 'menu' ? c.levels.map((l) => l.id) : c.kind);

describe('thinking effort for every agent that has one', () => {
  it('Codex offers its model levels except Low (Low refused writes under the read-only sandbox when tried)', () => {
    expect(ids(effortControl('codex', model(['low', 'medium', 'high', 'xhigh', 'max']), true))).toEqual(['medium', 'high', 'xhigh', 'max']);
    expect(CLI_FEATURES.effortLeftOut.codex).toEqual(['low']);
  });
  it('OpenCode and DeepSeek Harness offer their fixed selects, with or without a model list', () => {
    expect(ids(effortControl('opencode', undefined, true))).toEqual([...OPENCODE_CLI.effortLevels]);
    expect(ids(effortControl('dsh', undefined, false))).toEqual([...DSH_CLI.effortLevels]);
  });
  it('Kimi stays dimmed with its reason', () => {
    const c = effortControl('kimi', undefined, true);
    expect(c).toEqual({ kind: 'dimmed', reason: CLI_FEATURES.effort.kimi });
  });
});
