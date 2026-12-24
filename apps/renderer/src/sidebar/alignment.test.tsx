import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { ACTION_COPY } from '#config';

/*
 * ticket 1757 (alignment pass): both shelves share one 24 px indent ladder, every row's right edge is the same two fixed columns (R2 mark, R1 time),
 * the "N more chats" line exists only when chats are hidden, and the shelf headers keep + with a menu for the rest.
 */
const now = Date.now();
const MIN = 60_000;
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }) };
const chats = (n: number, loose = 0) => {
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (let i = 0; i < n; i++) sessions[`c${i}`] = makeSession({ id: `c${i}`, projectId: 'p1', title: `Chat ${i}`, lastEventAt: now - i * MIN, lastActivityAt: now - i * MIN });
  return { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], nav: { ...DEFAULT_NAV, expanded: ['p1'] }, _loose: loose } as never;
};

describe('ticket 1757: one indent ladder and two fixed right columns', () => {
  it('a project line sits one level in; a chat under an open project two levels in (24 px steps from the same token)', () => {
    renderWithIdx(<Sidebar />, { state: chats(2) });
    const project = document.querySelector('[data-project-row="p1"] [data-kit="row"] > button')!;
    const chat = document.querySelector('[data-chat-row="c0"] > button')!;
    expect(project.className).toContain('ms-(--spacing-tree-indent)');
    expect(chat.className).toContain('ms-[calc(var(--spacing-tree-indent)*2)]');
  });

  it('every kind of row ends in the same fixed columns: R2 (mark) then R1 (time or count)', () => {
    renderWithIdx(<Sidebar />, { state: chats(2) });
    const cols = (row: Element) => {
      const end = row.querySelector('[data-row-meta] [data-row-end]')!;
      expect(end).not.toBeNull();
      return [...end.children].map((c) => c.getAttribute('data-r2') !== null ? 'r2' : c.getAttribute('data-r1') !== null ? 'r1' : '?');
    };
    expect(cols(document.querySelector('[data-project-row="p1"] [data-kit="row"]')!)).toEqual(['r2', 'r1']);
    // ticket 1801: a quiet chat has no mark, so its empty R2 column goes to the title; the time column (R1) stays on the same right edge.
    expect(cols(document.querySelector('[data-chat-row="c0"]')!)).toEqual(['r1']);
  });

  it('the hover actions are an overlay: the row body never narrows for them (titles are not starved)', () => {
    renderWithIdx(<Sidebar />, { state: chats(2) });
    const row = document.querySelector('[data-chat-row="c0"]')!;
    expect(row.querySelector('[data-row-trailing]')!.className).toContain('absolute');
    expect(row.querySelector('[data-row-body]')).not.toHaveAttribute('data-reveal-narrow');
  });
});

describe('ticket 1757: "N more chats" only when chats are hidden', () => {
  it('no line when every chat is listed', () => {
    renderWithIdx(<Sidebar />, { state: chats(3) });
    expect(screen.queryByTestId('all-chats-line-p1')).toBeNull();
  });
  it('a line that counts exactly the hidden chats when the cap hides some', () => {
    renderWithIdx(<Sidebar />, { state: chats(9) });
    const line = screen.getByTestId('all-chats-line-p1');
    expect(line).toHaveAttribute('data-hidden-count', '4');
    expect(line).toHaveTextContent('4 more chats');
  });
  it('ticket 1767: the line starts at the chat icon column: its empty leading slot keeps its text on the one text edge (ticket 1903), same indent as the chat rows', () => {
    renderWithIdx(<Sidebar />, { state: chats(9) });
    const line = screen.getByTestId('all-chats-line-p1');
    expect(line.querySelector('[data-row-leading]')?.textContent).toBe('');
    const chat = document.querySelector('[data-chat-row="c0"] > button')!;
    expect(line.className).toContain('ms-[calc(var(--spacing-tree-indent)*2)]');
    expect(chat.className).toContain('ms-[calc(var(--spacing-tree-indent)*2)]');
  });
});

describe('ticket 1757: the shelf headers keep + and one ⋯ menu', () => {
  it('Projects: + adds a folder, the menu holds the Projects page, New sandbox and the sorts', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: chats(1) });
    const head = screen.getByTestId('projects-head');
    expect(within(head).getByTestId('projects-add')).toBeInTheDocument();
    expect(within(head).queryByTestId('projects-page')).toBeNull();
    expect(within(head).queryByTestId('sidebar-new-sandbox')).toBeNull();
    await user.click(within(head).getByTestId('projects-head-menu'));
    for (const name of [/Projects/, new RegExp(ACTION_COPY.newSandbox)]) expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
  });
});
