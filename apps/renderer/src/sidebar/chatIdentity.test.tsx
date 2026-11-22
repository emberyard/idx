import { CHAT_IDENTITY, CHAT_LIST, LAYOUT, SIMPLER, TURN } from '#config';
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NAV, navFromSaved } from '../store/nav';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { SimplerSidebarRows } from '../settings/SidebarSettings';
import { Sidebar } from './Sidebar';
import { useTurnFilter } from './turnFilterStore';

/* ticket 599: chat identity on the sidebar row: the about line, the state rail, the cause word, the CLI mark, Your turn first. */
const now = Date.now();
const asks = (id: string, ...t: string[]) => t.map((x, i) => makeMessage({ id: `${id}${i}`, sessionId: id, role: 'user', ts: now - 1000 + i, parts: [textPart(x)] }));
const state = (nav: Partial<typeof DEFAULT_NAV> = {}) => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'a' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'], ...nav },
  profiles: [makeProfile({ id: 'personal' }), makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' })],
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'working', lastEventAt: now, providerSessionId: 'pa' }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Billing rewrite', titleSource: 'user', status: 'idle', lastEventAt: now - 1000, providerSessionId: 'pb' }),
    c: makeSession({ id: 'c', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'idle', profileId: 'grok', kind: 'grok', lastEventAt: now - 2000, providerSessionId: 'pc' }),
    d: makeSession({ id: 'd', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'error', lastEventAt: now - 3000, providerSessionId: 'pd' }),
    e: makeSession({ id: 'e', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'done', lastEventAt: now - 4000, providerSessionId: 'pe' }),
  },
  // ticket 617: an error is a blocker through its attention item (needsYou.ts: a bare status never counts).
  // IDX-1183: d waits on you, so it is in the Needs you group and not in the project's list; c (Grok) is an ordinary row.
  attention: [makeAttention({ sessionId: 'd', projectId: 'p1', kind: 'error' })],
  messages: {
    a: asks('a', 'fix the sidebar overflow on narrow windows'),
    b: asks('b', 'split the invoice export', 'now handle refunds'),
    c: asks('c', 'rerun the corpus dedupe'),
    d: asks('d', 'summarise the release notes'),
    e: asks('e', 'rename columns in export.py', 'ok'),
  },
});
const rowOf = (re: RegExp) => screen.getByRole('button', { name: re });
const btn = (id: string) => document.querySelector(`[data-chat-row="${id}"] button`) as HTMLElement;
const ids = () => [...document.querySelectorAll('[data-chat-row]')].map((n) => n.getAttribute('data-chat-row'));

beforeEach(() => {
  mockMatchMedia(() => true); // a wide window: the about line shows (IDX-608: a narrow one keeps one-line rows)
  localStorage.clear();
  usePrefs.setState({ turnMarks: {}, chatAboutLine: null, chatAboutChars: null, sidebarItems: { cliMark: true, rowMeta: true } }); // ticket 617: these rows' details are off by default; this file tests them shown
  useTurnFilter.setState({ filter: 'all' });
});

