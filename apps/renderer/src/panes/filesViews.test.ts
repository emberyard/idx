import { beforeEach, expect, test, vi } from 'vitest';
import { PANES } from '#config';
import { paneOfTab, viewInSavedLayout } from './filesViews';
import { allPanes, parseLayout } from './paneLayout';

const saved = (...tabs: string[]) => ({ columns: tabs.map((t, i) => ({ id: `c${i}`, size: 1, stacks: [{ id: `s${i}`, tabs: [t], active: t, size: 1 }] })) });

beforeEach(() => { localStorage.clear(); vi.resetModules(); });

test('old Changes, Reports and Opened panes are read as Files, once', () => {
  expect(['diff', 'reports', 'details', 'files', 'browser'].map((t) => paneOfTab(t as never))).toEqual(['files', 'files', 'files', 'files', 'browser']);
  expect(allPanes(parseLayout(saved('browser', 'diff', 'files', 'details')))).toEqual(['browser', 'files']);
  expect(viewInSavedLayout(saved('files', 'diff'))).toBe('changes');
  expect(viewInSavedLayout(saved('reports'))).toBe('reports');
  expect(viewInSavedLayout(saved('details'))).toBe('opened');
  expect(viewInSavedLayout(saved('files', 'details'))).toBeNull();
});

test('the view an old layout had open is kept, a chosen view wins, and the stored layout is left as it was', async () => {
  const layouts = JSON.stringify({ 'chat:a': saved('diff'), 'chat:b': saved('reports'), 'chat:c': saved('terminal') });
  localStorage.setItem(PANES.storageKey, layouts);
  localStorage.setItem(PANES.filesViewKey, JSON.stringify({ 'chat:b': 'files' }));
  const { usePaneStore, filesViewOf } = await import('./paneStore');
  expect(['chat:a', 'chat:b', 'chat:c'].map(filesViewOf)).toEqual(['changes', 'files', 'files']);
  expect(allPanes(usePaneStore.getState().get('chat:a'))).toEqual(['files']);
  expect(localStorage.getItem(PANES.storageKey)).toBe(layouts);
  expect(JSON.parse(localStorage.getItem(PANES.filesViewKey)!)).toEqual({ 'chat:a': 'changes', 'chat:b': 'files' });
});
