import { size } from '@idx/tokens';
import { FILES_PANEL } from '#config';
import { describe, expect, it } from 'vitest';
import { FILE_ICON_THEME } from './fileIconMap.generated';
import { fileIconName, fileIconUrl, GENERIC_FILE_ICON, GENERIC_FOLDER_ICON, GENERIC_FOLDER_OPEN_ICON } from './fileIcon';

describe('fileIconName (ticket 1777)', () => {
  it.each([
    ['package.json', 'nodejs'],
    ['pnpm-lock.yaml', 'pnpm'],
    ['Dockerfile', 'docker'],
    ['index.ts', 'typescript'],
    ['App.tsx', 'react_ts'],
    ['types.d.ts', 'typescript-def'],
    ['.env.local', 'tune'],
    ['notes.zzzunknown', GENERIC_FILE_ICON],
    ['noextension-unknown', GENERIC_FILE_ICON],
  ])('file %s -> %s', (name, icon) => { expect(fileIconName(name)).toBe(icon); });

  it('a folder uses its name icon, the open one while expanded, else the generic folder', () => {
    expect(fileIconName('src', true, false)).toBe('folder-src');
    expect(fileIconName('src', true, true)).toBe('folder-src-open');
    expect(fileIconName('node_modules', true)).toBe('folder-node');
    expect(fileIconName('.git', true, true)).toBe('folder-git-open');
    expect(fileIconName('some-unknown-dir', true, false)).toBe(GENERIC_FOLDER_ICON);
    expect(fileIconName('some-unknown-dir', true, true)).toBe(GENERIC_FOLDER_OPEN_ICON);
  });

  it('every icon the map can answer is a bundled file, and the generic ones are bundled', () => {
    for (const n of [GENERIC_FILE_ICON, GENERIC_FOLDER_ICON, GENERIC_FOLDER_OPEN_ICON, 'nodejs', 'folder-src-open']) expect(fileIconUrl(n)).toMatch(/svg/);
    expect(fileIconUrl('not-an-icon')).toBe(fileIconUrl(GENERIC_FILE_ICON));
    expect(FILE_ICON_THEME.licence).toBe('MIT');
  });

  it('the tree width numbers match the size tokens', () => {
    expect(`${FILES_PANEL.tree.default}px`).toBe(size['file-tree']);
    expect(`${FILES_PANEL.tree.min}px`).toBe(size['file-tree-min']);
    expect(`${FILES_PANEL.tree.max}px`).toBe(size['file-tree-max']);
  });
});
