import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { layoutFromWire, layoutToWire } from '../host/client';
import { ProjectStrip } from '../shell/ProjectStrip';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createActions } from '../store/actions';
import { DEFAULT_NAV, effectiveProjectSort, navFromSaved } from '../store/nav';
import { createIdxStore } from '../store/store';
import { moveTab, sharedProjectOrder } from './projectOrder';

const projects = {
  a: makeProject({ id: 'a', name: 'alpha', kind: 'repo' }),
  b: makeProject({ id: 'b', name: 'beta', kind: 'repo' }),
  c: makeProject({ id: 'c', name: 'gamma', kind: 'repo' }),
  p: makeProject({ id: 'p', name: 'pinned', kind: 'repo', pinned: true }),
};
const nav = (projectSort: 'recent' | 'manual' | null, order: string[]) => ({ projectSort, order: { projects: order, chats: {} } });

describe('IDX-383 one project order for the tab strip and the sidebar', () => {
  it('the default is Recent until a project is moved; then Manual; a choice wins', () => {
    expect(effectiveProjectSort(nav(null, []))).toBe('recent');
    expect(effectiveProjectSort(nav(null, ['b']))).toBe('manual');
    expect(effectiveProjectSort(nav('recent', ['b']))).toBe('recent');
  });
  it('pinned first, then your order (Manual) or the place\'s own order (Recent)', () => {
    expect(sharedProjectOrder(['a', 'b', 'p', 'c'], projects, nav('manual', ['c', 'a']))).toEqual(['p', 'c', 'a', 'b']);
    expect(sharedProjectOrder(['a', 'b', 'p', 'c'], projects, nav('recent', ['c', 'a']))).toEqual(['p', 'a', 'b', 'c']);
  });
  it('a tab dropped in the strip makes the same move as the sidebar (one manual list) and switches to Manual', () => {
    const store = createIdxStore('w1', { projects, windowProjectIds: ['a', 'b', 'c'] });
    const actions = createActions(createFakeHost({}), store);
    moveTab(actions, ['a', 'b', 'c'], projects, 'c', 0);
    expect(store.getState().nav.projectSort).toBe('manual');
    expect(sharedProjectOrder(['a', 'b', 'c'], projects, store.getState().nav)).toEqual(['c', 'a', 'b']);
    // The sidebar's Move up on the same list moves the same order.
    actions.moveManual({ kind: 'projects' }, ['c', 'a', 'b'], 'b', 'up');
    expect(sharedProjectOrder(['a', 'b', 'c'], projects, store.getState().nav)).toEqual(['c', 'b', 'a']);
  });
  it('the order and the Sort choice survive a relaunch (saved with the window layout)', () => {
    const saved = JSON.parse(JSON.stringify({ ...DEFAULT_NAV, projectSort: 'manual', order: { projects: ['c', 'a'], chats: {} } }));
    const back = navFromSaved(saved);
    expect(back.projectSort).toBe('manual');
    expect(back.order.projects).toEqual(['c', 'a']);
    expect(navFromSaved({ projectSort: 'sideways' }).projectSort).toBeNull();
    const wire = layoutToWire({ sidebarOpen: true, rightPanel: { open: false, tab: 'files' }, nav: back });
    expect(layoutFromWire(wire).nav).toEqual(back);
  });
  it('the strip renders in the shared order; a tab\'s hover text is its name and folder (ticket 631: what tabs are is in the guide)', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    renderWithIdx(<ProjectStrip />, { state: { projects, windowProjectIds: ['a', 'b', 'c'], activeProjectId: 'a', nav: { ...DEFAULT_NAV, ...nav('manual', ['c']) } } });
    const tabs = within(screen.getByRole('tablist', { name: 'Projects' })).getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('data-strip-tab'))).toEqual(['c', 'a', 'b']);
    vi.useFakeTimers();
    fireEvent.pointerEnter(tabs[0]!.parentElement!);
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByRole('tooltip').textContent ?? '').toMatch(/\S+\s+\S+/);
    vi.useRealTimers();
    act(() => {});
    vi.unstubAllGlobals();
  });
});
