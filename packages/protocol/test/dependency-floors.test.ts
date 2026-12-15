import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * IDX-1731 (security pass before 0.1.99): advisories in packages the desktop app ships, pinned by `overrides` in pnpm-workspace.yaml.
 * Each floor is the advisory's own fixed version; the lockfile must hold no older copy in that major.
 *  - ws < 8.23.0: memory exhaustion through unbounded automatic pong replies (the host's phone gateway and relay use ws servers).
 *  - dompurify < 3.5.0: SAFE_FOR_TEMPLATES bypasses (mermaid bundles it in the window and the phone web app).
 */
const FLOORS: ReadonlyArray<{ name: string; major: number; min: [number, number, number] }> = [
  { name: 'ws', major: 8, min: [8, 23, 0] },
  { name: 'dompurify', major: 3, min: [3, 5, 0] },
];

const lock = readFileSync(fileURLToPath(new URL('../../../pnpm-lock.yaml', import.meta.url)), 'utf8');

function versionsOf(name: string): string[] {
  const re = new RegExp(`^  ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@(\\d+\\.\\d+\\.\\d+)[^:]*:`, 'gm');
  return [...new Set([...lock.matchAll(re)].map((m) => m[1]!))];
}

const below = (v: string, min: readonly number[]): boolean => {
  const p = v.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (p[i]! !== min[i]!) return p[i]! < min[i]!;
  return false;
};

describe('IDX-1731: dependency floors for shipped advisories', () => {
  for (const f of FLOORS) {
    it(`${f.name} ${f.major}.x is at least ${f.min.join('.')}`, () => {
      const found = versionsOf(f.name);
      expect(found.length).toBeGreaterThan(0);
      expect(found.filter((v) => Number(v.split('.')[0]) === f.major && below(v, f.min))).toEqual([]);
    });
  }
});
