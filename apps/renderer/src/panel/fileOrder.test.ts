import { describe, expect, it } from 'vitest';
import type { FileNode } from '../host/rpc';
import { nestNodes, sortNodes } from './fileOrder';

const f = (name: string, mtimeMs = 0): FileNode => ({ name, path: name, kind: 'file', mtimeMs });
const d = (name: string, mtimeMs = 0): FileNode => ({ name, path: name, kind: 'dir', mtimeMs });
const shape = (g: ReturnType<typeof nestNodes>): Record<string, string[]> => Object.fromEntries(g.map((x) => [x.node.name, x.nested.map((n) => n.name)]));

describe('ticket 1789: file nesting', () => {
  it('puts lock files under package.json, tests and typings under their file, tsconfig.* under tsconfig.json', () => {
    const g = nestNodes([f('README.md'), f('package.json'), f('pnpm-lock.yaml'), f('yarn.lock'), f('tsconfig.json'), f('tsconfig.build.json'), f('x.ts'), f('x.test.ts'), f('x.d.ts'), f('y.tsx'), f('y.spec.tsx'), f('lone.test.ts')], true);
    expect(shape(g)).toEqual({
      'README.md': [], 'package.json': ['pnpm-lock.yaml', 'yarn.lock'], 'tsconfig.json': ['tsconfig.build.json'], 'x.ts': ['x.test.ts', 'x.d.ts'], 'y.tsx': ['y.spec.tsx'], 'lone.test.ts': [],
    });
  });
  it('keeps the order of the list: a parent stays where it was', () => {
    expect(nestNodes([f('a.md'), f('x.ts'), f('b.md'), f('x.test.ts')], true).map((x) => x.node.name)).toEqual(['a.md', 'x.ts', 'b.md']);
  });
  it('nests nothing when the child has no parent beside it, when the entry is a folder or a link, or when switched off (a flat list)', () => {
    expect(shape(nestNodes([f('x.test.ts'), f('pnpm-lock.yaml')], true))).toEqual({ 'x.test.ts': [], 'pnpm-lock.yaml': [] });
    expect(shape(nestNodes([d('x.ts'), f('x.test.ts')], true))).toEqual({ 'x.ts': [], 'x.test.ts': [] });
    expect(shape(nestNodes([f('package.json'), { ...f('yarn.lock'), link: { target: 'z', outside: false, broken: false } }], true))).toEqual({ 'package.json': [], 'yarn.lock': [] });
    expect(shape(nestNodes([f('package.json'), f('pnpm-lock.yaml')], false))).toEqual({ 'package.json': [], 'pnpm-lock.yaml': [] });
  });
  it('a file that is itself a parent stays at the top (no chains), and a name matches without regard to case', () => {
    expect(shape(nestNodes([f('a.js'), f('a.test.js'), f('a.js.map')], true))).toEqual({ 'a.js': ['a.test.js', 'a.js.map'] });
    expect(shape(nestNodes([f('Package.JSON'), f('PNPM-LOCK.YAML')], true))).toEqual({ 'Package.JSON': ['PNPM-LOCK.YAML'] });
  });
  it('a name with regular-expression characters in it is read as text', () => {
    expect(shape(nestNodes([f('a+b.ts'), f('a+b.test.ts'), f('aab.test.ts')], true))).toEqual({ 'a+b.ts': ['a+b.test.ts'], 'aab.test.ts': [] });
  });
});

describe('ticket 1789: sort', () => {
  const list = [f('b.ts', 2), f('a.md', 3), d('zeta', 1), d('alpha', 9), f('c.css', 1), f('a10.txt', 0), f('a2.txt', 0)];
  const names = (by: 'name' | 'type' | 'modified') => sortNodes(list, by).map((n) => n.name);
  it('folders first in type and modified', () => {
    for (const by of ['type', 'modified'] as const) expect(names(by).slice(0, 2).sort()).toEqual(['alpha', 'zeta']);
  });
  it('name: the order the host listed (folders first, then A to Z), untouched', () => {
    const host = [d('alpha'), d('zeta'), f('a.md'), f('b.ts')];
    expect(sortNodes(host, 'name').map((n) => n.name)).toEqual(['alpha', 'zeta', 'a.md', 'b.ts']);
    expect(sortNodes(host, 'name')).not.toBe(host);
  });
  it('type: by extension, then name', () => {
    expect(names('type').slice(2)).toEqual(['c.css', 'a.md', 'b.ts', 'a2.txt', 'a10.txt']);
  });
  it('modified: newest first (the folders too), a file with no time last', () => {
    expect(names('modified')).toEqual(['alpha', 'zeta', 'a.md', 'b.ts', 'c.css', 'a2.txt', 'a10.txt']);
  });
  it('does not change the list it was given', () => {
    const before = list.map((n) => n.name);
    sortNodes(list, 'modified');
    expect(list.map((n) => n.name)).toEqual(before);
  });
});
