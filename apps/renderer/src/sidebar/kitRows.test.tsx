import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { LAYOUT } from '#config';
import { DEFAULT_SIZES, sidebarWidthFor } from '../shell/layout';
import { BranchBadge } from '../chat/branchBadge';
import { Sidebar } from './Sidebar';

/** ticket 1164 (K2): the sidebar's rows are the kit `Row`, and the narrow window keeps more of a chat title. */
const now = Date.now();
const state = {
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }) },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, createdAt: now - 1000 }),
    c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000, status: 'needs_you' }),
  },
  attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })],
  activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'] as string[],
};

describe('sidebar rows are the kit Row', () => {
  it('nav, chat and project rows all carry data-kit="row" with their data hooks', () => {
    renderWithIdx(<Sidebar />, { state });
    const kit = (sel: string) => document.querySelector(sel);
    expect(kit('[data-chat-row="a"]')).toHaveAttribute('data-kit', 'row');
    expect(screen.getByTestId('sidebar-new-chat').closest('[data-kit="row"]')).toHaveAttribute('data-variant', 'nav'); // design v5: New chat is a nav row like Search
    expect(kit('[data-project-row="p2"] [data-kit="row"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Search/ }).closest('[data-kit="row"]')).toHaveAttribute('data-variant', 'nav');
    const chat = screen.getByRole('button', { name: /^Fix login/ }).closest('[data-kit="row"]');
    // Top-level menu labels and list labels share the 8 px inset. A nested chat indents its control only.
    // IDX-1259: chat rows are 32 px (md), legible but not bloated.
    expect(chat).toHaveAttribute('data-size', 'md');
    const nav = document.querySelector('[data-sidebar-edge] nav, [data-sidebar-edge] .pl-3');
    expect(nav).not.toBeNull();
    const scroller = document.querySelector('[data-sidebar-edge] .scroll-overlay'); // IDX-1236: the list scrolls through the scroll-overlay utility (stable gutter)
    expect(scroller?.className).toContain('pr-2'); // design v5: 12 px on the left, 8 on the right
    expect(scroller?.className).not.toContain('px-4');
    const control = chat?.querySelector(':scope > button');
    expect(control?.className ?? '').toContain('ms-[calc(var(--spacing-tree-indent)*2)]') // ticket 1757: a chat under an open project is two levels in;
    const menu = chat?.querySelector('[data-row-trailing] button');
    expect(menu?.getAttribute('aria-label') ?? menu?.textContent ?? '').toMatch(/Chat actions|actions/i);
    expect(menu?.className ?? '').not.toContain('spacing-tree-indent');
  });
});

describe('a narrow window keeps more of a chat title', () => {
  it('an undragged sidebar under 1100 is the narrow width (224), a dragged one is kept', () => {
    expect(sidebarWidthFor(DEFAULT_SIZES.sidebar, 1024)).toBe(LAYOUT.sidebar.narrow);
    expect(LAYOUT.sidebar.narrow).toBeGreaterThan(LAYOUT.sidebar.min);
    expect(sidebarWidthFor(LAYOUT.sidebar.min, 1024)).toBe(LAYOUT.sidebar.min);
  });
  it('the branch chip ends in an ellipsis (its text is a truncating box inside the chip)', async () => {
    const client = createFakeHost({ 'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'feat/IDX-1164-kit-sidebar-inbox-panel', worktree: false, dirty: false, ahead: null, behind: null, copy: false }] }) });
    renderWithIdx(<BranchBadge sessionId="s1" />, { client });
    const chip = await screen.findByText(/feat\/IDX-1164/);
    // The text sits in its own truncating box: a flex box that holds bare text clips it without an ellipsis.
    expect(chip.className).toMatch(/(^|\s)truncate(\s|$)/);
    expect(chip.parentElement).toHaveAttribute('aria-description', expect.stringContaining('feat/IDX-1164'));
  });
});
