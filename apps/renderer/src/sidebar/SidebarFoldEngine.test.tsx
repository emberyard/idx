import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { SidebarFoldEngine } from './SidebarFoldEngine';

const state = { projects: { p1: makeProject({ id: 'p1', kind: 'folder' }), p2: makeProject({ id: 'p2', kind: 'folder' }), p3: makeProject({ id: 'p3', kind: 'folder' }) }, nav: { ...DEFAULT_NAV, expanded: ['p1'] } };

describe('ticket 1791: a chat folds the sidebar project rows (idx_sidebar_projects_fold)', () => {
  it('open with no names expands every project row; closed collapses them all', () => {
    const client = createFakeHost({});
    const { store } = renderWithIdx(<SidebarFoldEngine />, { client, state });
    act(() => { client.emit('ui.sidebarProjectsFold', { open: true }); });
    expect([...store.getState().nav.expanded].sort()).toEqual(['p1', 'p2', 'p3']);
    act(() => { client.emit('ui.sidebarProjectsFold', { open: false }); });
    expect(store.getState().nav.expanded).toEqual([]);
  });
  it('named projects only: the others keep their fold', () => {
    const client = createFakeHost({});
    const { store } = renderWithIdx(<SidebarFoldEngine />, { client, state });
    act(() => { client.emit('ui.sidebarProjectsFold', { open: true, projectIds: ['p2'] }); });
    expect([...store.getState().nav.expanded].sort()).toEqual(['p1', 'p2']);
    act(() => { client.emit('ui.sidebarProjectsFold', { open: false, projectIds: ['p1'] }); });
    expect(store.getState().nav.expanded).toEqual(['p2']);
  });
});
