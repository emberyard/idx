import { describe, expect, it } from 'vitest';
import { stepTitle, stepTitleNow } from '../src/steps';

describe('stepTitleNow', () => {
  it('reads in present tense while stepTitle stays past tense', () => {
    expect(stepTitle('Bash', { command: 'pnpm test footer' })).toBe('Ran pnpm test footer');
    expect(stepTitleNow('Bash', { command: 'pnpm test footer' })).toBe('Running pnpm test footer');
    expect(stepTitleNow('Edit', { file_path: '/p/Footer.tsx' })).toBe('Editing Footer.tsx');
  });
  it('an unknown tool keeps its own name', () => {
    expect(stepTitleNow('Mystery', { path: '/a/b.ts' })).toBe('Mystery b.ts');
  });
});
