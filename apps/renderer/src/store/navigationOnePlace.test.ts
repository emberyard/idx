import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SHORTCUTS } from '#config';
import { describe, expect, it } from 'vitest';

/*
 * Navigation has one place for each idea. This reads the renderer source and fails when a retired route or a second door comes back:
 * the old board view, a second file tree, a top-bar Needs you button, a New chat door beyond the sidebar button, the key and the palette.
 */
const ROOT = join(__dirname, '..');
const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : sources(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});
const text = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const code = (rel: string): string => text(rel).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

describe('one landing place', () => {
  it('the old board view id and action are gone from the renderer', () => {
    const offenders = sources(ROOT).filter((f) => /cockpit/i.test(code(relative(ROOT, f)))).map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });
  it('⌘⇧H opens the Inbox and no other shortcut shares it; ⌘0 stays Projects', () => {
    expect(SHORTCUTS.find((s) => s.id === 'inbox.go')!.keys).toContain('mod+shift+h');
    expect(SHORTCUTS.find((s) => s.id === 'projects.go')!.keys).toEqual(['mod+0']);
    expect(SHORTCUTS.filter((s) => (s.keys as readonly string[]).includes('mod+shift+h'))).toHaveLength(1);
  });
});

describe('Needs you has one canonical place', () => {
  it('the top bar draws no Needs you pill; only the sidebar toggle carries the count, and only while no sidebar is on screen', () => {
    const bar = code('shell/TopBar.tsx');
    expect(bar).not.toMatch(/needs-you-count|NeedsYouCount/);
    expect(bar).toMatch(/sidebar-toggle-badge/);
    expect(bar).toMatch(/docked \|\| rail \? 0/);
  });
});

describe('files are browsed in one place', () => {
  it('the file tree is drawn only by the Files panel', () => {
    const users = sources(ROOT).filter((f) => /from '\.\.?\/(panel\/)?FileTree'/.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f));
    expect(users).toEqual(['panel/FilesView.tsx']);
  });
});

describe('New chat doors: the sidebar button, the key, the palette, and the mark on a project row', () => {
  // Ticket 1557 (owner, 30 Nov 2026): a project row carries its own New chat mark, always visible (faint at rest). The other doors stay closed.
  it('a project row has the mark; no project-menu row and no top-bar menu row starts a chat', () => {
    expect(code('sidebar/ProjectRow.tsx')).toMatch(/newChat=\{/); // ticket 1757: the pen shows on hover (no more always-on mark)
    expect(code('sidebar/ThisProject.tsx')).toMatch(/newChat=\{/); // ticket 1744: the same mark, in the same slot, on the project's own header
    expect(code('shell/placeMenu.ts')).not.toMatch(/id: 'new-chat'/);
    expect(code('shell/TopBar.tsx')).not.toMatch(/app-new-chat/);
  });
});

describe('Archive is the one way to take a chat out of view', () => {
  it('the chat actions builder never offers Put away', () => {
    expect(code('chat/chatActions.ts')).not.toMatch(/add\('putAway'/);
  });
});
