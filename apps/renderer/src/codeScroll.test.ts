// IDX-1488 (live:display drag sweep): a code block that scrolls sideways sits inside a chat row that also scrolls sideways in a narrow
// window; without overscroll containment, reaching the block's end moved the whole row.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('the code-scroll utility contains its sideways overscroll', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8'); // a variable path: Vite rewrites a literal new URL() into an asset URL
  const css = src('./styles.css');
  const block = /@utility code-scroll \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  expect(block).toContain('overflow-x: auto');
  expect(block).toMatch(/overscroll-behavior-x:\s*contain/);
});
