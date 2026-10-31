import { CHAT_IDENTITY, CHAT_LIST, LAYOUT, TURN } from '#config';
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAV, navFromSaved } from '../store/nav';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { ChatListSettings } from '../settings/ChatListSettings';
import { Sidebar } from './Sidebar';
import { useTurnFilter } from './turnFilterStore';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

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
    c: makeSession({ id: 'c', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'needs_you', profileId: 'grok', kind: 'grok', lastEventAt: now - 2000, providerSessionId: 'pc' }),
    d: makeSession({ id: 'd', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'error', lastEventAt: now - 3000, providerSessionId: 'pd' }),
    e: makeSession({ id: 'e', projectId: 'p1', title: 'Hi', titleSource: 'auto-local', status: 'done', lastEventAt: now - 4000, providerSessionId: 'pe' }),
  },
  // ticket 617: an error is a blocker through its attention item (needsYou.ts: a bare status never counts).
  attention: [makeAttention({ sessionId: 'c', projectId: 'p1', kind: 'permission' }), makeAttention({ sessionId: 'd', projectId: 'p1', kind: 'error' })],
  messages: {
    a: asks('a', 'fix the sidebar overflow on narrow windows'),
    b: asks('b', 'split the invoice export', 'now handle refunds'),
    c: asks('c', 'rerun the corpus dedupe'),
    d: asks('d', 'summarise the release notes'),
    e: asks('e', 'rename columns in export.py', 'ok'),
  },
});
const rowOf = (re: RegExp) => screen.getByRole('button', { name: re });
const ids = () => [...document.querySelectorAll('[data-chat-row]')].map((n) => n.getAttribute('data-chat-row'));

beforeEach(() => {
  mockMatchMedia(() => true); // a wide window: the about line shows (IDX-608: a narrow one keeps one-line rows)
  localStorage.clear();
  usePrefs.setState({ turnMarks: {}, chatAboutLine: null, chatAboutChars: null, sidebarItems: { cliMark: true, rowMeta: true } }); // ticket 617: these rows' details are off by default; this file tests them shown
  useTurnFilter.setState({ filter: 'all' });
});

