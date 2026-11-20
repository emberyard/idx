import { describe, expect, it } from 'vitest';
import { hunkWords, numberLines } from '../src/diff.ts';

describe('hunk words and the two line-number columns', () => {
  it('says New file or Lines, and keeps the old number off an added line', () => {
    expect(hunkWords('@@ -0,0 +1,4 @@')).toBe('New file');
    expect(hunkWords('@@ -12,6 +14,9 @@ fn')).toBe('Lines 14-22');
    const rows = numberLines(['@@ -0,0 +1,2 @@', '+a', '+b']);
    expect(rows.map((r) => r.text)).toEqual(['New file', '+a', '+b']);
    expect(rows[1]).toMatchObject({ oldNo: null, newNo: 1 });
    expect(rows[2]).toMatchObject({ oldNo: null, newNo: 2 });
  });
});
