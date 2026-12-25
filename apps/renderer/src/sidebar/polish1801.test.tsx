import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GLOSSARY, SIDEBAR_COLUMN, SIDEBAR_NAV } from '#config';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SectionFold } from './SectionFold';
import { railInitial, SidebarRail } from './SidebarRail';

/** ticket 1801: five sidebar polish fixes, each found by a test id, a data hook or a role. */
describe('ticket 1801: the Chats shelf', () => {
  it('is named Chats (not cut) and shows no count at zero', () => {
    expect(SIDEBAR_COLUMN.chats).toBe(GLOSSARY.chats);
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


describe('ticket 1801: the empty-project row', () => {
  it('says New chat, nothing more, in the shared words', () => {
    expect(SIDEBAR_NAV.copy.newChatRow).toBe('New chat');
    expect('noChatsNewChat' in SIDEBAR_NAV.copy).toBe(false);
  });
});
