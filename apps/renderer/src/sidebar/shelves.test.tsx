import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_COLUMN } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { DEFAULT_NAV } from '../store/nav';
import { useForcedOpen } from './columnSections';
import { Sidebar } from './Sidebar';

/** ticket 1746 (phase 1): labelled shelves, the project block and the quieter chat rows. */
const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };

function seed({ open = ['a'], workingIn = 'b' as string | null } = {}) {
  const projects = {
    a: makeProject({ id: 'a', name: 'alpha', kind: 'repo', path: '/code/alpha' }),
    b: makeProject({ id: 'b', name: 'beta', kind: 'repo', path: '/code/beta' }),
    c: makeProject({ id: 'c', name: 'gamma', kind: 'repo', path: '/code/gamma' }),
    q0: makeProject({ id: 'q0', name: 'Quick', kind: 'sandbox' }),
  };
  const sessions = {
    sa: makeSession({ id: 'sa', projectId: 'a', title: 'Alpha one', createdAt: now, lastEventAt: now, lastActivityAt: now }),
    sp: makeSession({ id: 'sp', projectId: 'a', title: 'Alpha pinned', pinned: true, createdAt: now - 10, lastEventAt: now - 10, lastActivityAt: now - 10 }),
    sb: makeSession({ id: 'sb', projectId: 'b', title: 'Beta one', status: workingIn === 'b' ? 'working' : 'idle', createdAt: now, lastEventAt: now, lastActivityAt: now }),
    sc: makeSession({ id: 'sc', projectId: 'c', title: 'Gamma one', createdAt: now, lastEventAt: now, lastActivityAt: now }),
    sq: makeSession({ id: 'sq', projectId: 'q0', title: 'Loose chat', createdAt: now, lastEventAt: now, lastActivityAt: now }),
  };
  return { ...ready, projects, sessions, activeProjectId: null, windowProjectIds: ['a', 'b', 'c'], attention: [], nav: { ...DEFAULT_NAV, expanded: open } };
}

beforeEach(() => { usePrefs.setState({ ...usePrefs.getState(), ...DEFAULT_PREFS }); useForcedOpen.setState({ forced: { chats: null, projects: null } }); });

describe('ticket 1746: labelled shelves', () => {
  it('Projects is a shelf with an icon and its name, above the shelf of chats without a project', () => {
    renderWithIdx(<Sidebar />, { state: seed() as never });
    const projects = screen.getByTestId('projects-head');
    const chats = screen.getByTestId('recents-head');
    expect(projects.querySelector('[data-shelf-icon] svg')).not.toBeNull();
    expect(chats.querySelector('[data-shelf-icon] svg')).not.toBeNull();
    expect(projects).toHaveTextContent(SIDEBAR_COLUMN.projects);
    expect(chats).toHaveTextContent(SIDEBAR_COLUMN.chats);
    expect(projects.compareDocumentPosition(chats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // a hairline above each shelf heading
    expect(projects.className).toContain('border-t');
  });
});

describe('ticket 1746: project lines and the open block', () => {
  it('every project line carries a folder icon, and an open project is a shaded block', () => {
    renderWithIdx(<Sidebar />, { state: seed() as never });
    const open = document.querySelector<HTMLElement>('[data-project-row="a"]')!;
    const folded = document.querySelector<HTMLElement>('[data-project-row="c"]')!;
    expect(open.querySelector('[data-row-leading] [data-kind]')).not.toBeNull();
    expect(folded.querySelector('[data-row-leading] [data-kind]')).not.toBeNull();
    expect(open.className).toContain('bg-overlay-hover');
    expect(folded.className).not.toContain('bg-overlay-hover');
  });

  it('a folded project says one thing at its right: how many chats work, else its age; an open one says nothing', () => {
    renderWithIdx(<Sidebar />, { state: seed() as never });
    const working = document.querySelector('[data-project-row="b"]')!;
    expect(working.querySelector('[data-project-summary="working"]')).toHaveTextContent('1');
    expect(working.querySelector('[data-project-age]')).toBeNull();
    const idle = document.querySelector('[data-project-row="c"]')!;
    expect(idle.querySelector('[data-project-summary]')).toBeNull();
    expect(idle.querySelector('[data-project-age]')).not.toBeNull();
    const open = document.querySelector('[data-project-row="a"]')!;
    expect(open.querySelector('[data-project-summary]')).toBeNull();
  });

  it('the New chat pen has its fixed R2 cell on every project line (shown on hover)', () => {
    renderWithIdx(<Sidebar />, { state: seed() as never });
    for (const id of ['a', 'b', 'c']) expect(document.querySelector(`[data-project-row="${id}"] [data-r2-action] [data-row-new-chat]`)).not.toBeNull();
  });
});

describe('ticket 1746: quieter chat rows', () => {
  it('ticket 1756: the agent mark first at the left in company colours, the state mark and the time in their slots at the right, the pin keeps its mark with no fill', () => {
    renderWithIdx(<Sidebar />, { state: seed({ workingIn: null }) as never });
    const pinned = document.querySelector<HTMLElement>('[data-chat-row="sp"]')!;
    expect(pinned.querySelector('[data-row-pinned]')).not.toBeNull();
    expect(pinned.querySelector('[data-row-leading] [data-agent-slot] [data-cli-mark]')).toHaveAttribute('data-cli-tone', 'colour');
    expect(pinned.querySelector('[data-r1] [data-row-age-rest]')).not.toBeNull();
    // an idle chat has no state mark, but its slot at the right stays so the times line up
    expect(pinned.querySelector('[data-row-meta] [data-r2]')).not.toBeNull();
    expect(pinned.querySelector('[data-r2] [data-row-mark-kind]')).toBeNull();
  });
});

describe('ticket 1756: indent guides', () => {
  it('an open project draws one thin neutral guide down its chat rows: the sidebar border token, never amber or red, and the project row has none', () => {
    renderWithIdx(<Sidebar />, { state: seed({ workingIn: null }) as never });
    const open = document.querySelector('[data-project-row="a"]')!;
    const guide = open.querySelector('[data-indent-guide]')!;
    expect(guide).not.toBeNull();
    expect(guide.className).toMatch(/\bw-px\b/);
    expect(guide.className).toContain('bg-sidebar-border');
    expect(guide.className).not.toMatch(/attn|danger|accent|before:/);
    expect(guide.className).toContain('inset-y-0');
    expect(open.querySelectorAll('[data-indent-guide]')).toHaveLength(1);
    expect(document.querySelector('[data-project-row="c"] [data-indent-guide]')).toBeNull(); // a folded project has no chats shown, so no guide
  });
});

describe('ticket 1814: the Projects shelf has its hierarchy line too', () => {
  it('one neutral guide hangs from the Projects heading down its project rows, like the Chats shelf', () => {
    renderWithIdx(<Sidebar />, { state: seed({ workingIn: null }) as never });
    const region = document.querySelector('[data-fold-region="sidebar"]')!;
    const guide = region.querySelector(':scope > [data-indent-guide]');
    expect(guide).not.toBeNull();
    expect(guide!.className).toContain('bg-sidebar-border');
    expect(region.querySelector('[data-project-row="a"]')).not.toBeNull();
  });
});
