import { describe, expect, it } from 'vitest';
import { fileKindOf, langFor } from './fileKinds';

describe('one file viewer: kinds and languages come from one place (IDX-526)', () => {
  it('classifies the kinds the Files panel used to classify itself', () => {
    expect(fileKindOf('a.md')).toBe('markdown');
    expect(fileKindOf('a.MOV')).toBe('video');
    expect(fileKindOf('a.pdf')).toBe('pdf');
    expect(fileKindOf('a.ts')).toBe('code');
  });
  it('picks a highlight language by extension', () => {
    expect(langFor('src/a.tsx')).toBe('tsx');
    expect(langFor('x.PY')).toBe('python');
    expect(langFor('LICENSE')).toBeUndefined();
  });
});