describe('chat identity row (ticket 599)', () => {
  it('an auto title gives line 1 to what the chat is about; a reply like "ok" does not become the topic', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(rowOf(/fix the sidebar overflow/)).toBeInTheDocument();
    expect(within(rowOf(/rename columns in export\.py/)).queryByText(/^ok$/)).toBeNull();
  });
  it('a name you gave stays on line 1 and the about line sits beneath it', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const b = rowOf(/Billing rewrite/);
    expect(b.querySelector('[data-preview]')).toHaveTextContent(`split the invoice export${CHAT_IDENTITY.joiner}now handle refunds`);
  });
  it('a pinned chat keeps its title on line 1', () => {
    const st = state();
    st.sessions.a = { ...st.sessions.a, pinned: true, title: 'Keep me', titleSource: 'auto-local' };
    renderWithIdx(<Sidebar />, { state: st });
    expect(rowOf(/Keep me/).querySelector('[data-preview]')).toHaveTextContent('fix the sidebar overflow');
  });
  it('every chat names its CLI with a two-letter mark, the default CLI too', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(within(rowOf(/rerun the corpus dedupe/)).getByRole('img', { name: /Grok/ })).toHaveTextContent('Gk');
    expect(within(rowOf(/summarise the release notes/)).getByRole('img', { name: /Claude/ })).toHaveTextContent('Cc');
  });
  it('Your turn names its cause in words and in the accessible name; a shape and a word, never colour alone', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const tag = (re: RegExp, cause: string) => {
      const el = within(rowOf(re)).getByRole('img', { name: CHAT_IDENTITY.copy.turnAria(TURN.label.you, cause) });
      // IDX-645: the row shows the cause word alone; "Your turn" stays in the accessible name and the tooltip.
      expect(el.textContent).toBe(cause);
    };
    tag(/rerun the corpus dedupe/, 'approval');
    tag(/summarise the release notes/, 'error');
    // ticket 617: a finished reply and a working chat say nothing on the row (the unread dot and the spinner do).
    expect(rowOf(/rename columns/).querySelector('[data-turn-cause-word]')).toBeNull();
    expect(within(rowOf(/fix the sidebar overflow/)).queryByRole('img', { name: TURN.label.ai })).toBeNull();
  });
  it('a rail by cause sits at the row edge, hidden from screen readers; a chat with nothing pending has none', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const rail = (id: string) => document.querySelector(`[data-chat-row="${id}"] [data-turn-rail]`);
    expect(rail('c')).toHaveAttribute('data-turn-rail', 'approval');
    expect(rail('c')).toHaveAttribute('aria-hidden', 'true');
    expect(rail('d')).toHaveAttribute('data-turn-rail', 'error');
    expect(rail('e')).toBeNull(); // ticket 617: finished is not blocked
    expect(rail('a')).toBeNull(); // working: the spinner says it
    expect(rail('b')).toBeNull();
  });
  it('IDX-645: the row tag is the cause word alone, coloured from ATTENTION_VISUAL, so the title keeps its room', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const tag = within(rowOf(/rerun the corpus dedupe/)).getByRole('img', { name: /Your turn, approval/ });
    expect(tag.textContent).toBe('approval');
    expect(tag.textContent).not.toContain(TURN.label.you);
    expect(tag.className).toContain('text-attn-needs-foreground');
    const err = within(rowOf(/summarise the release notes/)).getByRole('img', { name: /Your turn, error/ });
    expect(err.className).toContain('text-attn-error-foreground');
    expect(tag.closest('[data-turn-tag]')?.getAttribute('title')).toContain(TURN.lead.you);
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
    const r = rowOf(/rerun the corpus dedupe/);
    const trail = r.querySelector('[data-row-trail]')!;
    // ticket 609: the trail (mark, mode chip, time) never shrinks; the turn tag is its own shrinking item before it.
    expect(trail.className).toMatch(/(^|\s)shrink-0(\s|$)/);
    expect(trail.className).not.toMatch(/(^|\s)min-w-0(\s|$)/);
    expect(trail.querySelector('[data-turn-tag]')).toBeNull();
    expect(trail.querySelector('[data-cli-mark]')).not.toBeNull();
    expect(trail.querySelector('[data-cli-mark]')!.compareDocumentPosition(trail.querySelector('[data-age]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(r.querySelector('[data-turn-tag]')?.className).toContain('min-w-0');
    expect(r.querySelector('[data-turn-tag]')).toHaveAttribute('title');
    expect(r.querySelector('[data-turn-cause-word] .truncate')).toHaveTextContent('approval');
    expect(r.querySelector('[data-age]')?.parentElement?.className).toContain('shrink-0');
  });
  it('ticket 614: a mouse press marks the row (no focus ring for the mouse), a key press clears it; the rail is a thin hairline; a finished tag is quiet', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const r = rowOf(/rerun the corpus dedupe/);
    fireEvent.pointerDown(r);
    expect(r).toHaveAttribute('data-pointer');
    fireEvent.keyDown(r, { key: 'ArrowDown' });
    expect(r).not.toHaveAttribute('data-pointer');
    const rail = document.querySelector('[data-turn-rail]');
    if (rail) expect(rail.className).toContain('w-px');
    const fin = document.querySelector('[data-turn-cause="finished"] [data-turn-cause-word]');
    if (fin) expect(fin.className).toContain('text-muted-foreground');
  });
  it('the row is a real button: keyboard focus works and its name carries the line', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const r = rowOf(/rerun the corpus dedupe/);
    r.focus();
    expect(r).toHaveFocus();
    expect(r).toHaveAccessibleName(/rerun the corpus dedupe/);
  });
  it('Settings: off gives the row back as before; the length cuts the line; each has Reset', async () => {
    const { user } = renderWithIdx(<><Sidebar /><ChatListSettings /></>, { state: state() });
    expect(rowOf(/fix the sidebar overflow/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: CHAT_IDENTITY.copy.settingsLabel }));
    expect(usePrefs.getState().chatAboutLine).toBe(false);
    expect(screen.queryByRole('button', { name: /fix the sidebar overflow/ })).toBeNull();
    expect(document.querySelector('[data-cli-mark="claude"]')).toBeNull();
    await user.click(screen.getAllByRole('button', { name: CHAT_IDENTITY.copy.reset })[2]!); // ticket 617: the older-days row is gone; ticket 653: Chat order's Reset comes before
    expect(usePrefs.getState().chatAboutLine).toBeNull();
    const len = screen.getByRole('textbox', { name: CHAT_IDENTITY.copy.lengthLabel });
    await user.type(len, '30{Enter}');
    expect(usePrefs.getState().chatAboutChars).toBe(30);
    expect(screen.queryByRole('button', { name: /fix the sidebar overflow on narrow windows/ })).toBeNull();
    await user.clear(len);
    await user.type(len, '5{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(CHAT_IDENTITY.copy.invalid(CHAT_IDENTITY.limits.aboutChars.min, CHAT_IDENTITY.limits.aboutChars.max));
    expect(usePrefs.getState().chatAboutChars).toBe(30);
  });
  it('Recent keeps recency; Your turn first lifts approval, error and finished above AI working and the rest', () => {
    const view = renderWithIdx(<Sidebar />, { state: state() });
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
    view.unmount();
    renderWithIdx(<Sidebar />, { state: state({ chatSort: 'turn' }) });
    expect(ids()).toEqual(['c', 'd', 'e', 'a', 'b']);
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
