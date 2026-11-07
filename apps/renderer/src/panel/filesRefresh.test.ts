import { expect, it } from 'vitest';
import { applyRootChanges, dirOf, splitChanges } from './filesRefresh';

it('splits a batch into the root listing and the folders that own the other paths', () => {
  expect(dirOf('src/a.ts')).toBe('src');
  expect(dirOf('README.md')).toBe('');
  expect(splitChanges([
    { type: 'add', path: 'new.txt' },
    { type: 'unlink', path: 'src/old.ts' },
    { type: 'add', path: 'src/lib/x.ts' },
  ])).toEqual({ root: [{ type: 'add', path: 'new.txt' }], dirs: ['src', 'src/lib'] });
});

it('patches root rows and leaves the host order of the others', () => {
  const base = [{ name: 'a.txt', path: 'a.txt', kind: 'file' as const }, { name: 'src', path: 'src', kind: 'dir' as const }];
  expect(applyRootChanges(base, [{ type: 'add', path: 'new.txt' }, { type: 'change', path: 'a.txt' }])).toEqual([
    ...base,
    { name: 'new.txt', path: 'new.txt', kind: 'file' },
  ]);
  expect(applyRootChanges(base, [{ type: 'unlinkDir', path: 'src' }])).toEqual([base[0]]);
  expect(applyRootChanges(base, [{ type: 'add', path: 'src/nope.ts' }])).toBeNull();
});
