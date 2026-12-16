import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { size } from '@idx/tokens';
import { FILES_PANEL } from '#config';
import { describe, expect, it } from 'vitest';
import { FILE_ICON_THEME } from './fileIconMap.generated';
import { fileIconLightName, fileIconName, fileIconUrl, GENERIC_FILE_ICON, GENERIC_FOLDER_ICON, GENERIC_FOLDER_OPEN_ICON } from './fileIcon';

const lowered = (o: Record<string, string>) => Object.fromEntries(Object.keys(o).map((k) => [k.toLowerCase(), 1]));

describe('fileIconName (tickets 1777, 1794)', () => {
  it.each([
    ['package.json', 'nodejs'],
    ['pnpm-lock.yaml', 'pnpm'],
    ['Dockerfile', 'docker'],
    ['index.ts', 'typescript'],
    ['App.tsx', 'react_ts'],
    ['types.d.ts', 'typescript-def'],
    ['notes.zzzunknown', GENERIC_FILE_ICON],
    ['noextension-unknown', GENERIC_FILE_ICON],
  ])('file %s -> %s', (name, icon) => { expect(fileIconName(name)).toBe(icon); });

  // The upstream icon names (material-icon-theme 5.41.0 manifest), not ours.
  it.each([
    ['CLAUDE.md', 'claude'], ['AGENTS.md', 'agent'], ['GEMINI.md', 'gemini-ai'], ['copilot-instructions.md', 'copilot'], ['.cursorrules', 'cursor'],
    ['.clinerules', 'cline'], ['.mcp.json', 'json'], ['todo.md', 'todo'], ['TODO', GENERIC_FILE_ICON], ['pnpm-lock.yaml', 'pnpm'], ['bun.lockb', 'bun'],
    ['biome.json', 'biome'], ['vite.config.ts', 'vite'], ['x.test.ts', 'test-ts'], ['x.spec.tsx', 'test-jsx'], ['x.d.ts', 'typescript-def'],
    ['x.config.js', 'javascript'], ['Dockerfile', 'docker'], ['compose.yaml', 'docker'], ['.env.local', 'tune'], ['tsconfig.json', 'tsconfig'],
    ['README.md', 'readme'], ['LICENSE', 'license'], ['.gitignore', 'git'], ['Makefile', 'makefile'], ['x.rs', 'rust'], ['x.go', 'go'],
    ['x.py', 'python'], ['x.ipynb', 'jupyter'], ['x.svg', 'svg'], ['x.mp4', 'video'], ['x.zip', 'zip'], ['x.csv', 'table'], ['x.pdf', 'pdf'],
    ['x.html', 'html'], ['x.prisma', 'prisma'], ['x.graphql', 'graphql'], ['x.toml', 'toml'], ['x.lock', 'lock'], ['.nvmrc', 'nodejs'],
    ['.editorconfig', 'editorconfig'], ['x.vue', 'vue'], ['Cargo.toml', 'toml'], ['claude.md', 'claude'], ['Claude.MD', 'claude'],
    ['a/b/CLAUDE.md', 'claude'], ['x.unknownext', GENERIC_FILE_ICON],
  ])('file %s -> upstream icon %s', (name, icon) => { expect(fileIconName(name)).toBe(icon); });

  it.each([
    ['.claude', 'folder-claude'], ['.cursor', 'folder-cursor'], ['.gemini', 'folder-gemini-ai'], ['.github', 'folder-github'],
    ['.github/workflows', 'folder-gh-workflows'], ['.vscode', 'folder-vscode'], ['.idea', 'folder-intellij'], ['.agents', 'folder-robot'],
    ['prompts', 'folder-prompts'], ['src', 'folder-src'], ['test', 'folder-test'], ['__tests__', 'folder-test'], ['docs', 'folder-docs'],
    ['node_modules', 'folder-node'], ['public', 'folder-public'], ['scripts', 'folder-scripts'], ['_github', 'folder-github'],
    ['SRC', 'folder-src'], ['.codex', GENERIC_FOLDER_ICON], ['.windsurf', GENERIC_FOLDER_ICON],
  ])('folder %s -> upstream icon %s, open variant -open', (name, icon) => {
    expect(fileIconName(name, true)).toBe(icon);
    expect(fileIconName(name, true, true)).toBe(icon === GENERIC_FOLDER_ICON ? GENERIC_FOLDER_OPEN_ICON : `${icon}-open`);
  });

  it('light variants come from the upstream light tables only', () => {
    expect(fileIconLightName('pnpm-lock.yaml')).toBe('pnpm_light');
    expect(fileIconLightName('x.toml')).toBe('toml_light');
    expect(fileIconLightName('.cursorrules')).toBe('cursor_light');
    expect(fileIconLightName('.cursor', true)).toBe('folder-cursor_light');
    expect(fileIconLightName('.cursor', true, true)).toBe('folder-cursor-open_light');
    expect(fileIconLightName('CLAUDE.md')).toBeNull();
    expect(fileIconLightName('x.unknownext')).toBeNull();
  });

  it('matches every mapping of the installed upstream manifest (names, extensions, folders and their open and light forms)', () => {
    const dir = dirname(createRequire(import.meta.url).resolve('material-icon-theme/package.json'));
    const m = JSON.parse(readFileSync(join(dir, 'dist/material-icons.json'), 'utf8')) as Record<string, any>;
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version).toBe(FILE_ICON_THEME.version);
    const lightOpen = (v: string) => (v.endsWith('_light') ? `${v.slice(0, -6)}-open_light` : `${v}-open`);
    const bad: string[] = [];
    const check = (what: string, got: string | null, want: string) => { if (got !== want) bad.push(`${what}: ${got} != ${want}`); };
    for (const [k, v] of Object.entries<string>(m.fileNames)) if (!k.includes('/')) check(`name ${k}`, fileIconName(k), v);
    // An extension is reached through a file name that no whole-name key claims first.
    for (const [k, v] of Object.entries<string>(m.fileExtensions)) if (!(`x.${k}`.toLowerCase() in lowered(m.fileNames))) check(`ext ${k}`, fileIconName(`zz-unlisted.${k}`), v);
    for (const [k, v] of Object.entries<string>(m.folderNames)) { check(`folder ${k}`, fileIconName(k, true), v); check(`open ${k}`, fileIconName(k, true, true), `${v}-open`); }
    for (const [k, v] of Object.entries<string>(m.light.fileNames)) if (!k.includes('/')) check(`light name ${k}`, fileIconLightName(k), v);
    for (const [k, v] of Object.entries<string>(m.light.folderNames)) { check(`light folder ${k}`, fileIconLightName(k, true), v); check(`light open ${k}`, fileIconLightName(k, true, true), lightOpen(v)); }
    expect(bad.slice(0, 10)).toEqual([]);
    for (const n of new Set([GENERIC_FILE_ICON, GENERIC_FOLDER_ICON, GENERIC_FOLDER_OPEN_ICON, ...Object.values<string>(m.fileNames), ...Object.values<string>(m.fileExtensions), ...Object.values<string>(m.folderNames).flatMap((v) => [v, `${v}-open`])])) {
      expect(existsSync(join(dirname(new URL(import.meta.url).pathname), '../assets/file-icons/material', `${n}.svg`)), n).toBe(true);
    }
  });

  it('the notices entry carries the same theme version', () => {
    const roots = readFileSync(join(dirname(new URL(import.meta.url).pathname), '../../../desktop/src/notices/roots.ts'), 'utf8');
    expect(roots).toContain(`name: 'Material Icon Theme (file icons)', version: '${FILE_ICON_THEME.version}'`);
  });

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
