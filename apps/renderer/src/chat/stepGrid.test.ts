import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STEP_GRID } from './stepGrid';

const classes = Object.values(STEP_GRID).flatMap((v) => v.split(/\s+/));

describe('step grid classes', () => {
  it('are plain text in the source, so Tailwind can see them', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/chat/stepGrid.ts'), 'utf8');
    expect(src).not.toMatch(/`[^`]*\$\{/);
    for (const c of classes) expect(src).toContain(c);
  });

  it('the open list is flat (ticket 1899: no guide line); output starts on the label column', () => {
    expect(STEP_GRID.indent.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-col', '-mx-2']));
    expect(STEP_GRID.indent).not.toMatch(/border-l/);
    // Row inset (px-2, the kit's sm Button inset, 8) + icon (16) + gap (8) = 32 px = ml-8.
    expect(STEP_GRID.row).toContain('px-2');
    expect(STEP_GRID.row).toContain('gap-2');
    expect(STEP_GRID.body).toBe('ml-8');
  });
});
