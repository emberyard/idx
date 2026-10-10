import { expect, it } from 'vitest';
import { parsePatch, toSplitRows } from './diff';

const patch = ['--- a/greet.js', '+++ b/greet.js', '@@ -1,3 +1,4 @@', ' const a = 1', '-const b = 2', '+const b = 3', '+const c = 4', ' export {}', ''].join('\n');

it('parses hunks with line numbers', () => {
  const [h] = parsePatch(patch);
  expect(h!.lines.map((l) => [l.kind, l.oldNo, l.newNo, l.text])).toEqual([
    ['ctx', 1, 1, 'const a = 1'],
    ['del', 2, null, 'const b = 2'],
    ['add', null, 2, 'const b = 3'],
    ['add', null, 3, 'const c = 4'],
    ['ctx', 3, 4, 'export {}'],
  ]);
});
it('pairs deletions with additions for split view', () => {
  const rows = toSplitRows(parsePatch(patch)[0]!);
  expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
    ['const a = 1', 'const a = 1'],
    ['const b = 2', 'const b = 3'],
    [null, 'const c = 4'],
    ['export {}', 'export {}'],
  ]);
});