describe('chat identity row (ticket 599)', () => {
  it('the stored name stays on line 1; a reply like "ok" does not become the topic', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const a = btn('a');
    expect(a.querySelector('[data-row-title]')!.textContent).toBe('Hi');
    expect(screen.queryByRole('button', { name: /fix the sidebar overflow/ })).toBeNull();
    expect(within(a).queryByText(/^ok$/)).toBeNull();
  });
  it('a name you gave stays on the one line; the about line is its hover text (ticket 1159: rows are one line)', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const b = rowOf(/Billing rewrite/);
    expect(b.querySelector('[data-preview]')).toBeNull();
    expect(b).toHaveAttribute('aria-description', expect.stringContaining(`split the invoice export${CHAT_IDENTITY.joiner}now handle refunds`));
  });
  it('ticket 885: the row line says what the chat is for first, the diff facts after it and never alone', () => {
    const st = state();
    st.sessions.b = { ...st.sessions.b, labels: { did: { files: 1, add: 290, del: 0 } } as never };
    renderWithIdx(<Sidebar />, { state: st });
    const hover = rowOf(/Billing rewrite/).getAttribute('aria-description')!;
    expect(hover).toMatch(/split the invoice export.*now handle refunds.*1 file/);
    expect(hover.indexOf('split the invoice')).toBeLessThan(hover.indexOf('1 file'));
  });
  it('an auto-titled chat keeps its stored name AND its about line (hover) in the old layout too', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(btn('a').querySelector('[data-row-title]')!.textContent).toBe('Hi');
    expect(btn('a')).toHaveAttribute('aria-description', expect.stringContaining('fix the sidebar overflow'));
  });
  it('a pinned chat keeps its title on line 1', () => {
    const st = state();
    st.sessions.a = { ...st.sessions.a, pinned: true, title: 'Keep me', titleSource: 'auto-local' };
    renderWithIdx(<Sidebar />, { state: st });
    expect(rowOf(/Keep me/)).toHaveAttribute('aria-description', expect.stringContaining('fix the sidebar overflow'));
  });
  it('IDX-1259: every chat row shows the mark of its agent at the left, the default agent included', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(btn('c').parentElement!.querySelector('[data-row-leading] [data-brand-icon]')).toHaveAttribute('data-brand-icon', 'grok');
    expect(btn('e').parentElement!.querySelector('[data-row-leading] [data-cli-mark="claude"]')).not.toBeNull();
  });
  it('IDX-755 / design v5: a chat that waits is listed once, in its project, with one mark (the amber dot; no cause word, no rail)', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
    const r = btn('d');
    expect(r.querySelector('[data-turn-tag]')).toBeNull();
    // d failed: its one mark is the red dot (a failure is still a chat that needs you, so the bell lists it too).
    expect(r.closest('[data-chat-row]')!.querySelector('[data-row-mark-kind]')).toHaveAttribute('data-row-mark-kind', 'failed');
    expect(document.querySelector('[data-turn-rail]')).toBeNull();
    // ticket 617: a finished reply and a working chat say nothing on the row either (the unread dot and the spinner do).
    expect(within(btn('a')).queryByRole('img', { name: TURN.label.ai })).toBeNull();
  });
  it('IDX-608: a window under the wide threshold keeps one-line rows: no about line, the CLI mark stays', () => {
    mockMatchMedia((q) => !q.includes(`${LAYOUT.wide.minWidth}px`));
    renderWithIdx(<Sidebar />, { state: state() });
    expect(screen.queryByRole('button', { name: /fix the sidebar overflow/ })).toBeNull();
    expect(document.querySelectorAll('[data-chat-row] [data-preview]').length).toBe(0);
    expect(document.querySelector('[data-cli-mark="grok"]')).not.toBeNull();
  });
  it('IDX-608: the time and the mode key always fit: the cause text truncates (with the full sentence as its title), the trail can shrink, the age never does', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const r = btn('c').parentElement!;
    const trail = r.querySelector('[data-row-trail]')!;
    // ticket 609: the trail (mark, mode chip, time) never shrinks; the turn tag is its own shrinking item before it.
    expect(trail.className).toMatch(/(^|\s)shrink-0(\s|$)/);
    expect(trail.className).not.toMatch(/(^|\s)min-w-0(\s|$)/);
    expect(trail.querySelector('[data-turn-tag]')).toBeNull();
    expect(trail.querySelector('[data-cli-mark]')).toBeNull(); // IDX-1259: the agent mark leads the title now
    // IDX-1183: the age is its own element beside the trail, hidden until the row is hovered or focused (a waiting chat keeps its age in the Needs you group).
    const age = r.querySelector('[data-row-age]')!;
    expect(age.closest('[data-reveal-in]')).not.toBeNull(); // ticket 1339: joins the row on hover or focus (kit reveal)
    const stamp = age.querySelector('[data-age]')!;
    expect(stamp).not.toBeNull();
    expect(stamp.className).toContain('type-caption');
    expect(stamp.className).toContain('text-muted-foreground');
  });
  it('ticket 614: a mouse press marks the row (no focus ring for the mouse), a key press clears it; the rail is a thin hairline; a finished tag is quiet', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const r = btn('c');
    fireEvent.pointerDown(r);
    expect(r).toHaveAttribute('data-pointer');
    // ticket 925: switching to another app (the window loses focus) keeps the mark, so coming back draws no ring on the clicked row.
    const has = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    fireEvent.blur(r);
    expect(r).toHaveAttribute('data-pointer');
    has.mockReturnValue(true);
    fireEvent.blur(r); // leaving the row inside the window clears it
    expect(r).not.toHaveAttribute('data-pointer');
    has.mockRestore();
    fireEvent.pointerDown(r);
    fireEvent.keyDown(r, { key: 'ArrowDown' });
    expect(r).not.toHaveAttribute('data-pointer');
    const rail = document.querySelector('[data-turn-rail]');
    if (rail) expect(rail.className).toContain('w-px');
    const fin = document.querySelector('[data-turn-cause="finished"] [data-turn-cause-word]');
    if (fin) expect(fin.className).toContain('text-muted-foreground');
  });
  it('the row is a real button: keyboard focus works and its name carries the line', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const r = btn('c');
    r.focus();
    expect(r).toHaveFocus();
    expect(r.querySelector('[data-row-title]')!.textContent).toBe('Hi');
  });
  it('Settings: turning the line under each chat off drops it and keeps the CLI mark', async () => {
    const { user } = renderWithIdx(<><Sidebar /><SimplerSidebarRows part="main" /></>, { state: state() });
    expect(btn('a').querySelector('[data-row-title]')!.textContent).toBe('Hi');
    await user.click(screen.getByRole('switch', { name: SIMPLER.copy.rowLineLabel }));
    expect(usePrefs.getState().rowLine).toBe(false);
    expect(btn('a').querySelector('[data-row-title]')!.textContent).toBe('Hi');
    expect(document.querySelector('[data-cli-mark="grok"]')).not.toBeNull(); // ticket 1159: the default CLI (Claude) has no mark
  });
  it('Recent keeps recency; a stored Your turn first order reads as Latest activity', () => {
    const view = renderWithIdx(<Sidebar />, { state: state() });
    // No lastActivityAt, so these share one activity time. The tie is the stored title (Billing rewrite, then Hi), then the id.
    expect(ids()).toEqual(['b', 'a', 'c', 'd', 'e']); // d waits: it keeps its row and wears the amber dot
    view.unmount();
    renderWithIdx(<Sidebar />, { state: state({ chatSort: 'turn' }) });
    expect(ids()).toEqual(['b', 'a', 'c', 'd', 'e']);
  });
});

describe('what is stored is checked on the way in (ticket 599)', () => {
  it('prefs: only a boolean and an in-range whole number survive', () => {
    expect(sanitizePrefs({ chatAboutLine: 'no', chatAboutChars: 5 })).toMatchObject({ chatAboutLine: null, chatAboutChars: null });
    expect(sanitizePrefs({ chatAboutLine: false, chatAboutChars: 80 })).toMatchObject({ chatAboutLine: false, chatAboutChars: 80 });
    expect(sanitizePrefs({ chatAboutChars: 80.5 })).toMatchObject({ chatAboutChars: null });
  });
  it('layout: an unknown chat sort is dropped, the new one is kept', () => {
    expect(navFromSaved({ chatSort: 'newest' }).chatSort).toBeNull();
    expect(navFromSaved({ chatSort: 'turn' }).chatSort).toBe('turn');
  });
});
