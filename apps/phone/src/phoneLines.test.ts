import { describe, expect, it } from 'vitest';
import { phoneLines } from './screens/Changes';

describe('phoneLines', () => {
  it('keeps a deleted line that starts with two dashes', () => {
    const patch = ['diff --git a/n.md b/n.md', '--- a/n.md', '+++ b/n.md', '@@ -1 +1 @@', '---- keep me'].join('\n');
    expect(phoneLines(patch).lines).toEqual(['@@ -1 +1 @@', '---- keep me']);
  });
});
