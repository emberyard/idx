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
