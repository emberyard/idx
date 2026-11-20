import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');

it('the message field keeps the whole row and the model and mode chips sit on a row under it (tablet detail)', () => {
  expect(css).toMatch(/\.composer-row:has\(\.composer-tools\) \{[^}]*flex-direction: column;[^}]*align-items: stretch;/);
  expect(css).toMatch(/\.composer-tools \{[^}]*flex-wrap: wrap;/);
  expect(css).toMatch(/\.composer \.composer-row textarea \{[^}]*width: 100%;/);
});
