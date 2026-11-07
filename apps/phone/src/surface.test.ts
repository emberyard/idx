import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');

describe('phone inputs (IDX-788 P4)', () => {
  it('message boxes use the card surface, so an empty box does not look switched off', () => {
    expect(css).toMatch(/\.field \{[^}]*background: var\(--idx-card\)/);
    expect(css).toMatch(/\.composer textarea \{[^}]*background: var\(--idx-card\)/);
  });
});

describe('phone mode cards (IDX-788 P8)', () => {
  it('mode cards are full width and a selected one is a quiet fill', () => {
    expect(css).toMatch(/\.choice \{[^}]*width: var\(--full\)/);
    expect(css).toMatch(/\.choice\[aria-pressed='true'\] \{[^}]*background: var\(--idx-muted\)/);
  });
});
