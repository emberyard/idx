import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GLOSSARY, SIDEBAR_COLUMN, SIDEBAR_NAV } from '#config';
import { ProjectManageMenu, ProjectRowMenu } from '../browse/RowMenus';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { RowEnd } from './RowEnd';
import { SectionFold } from './SectionFold';
import { railInitial, SidebarRail } from './SidebarRail';

/** ticket 1801: five sidebar polish fixes, each found by a test id, a data hook or a role. */
describe('ticket 1801: chat rows give the title the empty action column back', () => {
  it('a row with no mark in R2 draws no R2 column, only the time column; with a mark it keeps both', () => {
    const none = renderWithIdx(<RowEnd dropEmptyR2 r1="3m" />);
    expect(none.container.querySelector('[data-r2]')).toBeNull();
    expect(none.container.querySelector('[data-r1]')).not.toBeNull();
    none.unmount();
    const some = renderWithIdx(<RowEnd dropEmptyR2 r2={<span>x</span>} r1="3m" />);
    expect(some.container.querySelector('[data-r2]')).not.toBeNull();
  });
});

describe('ticket 1801: the Chats shelf', () => {
  it('is named No project (not cut) and shows no count at zero', () => {
    expect(SIDEBAR_COLUMN.chats).toBe(GLOSSARY.noProject);
    const zero = renderWithIdx(<SectionFold id="chats" icon={<span />} label={SIDEBAR_COLUMN.chats} count={0} open onOpenChange={() => undefined} add={<span />}><div /></SectionFold>);
    expect(zero.container.querySelector('[data-section-count]')).toBeNull();
    zero.unmount();
    const some = renderWithIdx(<SectionFold id="chats" icon={<span />} label={SIDEBAR_COLUMN.chats} count={3} open onOpenChange={() => undefined} add={<span />}><div /></SectionFold>);
    expect(some.container.querySelector('[data-section-count]')?.textContent).toBe('3');
  });
});

describe('ticket 1801: the collapsed rail tells projects apart', () => {
  it('each project is its initial, named by the project as the button label', () => {
    expect(railInitial('website')).toBe('W');
    expect(railInitial('  9lives')).toBe('9');
    const state = {
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a/idx' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/a/site' }), p3: makeProject({ id: 'p3', name: 'api', kind: 'repo', path: '/a/api' }) },
      windowProjectIds: ['p1', 'p2', 'p3'],
    };
    renderWithIdx(<SidebarRail />, { state });
    const marks = ['p1', 'p2', 'p3'].map((id) => screen.getByTestId(`rail-project-${id}`));
    expect(marks.map((m) => m.querySelector('[data-rail-initial]')?.textContent)).toEqual(['I', 'W', 'A']);
    for (const m of marks) expect(m.querySelector('svg')).toBeNull();
    expect(within(marks[1]!).queryByText('website')).toBeNull();
    expect(marks[1]!.getAttribute('aria-label')).toBe('website');
  });
});

describe('ticket 1801: one project menu', () => {
  const project = makeProject({ id: 'p9', name: 'site', kind: 'repo', path: '/a/site' });
  const names = async (ui: React.ReactElement, trigger: RegExp) => {
    const { user } = renderWithIdx(ui, { state: { projects: { p9: project } } });
    await user.click(screen.getByRole('button', { name: trigger }));
    return screen.findAllByRole('menuitem').then((r) => r.map((x) => x.textContent ?? ''));
  };
  it('the Projects page menu lists every row of the shared project menu, spelled the same', async () => {
    const shared = await names(<ProjectRowMenu project={project} />, /^Project actions/);
    cleanup();
    const page = await names(<ProjectManageMenu project={project} onAllChats={() => undefined} onRename={() => undefined} />, /^Project actions/);
    // Rename is the shared "Rename project…" (not "Rename…"), and the page keeps its own list-only rows after the shared ones.
    expect(page.some((t) => t.startsWith('Rename project'))).toBe(true);
    expect(page.some((t) => t === 'Rename…')).toBe(false);
    for (const t of shared.filter((x) => !x.startsWith('Rename project'))) expect(page).toContain(t);
  });
});

describe('ticket 1801: the empty-project row', () => {
  it('says New chat, nothing more, in the shared words', () => {
    expect(SIDEBAR_NAV.copy.newChatRow).toBe('New chat');
    expect('noChatsNewChat' in SIDEBAR_NAV.copy).toBe(false);
  });
});
