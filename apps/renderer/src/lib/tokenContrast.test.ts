import { contrast, COLOR_ROLES, type ColorRole, type Layer, MIN, paint } from '@idx/tokens';
import { describe, expect, it } from 'vitest';

// Text painted at a Tailwind opacity (`text-muted-foreground/70`) bypasses the token contrast table, so every such
// class in the renderer is measured here on the surfaces it can sit on, in both themes (IDX-11).
const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const SURFACES: Record<'sidebar' | 'main', Layer[][]> = {
  sidebar: [['sidebar'], ['sidebar', 'sidebar-row-hover'], ['sidebar', 'sidebar-row-active']],
  main: [['background'], ['card'], ['popover'], ['popover', 'hover']],
};

/**
 * Known pending swaps: these lines are being rewritten on in-flight branches (fix/ux-placement), so the
 * opacity class stays until they merge; then it becomes `text-sidebar-subtle-foreground` and the entry goes.
 */
const PENDING = new Set(['../sidebar/NeedsYouRail.tsx text-sidebar-muted-foreground/60']);

const uses = Object.entries(files).flatMap(([path, src]) =>
  [...src.matchAll(/\btext-([a-z-]+)\/(\d+)\b/g)]
    .filter((m) => (COLOR_ROLES as readonly string[]).includes(m[1]!))
    .map((m) => ({ path, cls: m[0], role: m[1] as ColorRole, pct: Number(m[2]) })));

describe('opacity-modified text stays readable', () => {
  it('finds the opacity text classes', () => expect(uses.length).toBeGreaterThan(3));
  for (const u of uses) {
    const key = `${u.path} ${u.cls}`;
    if (PENDING.has(key)) continue;
    it(`${key} ≥ ${MIN.secondary}:1 on its surfaces`, () => {
      for (const t of ['dark', 'light'] as const) {
        for (const bg of SURFACES[u.role.startsWith('sidebar') ? 'sidebar' : 'main']) {
          const r = contrast(paint(t, [...bg, [u.role, u.pct]]), paint(t, bg));
          expect(Number(r.toFixed(2)), `${t} on ${bg.join('+')}`).toBeGreaterThanOrEqual(MIN.secondary);
        }
      }
    });
  }
});
