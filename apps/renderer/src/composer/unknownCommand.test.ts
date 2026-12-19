import { describe, expect, it } from 'vitest';
import { unknownCommand } from './trigger';

const names = ['compact', 'clear', 'model', 'review'];
describe('IDX-1843 unknownCommand', () => {
  it('a typo within two edits suggests the real command', () => {
    expect(unknownCommand('/compat', names)).toEqual({ typed: 'compat', suggestion: 'compact' });
  });
  it('a real command, a far word, a message and an empty list give nothing', () => {
    expect(unknownCommand('/compact', names)).toBeNull();
    expect(unknownCommand('/zzzzzzz', names)).toBeNull();
    expect(unknownCommand('/compat now please', names)).toBeNull();
    expect(unknownCommand('/compat', [])).toBeNull();
  });
});
