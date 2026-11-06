import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('protocol vitest include', () => {
  it('runs checks that sit next to the source, not only files under test/', () => {
    const src = readFileSync(new URL('../vitest.config.ts', import.meta.url), 'utf8');
    expect(src).toContain("test/**/*.test.ts");
    expect(src).toContain("src/**/*.test.ts");
  });
});
