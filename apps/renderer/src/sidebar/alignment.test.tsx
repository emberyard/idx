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
  it('ticket 2030: a project line keeps the tree step; a chat row starts its mark one 24 px step in', () => {
    renderWithIdx(<Sidebar />, { state: chats(2) });
    const project = document.querySelector('[data-project-row="p1"] [data-kit="row"] > button')!;
    const chat = document.querySelector('[data-chat-row="c0"] > button')!;
    expect(project.className).toContain('ms-(--spacing-tree-indent)');
    expect(chat.className.split(' ')).toContain('ms-6');
  });

  it('ticket 2053: a quiet chat row keeps only its time at its right, so the title takes the rest', () => {
    renderWithIdx(<Sidebar />, { state: chats(2) });
    const meta = document.querySelector('[data-chat-row="c0"] [data-row-meta]')!;
    expect(meta.querySelector('[data-age]')).not.toBeNull();
    expect(meta.textContent).toBe(meta.querySelector('[data-age]')!.textContent);
    expect(document.querySelector('[data-chat-row="c0"] [data-row-end]')).toBeNull();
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
    expect(line).toHaveTextContent('4 more');
  });
  it('ticket 2030: the count is on the project line itself, not a row under its chats', () => {
    renderWithIdx(<Sidebar />, { state: chats(9) });
    expect(screen.getByTestId('all-chats-line-p1').closest('[data-kit="row"]')).toBe(document.querySelector('[data-project-row="p1"] [data-kit="row"]'));
  });
});

describe('ticket 1757: the shelf headers keep + and one ⋯ menu', () => {
  it('ticket 2030: Projects: add a folder, the Projects page and the menu (new scratch folder, the sorts)', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: chats(1) });
    const head = screen.getByTestId('projects-head');
    expect(within(head).getByTestId('projects-add')).toBeInTheDocument();
    expect(within(head).getByTestId('projects-page')).toBeInTheDocument();
    await user.click(within(head).getByTestId('projects-head-menu'));
    expect(await screen.findByRole('menuitem', { name: new RegExp(ACTION_COPY.newSandbox) })).toBeInTheDocument();
  });
});
