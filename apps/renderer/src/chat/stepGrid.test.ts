import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import { STEP_GRID } from './stepGrid';

const classes = Object.values(STEP_GRID).flatMap((v) => v.split(/\s+/));
// size-icon and the gaps come from the theme; the two indents are arbitrary values and need no theme to build.
const indents = classes.filter((c) => c.includes('['));

describe('step grid classes', () => {
  it('are plain text in the source, so Tailwind can see them', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/chat/stepGrid.ts'), 'utf8');
    expect(src).not.toMatch(/`[^`]*\$\{/);
    for (const c of classes) expect(src).toContain(c);
  });

  it('each one produces a rule in the built CSS', async () => {
    const built = (await compile('@tailwind utilities;')).build(indents);
    expect(indents).toHaveLength(2);
    for (const c of indents) {
      const sel = '.' + c.replace(/[^a-zA-Z0-9_-]/g, (ch) => '\\' + ch);
      expect(built, c).toContain(sel);
    }
    // The indents carry a real length, not an empty declaration.
    expect(built).toMatch(/padding-left:\s*calc\(/);
    expect(built).toMatch(/margin-left:\s*calc\(/);
    expect(Object.keys(STEP_GRID)).not.toContain('pull');
  });
});
