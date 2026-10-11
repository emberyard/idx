import { describe, expect, it } from 'vitest';
import { applyCompletion, detectTrigger, flattenTree, terminalCommand } from './trigger';

it('detects @ anywhere after whitespace and / only at the start', () => {
  expect(detectTrigger('fix @gre', 8)).toEqual({ kind: '@', query: 'gre', start: 4, end: 8 });
  expect(detectTrigger('/rev', 4)).toEqual({ kind: '/', query: 'rev', start: 0, end: 4 });
  expect(detectTrigger('a/b', 3)).toBeNull();
  expect(detectTrigger('mail@x', 6)).toBeNull();
});
it('applies completions with a trailing space', () => {
  expect(applyCompletion('fix @gre now', { kind: '@', query: 'gre', start: 4, end: 8 }, '@greet.js')).toEqual({ text: 'fix @greet.js now', caret: 13 });
  expect(applyCompletion('fix @gre', { kind: '@', query: 'gre', start: 4, end: 8 }, '@greet.js')).toEqual({ text: 'fix @greet.js ', caret: 14 });
});
it('flattens trees and spots terminal-only commands', () => {
  expect(flattenTree([{ name: 'src', path: 'src', kind: 'dir', children: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }] }])).toEqual(['src', 'src/a.ts']);
  expect(terminalCommand('/login')).toBe('login');
  expect(terminalCommand('/review this')).toBeNull();
});

it('directory completions keep the @ picker open one level down', async () => {
  const { applyCompletion: apply, detectTrigger: detect } = await import('./trigger');
  const t = detect('see @sr', 7)!;
  const r = apply('see @sr', t, '@src/');
  expect(r).toEqual({ text: 'see @src/', caret: 9 });
  expect(detect(r.text, r.caret)).toMatchObject({ kind: '@', query: 'src/' });
});

describe('ranking and terminal-only (composer menus)', () => {
  it('rankCommands: name matches first, description-only matches after, duplicates once, CLI order on ties', async () => {
    const { rankCommands } = await import('./trigger');
    const cmds = [
      { name: 'review', description: 'Review a PR' }, { name: 'compact', description: 'Free context' },
      { name: 'review', description: 'project override' }, { name: 'init', description: 'review setup' },
    ];
    expect(rankCommands(cmds, '', 10).map((c) => c.name)).toEqual(['review', 'compact', 'init']);
    expect(rankCommands(cmds, 'rev', 10).map((c) => c.name)).toEqual(['review', 'init']);
  });
  it('rankPaths prefers a file-name match and shorter paths', async () => {
    const { rankPaths } = await import('./trigger');
    const paths = ['docs/button-notes/readme.md', 'src/components/Button.tsx', 'Button.test.tsx'];
    expect(rankPaths(paths, 'button', 10, (p) => p)[0]).toBe('Button.test.tsx');
    expect(rankPaths(paths, 'butn', 10, (p) => p)).toContain('src/components/Button.tsx');
  });
  it('terminalCommand: config list or host-flagged names, alone on the line', async () => {
    const { terminalCommand } = await import('./trigger');
    expect(terminalCommand('/login')).toBe('login');
    expect(terminalCommand('/statusline', new Set(['statusline']))).toBe('statusline');
    expect(terminalCommand('/statusline')).toBeNull();
    expect(terminalCommand('/login now please')).toBeNull();
  });
});
