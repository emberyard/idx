import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import { TOP_BAR } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { TopBar } from '../shell/TopBar';

// ticket 1571: these fixtures hold chats idle for days; the tuck-away rule has its own tests (store/tuckAway.test.ts, sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

const now = Date.now();
const state = {
  recentLoad: { status: 'ready' as const, error: null },
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'Checkout app', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'a' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Alpha row', lastEventAt: now }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Beta row', lastEventAt: now - 1000 }),
  },
};

describe('IDX-1183 R3-06 sidebar keyboard', () => {
  it('Tab stops only on the nav and the selected chat; arrows stay inside each group', async () => {
    const { user } = renderWithIdx(
      <>
        <Sidebar />
        <main><div data-transcript-scroller tabIndex={-1} /><textarea aria-label="Message" /></main>
      </>,
      { state },
    );
    const newChat = screen.getByTestId('sidebar-new-chat');
    const search = screen.getByRole('button', { name: /^Search/ });
    const projects = screen.getByTestId('projects-head'); // the Projects label is a plain heading (the Projects row opens the page)
    const alpha = screen.getByRole('button', { name: /Alpha row/ });
    const beta = screen.getByRole('button', { name: /Beta row/ });
    const actions = within(alpha.closest('[data-chat-row]') as HTMLElement).getByRole('button', { name: 'Chat actions' });
    // New chat, Search and Projects are nav rows of one kind; the first holds the group's Tab stop.
    expect(newChat).toHaveAttribute('tabindex', '0');
    expect(search).toHaveAttribute('tabindex', '-1');
    expect(projects.tagName).toBe('SPAN');
    expect(projects).not.toHaveAttribute('tabindex');
    expect(alpha).toHaveAttribute('tabindex', '0');
    expect(actions).toHaveAttribute('tabindex', '-1');
    newChat.focus();
    await user.keyboard('{ArrowDown}');
    expect(search).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('nav-projects')).toHaveFocus();
    // The nav is New chat, Search and Projects; arrows stop at Projects.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('nav-projects')).toHaveFocus();
    await user.tab();
    expect(alpha).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(beta).toHaveFocus();
    // ticket 1264: an open group's + is there on hover, but never a Tab or arrow stop.
    expect(screen.queryByRole('button', { name: /New chat in Checkout app/ })?.getAttribute('tabindex') ?? '-1').toBe('-1');
    await user.keyboard('{ArrowRight}');
    expect(within(beta.closest('[data-chat-row]') as HTMLElement).getByRole('button', { name: 'Chat actions' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: 'Chat actions' })).toBeInTheDocument();
    await user.keyboard('{Escape}{Tab}');
    // The five foot icons are Tab stops after the chat list; then the page.
    expect(screen.getByTestId('nav-inbox')).toHaveFocus();
    for (let i = 0; i < 5; i++) await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }));
  });
});

describe('IDX-1183 R3-27 collapsed header', () => {
  it('hides New chat and search; the … menu has no New chat (one door: the sidebar button, the key, the palette)', async () => {
    const { user } = renderWithIdx(<TopBar />, { state: { ...state, sidebarOpen: false, view: 'chat' } });
    const bar = screen.getByRole('banner');
    // ticket 1581: the sidebar button is the window chrome's, not the header's.
    expect(within(bar).queryByRole('button', { name: 'Toggle sidebar' })).toBeNull();
    expect(within(bar).queryByRole('button', { name: 'New chat' })).toBeNull();
    expect(within(bar).queryByRole('button', { name: 'Search' })).toBeNull();
    // IDX-1259: the panel buttons replace the generic toggle (⌘J still toggles).
    expect(within(bar).queryByRole('button', { name: 'Toggle right panel' })).toBeNull();
    await user.click(within(bar).getByRole('button', { name: 'More: search, project tabs, window' }));
    expect(await screen.findByRole('menuitem', { name: /^Search/ })).toBeInTheDocument();
    // IDX-1207: the one entry with these words is New chat in terminal (the Start card of a terminal chat), not a second New chat.
    expect(screen.queryByRole('menuitem', { name: (n) => /New chat/.test(n) && !n.startsWith(TOP_BAR.copy.newTerminalChat) })).toBeNull();
  });
});
