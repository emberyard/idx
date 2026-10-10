import { describe, expect, it } from 'vitest';

// Reconciliation (a): only subsystem E's files (this folder) may fit an xterm or resize a PTY.
const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!./**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

describe('terminal boundary', () => {
  it('scans the renderer outside src/terminal', () => expect(Object.keys(files).length).toBeGreaterThan(10));
  for (const [path, src] of Object.entries(files)) {
    it(`${path} never fits a terminal or resizes a PTY`, () => {
      expect(src).not.toMatch(/\.fit\(\)/);
      expect(src).not.toMatch(/'terminal\.resize'|transport\.resize\(/);
    });
  }
});
