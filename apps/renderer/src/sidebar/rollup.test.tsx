import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEEDS_YOU, PROJECT_ROLLUP } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { attentionByProject, chatAttention, rollupOf } from '../store/attention';
import { ProjectStrip } from '../shell/ProjectStrip';
import { Sidebar } from './Sidebar';

// ticket 652: a project roll-up: needs you anywhere wins, else an unread finished reply shows the chat row's ink dot, else nothing.
const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30, quick: false }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20, quick: false }),
  p3: makeProject({ id: 'p3', name: 'notes', kind: 'repo', path: '/code/notes', lastOpenedAt: 10, quick: false }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000 }),
  c: makeSession({ id: 'c', projectId: 'p3', title: 'Meeting notes', lastEventAt: now - 2000 }),
  d: makeSession({ id: 'd', projectId: 'p3', title: 'Agenda', lastEventAt: now - 3000 }),
};
const done = (sessionId: string, projectId: string) => makeAttention({ sessionId, projectId, kind: 'done', since: now });
const ask = (sessionId: string, projectId: string) => makeAttention({ sessionId, projectId, kind: 'permission', since: now });
const state = { ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2', 'p3'], activeSessionByProject: { p1: 'a' } };
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });
const row = (id: string) => document.querySelector(`[data-sidebar-section="other-projects"] [data-project-row="${id}"]`)!;

describe('rollupOf / attentionByProject', () => {
  const st = (state: 'needs_you' | 'running' | 'parked' | 'new_reply' | 'quiet') => ({ state });
  it('needs you wins, then new reply, then nothing; running, parked and quiet add nothing', () => {
    expect(rollupOf([st('new_reply'), st('needs_you'), st('new_reply')])).toMatchObject({ state: 'needs_you', count: 1 });
    expect(rollupOf([st('new_reply'), st('running'), st('new_reply')])).toMatchObject({ state: 'new_reply', count: 2 });
    expect(rollupOf([st('running'), st('parked'), st('quiet')])).toBeNull();
    expect(rollupOf([])).toBeNull();
  });
  it('reads the same facts as a chat row: a parked or working chat with an unread reply shows no dot, so neither does its project', () => {
    const s = { a: makeSession({ id: 'a', projectId: 'p1' }), w: makeSession({ id: 'w', projectId: 'p1', status: 'working' }), z: makeSession({ id: 'z', projectId: 'p1', archived: true }) };
    const by = attentionByProject({ sessions: s, pendingArchive: {}, waiting: new Map(), unread: new Set(['a', 'w', 'z']), parked: { a: 1 } });
    expect(by.get('p1')!.map((x) => x.state)).toEqual(['parked', 'running']);
    expect(chatAttention({ session: s.a, unread: true, parked: false }).state).toBe('new_reply');
  });
});

describe('ticket 652 the roll-up on tabs and folded sidebar headers', () => {
  it('a tab shows the ink dot while one of its chats has an unread reply, with words; it clears when the chat is read', () => {
    const { store } = renderWithIdx(<ProjectStrip />, { state: { ...state, attention: [done('c', 'p3'), done('d', 'p3')] } });
    const dot = tab('notes').querySelector('[data-rollup="new_reply"] [data-glyph="unread"]')!;
    expect(dot).not.toBeNull();
    expect(dot).toHaveAttribute('aria-label', PROJECT_ROLLUP.copy.newReplies(2));
    expect(tab('website').querySelector('[data-rollup]')).toBeNull();
    act(() => store.setState({ attention: [] }));
    expect(tab('notes').querySelector('[data-rollup]')).toBeNull();
  });
  it('IDX-1183 (RM-24): needs you on a tab shows nothing (no amber dot) and no roll-up dot is added', () => {
    renderWithIdx(<ProjectStrip />, { state: { ...state, sessions: { ...sessions, c: { ...sessions.c, status: 'needs_you' as const } }, attention: [ask('c', 'p3'), done('d', 'p3')] } });
    expect(tab('notes').querySelector('[data-needs-you-count]')).toBeNull();
    expect(tab('notes').querySelector('[data-rollup]')).toBeNull();
  });
  it('ticket 1496 (H2): a folded project row shows when its newest chat was last active, its chat count in the hover text (a new reply is no mark); expanded, it shows neither; its chats show their own marks', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: { ...state, attention: [done('c', 'p3')] } });
    expect(row('p3').querySelector('[data-project-age] [data-row-age-rest]')).not.toBeNull();
    expect(row('p3').querySelector('[data-project-count]')).toBeNull();
    expect(row('p3').querySelector('[data-row-title]')).toHaveAttribute('aria-description', expect.stringMatching(/^notes · 2 chats · Last activity /));
    expect(row('p3').querySelector('[data-row-mark-kind]')).toBeNull();
    act(() => store.setState({ nav: { ...DEFAULT_NAV, expanded: ['p3'] } }));
    expect(row('p3').querySelector('[data-project-age]')).toBeNull();
    expect(row('p3').querySelector('[data-project-count]')).toBeNull();
    expect(document.querySelector('[data-chat-row="c"]')).not.toBeNull();
    expect(document.querySelector('[data-chat-row="c"] [data-row-mark-kind]')).toBeNull();
  });
  it('design v5: a folded project row rolls up the marks of its chats: needs you (amber) beats failed (red) beats working (ring); expanded, none', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: { ...state, attention: [done('c', 'p3')] } });
    const mark = (id: string) => row(id).querySelector('[data-row-mark-kind]')?.getAttribute('data-row-mark-kind') ?? null;
    expect(mark('p2')).toBeNull();
    act(() => store.setState({ sessions: { ...sessions, b: { ...sessions.b, status: 'working' } } }));
    expect(mark('p2')).toBe('running');
    act(() => store.setState({ sessions: { ...sessions, b: { ...sessions.b, status: 'working' }, e: makeSession({ id: 'e', projectId: 'p2', title: 'Broke', status: 'error', lastEventAt: now - 6000 }) }, attention: [makeAttention({ sessionId: 'e', projectId: 'p2', kind: 'error', since: now })] }));
    expect(mark('p2')).toBe('failed');
    act(() => store.setState({ sessions: { ...sessions, b: { ...sessions.b, status: 'needs_you' }, e: makeSession({ id: 'e', projectId: 'p2', title: 'Broke', status: 'error', lastEventAt: now - 6000 }) }, attention: [ask('b', 'p2'), makeAttention({ sessionId: 'e', projectId: 'p2', kind: 'error', since: now })] }));
    expect(mark('p2')).toBe('needs');
    expect(row('p2').querySelector('[data-row-mark-kind="needs"]')).toHaveAccessibleName('1 waits on you');
    act(() => store.setState({ nav: { ...DEFAULT_NAV, expanded: ['p2'] } }));
    expect(row('p2').querySelector('[data-project-open]')!.closest('[data-kit="row"]')!.querySelector('[data-row-mark-kind]')).toBeNull();
  });
});
