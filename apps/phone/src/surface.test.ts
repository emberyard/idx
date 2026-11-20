import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');

describe('phone inputs (IDX-788 P4)', () => {
  it('plain fields stay on the card surface and the message box is one raised box (IDX-1256)', () => {
    expect(css).toMatch(/\.field \{[^}]*background: var\(--idx-card\)/);
    expect(css).toMatch(/\.composer-box \{[^}]*background: var\(--idx-composer\)/);
    expect(css).toMatch(/\.composer-box textarea \{[^}]*background: none/);
  });
});

describe('phone mode cards (IDX-788 P8)', () => {
  it('mode cards are full width and a selected one is filled', () => {
    expect(css).toMatch(/\.choice \{[^}]*width: var\(--full\)/);
    expect(css).toMatch(/\.choice\[aria-pressed='true'\] \{[^}]*background: var\(--idx-primary\)/);
  });
});
