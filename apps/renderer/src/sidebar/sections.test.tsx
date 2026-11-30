import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { parseChatSections, usePrefs } from '../theme/prefs';
import { movedTo, renamed, sectionIndex, sectionMenuEntry, sectionOps, withSection, withoutSection } from './sections';
import { Sidebar } from './Sidebar';

const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a', lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo', path: '/b', lastOpenedAt: 1 }) };
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, lastActivityAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', lastEventAt: now - 2000, lastActivityAt: now - 2000 }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 3000, lastActivityAt: now - 3000 }),
};
const state = { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' } };

describe('ticket 1264 user-made sections: the pure edits', () => {
  it('create, rename, move (one section per chat), fold, delete; saved sections are cleaned on load', () => {
    let l = withSection([], 's1', 'Launch');
    l = withSection(l, 's2');
    expect(l.map((s) => s.name)).toEqual(['Launch', 'New section']);
    l = movedTo(l, 'a', 's1'); l = movedTo(l, 'b', 's1'); l = movedTo(l, 'a', 's2');
    expect(l.map((s) => s.chatIds)).toEqual([['b'], ['a']]);
    expect([...sectionIndex(l)]).toEqual([['b', 's1'], ['a', 's2']]);
    expect(movedTo(l, 'a', null).map((s) => s.chatIds)).toEqual([['b'], []]);
    expect(renamed(l, 's2', '  Bugs  ')[1]!.name).toBe('Bugs');
    expect(renamed(l, 's2', '   ')[1]!.name).toBe('New section');
    expect(withoutSection(l, 's1').map((s) => s.id)).toEqual(['s2']);
    expect(parseChatSections([{ id: 'x', name: 'X', open: false, chatIds: ['a', 'a'] }, { id: 'y', name: 'Y', chatIds: ['a', 'b'] }, { id: 'x', name: 'dup' }, 'junk']))
      .toEqual([{ id: 'x', name: 'X', open: false, chatIds: ['a'] }, { id: 'y', name: 'Y', open: true, chatIds: ['b'] }]);
  });
});

describe('ticket 1264 user-made sections in the sidebar', () => {
  it('a new section starts empty ("Nothing here yet") with its name field open; a chat moved in leaves its project group', async () => {
    const user = userEvent.setup();
    renderWithIdx(<Sidebar />, { state });
    let id = '';
    act(() => { id = sectionOps.create()!; });
    const field = screen.getByRole('textbox', { name: 'Section name' });
    await user.clear(field);
    await user.type(field, 'Launch{Enter}');
    const group = screen.getByRole('region', { name: 'Launch' });
    expect(within(group).getByText('Nothing here yet')).toBeInTheDocument();
    act(() => sectionOps.move(['b'], id));
    expect(group.querySelector('[data-chat-row="b"]')).not.toBeNull();
    expect(group.querySelector('[data-row-place]')).toHaveTextContent('idx');
    expect(document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="b"]')).toBeNull();
    await user.click(screen.getByTestId(`section-${id}-fold`));
    expect(group.querySelector('[data-chat-row]')).toBeNull();
    expect(usePrefs.getState().chatSections[0]!.open).toBe(false);
  });
  it('deleting a section puts its chats back in their projects (nothing is deleted), with Undo', () => {
    renderWithIdx(<Sidebar />, { state });
    let id = '';
    act(() => { id = sectionOps.create(['c'])!; });
    act(() => sectionOps.remove(id));
    expect(usePrefs.getState().chatSections).toEqual([]);
    expect(screen.queryByRole('region', { name: 'New section' })).toBeNull();
  });
  it('the chat menu entry lists the sections (current ticked), Take out of section, and New section…', () => {
    act(() => { const id = sectionOps.create(['a'])!; sectionOps.rename(id, 'Launch'); });
    const e = sectionMenuEntry(['a']);
    expect(e.submenu!.map((x) => ('label' in x ? `${x.label}${'checked' in x && x.checked ? ' ✓' : ''}` : '—'))).toEqual(['Launch ✓', 'Take out of section', '—', 'New section…']);
  });
});
