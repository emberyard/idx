import { describe, expect, it } from 'vitest';
import { findModel, modelLabel } from './models';

// ticket 1826 follow-up: the label stays exact (it is compared to spot a model swap); a family word with two same-version rows is not guessed.
const row = (value: string, displayName: string) => ({ value, displayName, description: '' }) as never;

describe('model label exactness', () => {
  it('does not give a family word the label of a different row', () => {
    const models = [row('claude-opus-4-9', 'Opus 4.9')];
    expect(modelLabel('claude-opus-4-8', models)).not.toBe('Opus 4.9');
  });
  it('refuses an ambiguous family match', () => {
    const models = [row('claude-opus-4-9', 'Opus 4.9'), row('claude-opus-4-9-fast', 'Opus 4.9 fast')];
    expect(findModel(models, 'opus')).toBeUndefined();
  });
});
