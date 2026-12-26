import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { runFoldAllInRegion } from '../store/foldRegions';
import { Sidebar } from './Sidebar';

const now = Date.now();
function seed() {
  const projects = { a: makeProject({ id: 'a', name: 'Alpha', kind: 'repo', path: '/a' }), b: makeProject({ id: 'b', name: 'Beta', kind: 'repo', path: '/b' }) };
  const sessions = { s1: makeSession({ id: 's1', projectId: 'a', title: 'One', titleSource: 'user', createdAt: now, lastEventAt: now, lastActivityAt: now }) };
  return { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: null, windowProjectIds: ['a', 'b'], attention: [] };
}
describe('ticket 1769: Collapse all / Expand all (ticket 2030: in the list menu and on the two keys)', () => {
  it('the two keys act from a sidebar focus that is not a project row', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: seed() as never });
    act(() => store.setState({ nav: { ...store.getState().nav, expanded: ['a', 'b'] } }));
    const outside = document.querySelector<HTMLElement>('nav[data-sidebar-edge] footer button, nav[data-sidebar-edge] [data-section-toggle="chats"]')!;
    act(() => outside.focus());
    expect(runFoldAllInRegion(false)).toBe(true);
    expect(store.getState().nav.expanded).toEqual([]);
    expect(runFoldAllInRegion(true)).toBe(true);
    expect([...store.getState().nav.expanded].sort()).toEqual(['a', 'b']);
  });
  it('focus outside the sidebar is left to the chat', () => {
    renderWithIdx(<Sidebar />, { state: seed() as never });
    expect(runFoldAllInRegion(false, document.body)).toBe(false);
  });
});
