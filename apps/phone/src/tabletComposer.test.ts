import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');

// IDX-1256 (DESIGN-V3 §3): the message box is one raised box; the field keeps the whole row and the bar (add, model, mode, mic, Send) sits under it.
it('the message field keeps the whole row and the model and mode chips sit on a row under it (tablet detail)', () => {
  expect(css).toMatch(/\.composer-box \{[^}]*flex-direction: column;/);
  expect(css).toMatch(/\.composer-box textarea \{[^}]*width: 100%;/);
  expect(css).toMatch(/\.composer-bar \{[^}]*display: flex;/);
  expect(css).toMatch(/\.composer-runs \{[^}]*min-width: 0;/);
});
