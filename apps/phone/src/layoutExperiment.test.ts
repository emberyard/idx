import { describe, expect, it } from 'vitest';
import { readLayoutDirection, tabletSplits } from './layoutExperiment';

describe('IDX-1219 phone layout experiment', () => {
  it('is off unless asked, and splits only the workspace from 768 px', () => {
    expect(readLayoutDirection('', null)).toBe('off');
    expect(readLayoutDirection('?exp=workspace', null)).toBe('workspace');
    expect(tabletSplits(390, 'workspace')).toBe(false);
    expect(tabletSplits(768, 'workspace')).toBe(true);
    expect(tabletSplits(768, 'off')).toBe(false);
    expect(tabletSplits(768, 'claude')).toBe(false);
  });
});
