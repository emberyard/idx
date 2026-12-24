import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { PINNED_MARK } from '#config';

// ticket 1744: every project row and chat row has the same right-hand slots at all times; hover changes opacity only, never layout.
const now = Date.now();
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30, quick: false }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20, quick: false }),
  p3: makeProject({ id: 'p3', name: 'empty', kind: 'repo', path: '/code/empty', lastOpenedAt: 10, quick: false }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 3_600_000, pinned: true } as never),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Hero copy', lastEventAt: now - 86_400_000 }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Notes', lastEventAt: now - 9 * 86_400_000 }),
};
const state = { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2', 'p3'], activeSessionByProject: { p1: 'a' }, nav: { ...DEFAULT_NAV, expanded: ['p1'] } } as never;
const projectRows = () => [...document.querySelectorAll<HTMLElement>('[data-project-row]')];

describe('ticket 1744: fixed right-hand slots', () => {
  it('every project row has a New chat cell (R2) and a menu cell (R1), with or without an age, in the same order', () => {
    renderWithIdx(<Sidebar />, { state });
    const rows = projectRows();
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      const trailing = r.querySelector('[data-row-trailing]')!;
      expect(trailing).not.toBeNull();
      const slots = [...trailing.querySelectorAll('[data-slot]')].map((s) => s.getAttribute('data-slot'));
      expect(slots).toEqual(['more']);
      expect(trailing.querySelector('[data-r2-action] [data-testid="row-new-chat"]')).not.toBeNull(); // ticket 1757: the pen is the R2 cell, the menu the R1 cell, both hover-only over the fixed columns
      expect(trailing.querySelector('[data-slot="more"] button[aria-label="Project actions"]')).not.toBeNull();
      expect(r.querySelector('[data-row-find]')).toBeNull(); // the second "chats" icon is gone
    }
  });
  it('a chat row has ONE right slot (the project rows\' menu column): the pin shows there at rest and gives way to the menu, an unpinned chat leaves it empty', () => {
    renderWithIdx(<Sidebar />, { state });
    const pinned = document.querySelector('[data-chat-row="a"]')!;
    const plain = document.querySelector('[data-chat-row="b"]')!;
    for (const r of [pinned, plain]) {
      expect([...r.querySelectorAll('[data-row-trailing] [data-slot]')].map((s) => s.getAttribute('data-slot'))).toEqual(['more']);
      expect(r.querySelector('[data-slot="more"] button[aria-label="Chat actions"]')).not.toBeNull();
    }
    expect(pinned.querySelector(`[data-row-meta] [data-r1] [aria-label="${PINNED_MARK.label}"]`)).not.toBeNull();
    expect(plain.querySelector(`[aria-label="${PINNED_MARK.label}"]`)).toBeNull();
    expect(pinned.querySelector('[data-row-meta] [data-row-end]')).not.toBeNull();
  });
  it('hover changes no layout: the row and its slots keep their classes, the age stays, no reveal hides it', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state });
    const row = projectRows()[1]!;
    const snap = () => [row, ...row.querySelectorAll('[data-slot], [data-row-trailing], [data-row-body], [data-project-age], [data-row-end]')].map((e) => `${e.tagName}.${e.className}`).join('|');
    const before = snap();
    expect(row.querySelector('[data-row-body]')).not.toHaveAttribute('data-reveal-narrow');
    await user.hover(row.querySelector('[data-project-open]')!);
    expect(snap()).toBe(before);
    expect(row.querySelector('[data-row-end]')!.closest('[data-reveal-out]')).toBeNull();
    // the menu slot is opacity-only: it is a kit reveal inside the row's group, never display or width
    expect(row.querySelector('[data-slot="more"]')).toHaveAttribute('data-reveal');
    expect(screen.getAllByRole('button', { name: 'Project actions' }).length).toBe(projectRows().length);
  });
});
