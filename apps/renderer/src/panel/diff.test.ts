import { describe, expect, it } from 'vitest';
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

describe('lineDiff / trimContext (ticket 64 inline edit diffs)', () => {
  it('marks removed then added lines around unchanged context', async () => {
    const { lineDiff, trimContext, diffCounts } = await import('./diff');
    const rows = lineDiff('a\nb\nc', 'a\nB\nc');
    expect(rows.map((r) => `${r.kind}:${r.text}`)).toEqual(['ctx:a', 'del:b', 'add:B', 'ctx:c']);
    expect(diffCounts(rows)).toEqual({ add: 1, del: 1 });
    expect(lineDiff('', 'x\ny').map((r) => r.kind)).toEqual(['add', 'add']);
    const long = lineDiff(Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n'), Array.from({ length: 20 }, (_, i) => (i === 10 ? 'CHANGED' : `l${i}`)).join('\n'));
    const trimmed = trimContext(long, 2);
    expect(trimmed.map((r) => r.text)).toEqual(['…', 'l8', 'l9', 'l10', 'CHANGED', 'l11', 'l12', '…']);
  });
});

it('a text ending in a newline has no phantom last line (Write "a\\nb\\n" is +2, like the files card)', async () => {
  const { lineDiff, diffCounts } = await import('./diff');
  expect(diffCounts(lineDiff('', '#!/bin/sh\necho "bye"\n'))).toEqual({ add: 2, del: 0 });
});
