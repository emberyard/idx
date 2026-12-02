import { fireEvent, act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMIT_CARD, LIMIT_CONTINUE_COPY, LIMIT_REACHED } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { buildTimeline } from '../chat/timeline';
import { TranscriptStopError } from '../chat/StopErrorCard';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { InboxPage } from '../inbox/InboxPage';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { limitLine, previewLine } from '../sidebar/rowDetail';
import { limitTextReset, whenText } from './limit';
import { LimitReached } from './LimitReached';
import { LimitStoppedRow } from './LimitStopped';
import { useAccountMeta } from './meta';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

/**
 * IDX-1328: a usage limit shows ONE clear signal. Design pass 22 Nov: one limit raised a red Failed chip, a Stopped line, a "Waiting for you."
 * line, a red error card with Retry, and a three-row banner; the inbox called it Failed and printed the agent's raw sentence with a time-zone name.
 */
const NOW = Date.now();
const SAID = "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta).";
const at = NOW + 2 * 24 * 3_600_000;
const notice = (resetsAt?: number) => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: NOW - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'warning', ...(resetsAt !== undefined ? { resetsAt } : {}) }] });
const waitingNote = makeMessage({ id: 'w1', sessionId: 's1', role: 'system', ts: NOW - 900, parts: [{ type: 'notice', kind: 'info', title: LIMIT_CONTINUE_COPY.waitingForYou }] });
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const chat = (resetsAt?: number) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', status: 'error', lastError: SAID }) },
  profiles: [personal],
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('Move the sync queue')] }), notice(resetsAt), waitingNote] },
});

const labOn = (): void => {
  const row = { id: LIMIT_CARD.labId, name: 'Limit card', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null } as LabRow;
  act(() => useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' }));
};
beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); labOn(); });
afterEach(() => act(() => { useAccountMeta.setState({ usage: {} } as never); useLabsStore.setState({ snapshot: null, load: 'loading' }); }));

describe('IDX-1328 item 2: one line in the message list', () => {
  it('the Stopped line carries the reset time; with no reset time it ends cleanly', () => {
    const state = chat(at);
    const part = state.messages.s1[1]!.parts[0] as Parameters<typeof LimitStoppedRow>[0]['part'];
    const { unmount } = renderWithIdx(<LimitStoppedRow part={part} sessionId="s1" />, { client: createFakeHost({}), state });
    expect(screen.getByTestId('limit-stopped-line')).toHaveTextContent(`Stopped at the weekly limit · resets ${whenText(at)}`);
    unmount();
    const none = chat();
    renderWithIdx(<LimitStoppedRow part={none.messages.s1[1]!.parts[0] as typeof part} sessionId="s1" />, { client: createFakeHost({}), state: none });
    expect(screen.getByTestId('limit-stopped-line').textContent).toBe('Stopped at the weekly limit');
  });
  it('"Waiting for you." is not a row of its own, and the red error card with Retry does not appear for a limit', () => {
    const state = chat(at);
    const rows = buildTimeline(state.messages.s1, false).filter((i) => i.kind === 'notice');
    expect(rows.map((i) => i.kind === 'notice' && i.part.kind)).toEqual(['limit']);
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state });
    expect(screen.queryByTestId('session-stopped')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('any other error still gets its card', () => {
    const state = chat(at);
    state.sessions.s1 = makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: 'The CLI exited with code 1' });
    renderWithIdx(<TranscriptStopError sessionId="s1" />, { client: createFakeHost({}), state });
    expect(screen.getByTestId('session-stopped')).toBeInTheDocument();
  });
});

describe('IDX-1328 items 3 and 4: the banner is two rows and says the time without a zone name', () => {
  it('row 1 is who and when; row 2 is the quiet ways to wait; no lead sentences and no zone name anywhere', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { client: createFakeHost({}), state: chat(at) });
    const banner = screen.getByTestId('limit-banner');
    expect(screen.getByTestId('limit-title').textContent).toBe(`Claude Personal hit its limit · resets ${whenText(at)}`);
    const row2 = screen.getByTestId('limit-fallback');
    // One control for the reset: "When it resets:" with two options, neither picked by default.
    expect(row2).toHaveTextContent('When it resets:');
    const options = within(row2).getAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual(['Continue by itself', 'Just tell me']);
    expect(options.every((o) => o.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(within(row2).queryByRole('checkbox')).toBeNull();
    expect(within(row2).getByRole('button', { name: 'Usage settings' })).toBeInTheDocument();
    expect(banner).not.toHaveTextContent(/Or wait|Continue now on another|Asia\/|\(.*\/.*\)/);
    // Two rows on screen: the main row and the quiet row are the only visible children of the banner's column.
    const visible = [...screen.getByTestId('limit-row-main').parentElement!.children].filter((c) => !c.classList.contains('sr-only'));
    expect(visible.map((c) => c.getAttribute('data-testid'))).toEqual(['limit-row-main', 'limit-fallback']);
  });
  it('with no reset time the title says so once (ticket 1340)', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { client: createFakeHost({}), state: chat() });
    expect(screen.getByTestId('limit-title').textContent).toBe('Claude Personal hit its limit · reset time not reported');
  });
  it('a reset time read from the agent\'s sentence is a time, shown in the person\'s own zone without the zone name', () => {
    const parsed = limitTextReset(SAID, NOW);
    expect(parsed).toBeTypeOf('number');
    expect(whenText(parsed!, NOW)).not.toMatch(/Asia|Calcutta|\(/);
  });
});

describe('IDX-1328: the sidebar row of a chat stopped at a limit', () => {
  it('says "Limit reached · resets <day and time>": no raw sentence, no zone name', () => {
    const s = makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: SAID });
    const reset = limitTextReset(SAID, NOW)!;
    expect(limitLine(s, NOW)).toBe(`Limit reached · resets ${whenText(reset, NOW)}`);
    expect(limitLine(s, NOW)).not.toMatch(/Asia|Calcutta|You've hit|\(/);
    expect(previewLine(s, undefined, undefined, 80)).toMatch(/^Limit reached · resets /);
    expect(limitLine(makeSession({ id: 's2', projectId: 'p1', status: 'error', lastError: "You've hit your session limit" }), NOW)).toBe('Limit reached');
    expect(limitLine(makeSession({ id: 's3', projectId: 'p1', status: 'error', lastError: 'The CLI exited with code 1' }), NOW)).toBe('');
  });
});

describe('IDX-1328 item 5: the inbox card', () => {
  installResizeObserver();
  // ticket 1602: a waiting chat is one line on Home; Answer opens its card, which is what these tests read.
  const openCards = (): void => { for (const b of screen.queryAllByTestId('home-answer')) fireEvent.click(b); };
  const seed = (lastError: string, profiles = [personal]) => { const v = renderWithIdx(<InboxPage />, {
    client: createFakeHost({ 'session.results': () => [] }),
    state: {
      connection: 'open', view: 'home', windowProjectIds: ['p1'], profiles,
      projects: { p1: makeProject({ id: 'p1', name: 'harbor-notes', kind: 'repo', path: '/code/harbor-notes', quick: false }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', title: 'Move the sync queue', status: 'error', lastError, lastActivityAt: NOW - 60_000, createdAt: NOW - 3_600_000 }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: NOW - 60_000 })],
      messages: { s1: [notice(at)] },
    },
  }); openCards(); return v; };
  it('says Limit reached in the amber tone with the reset time, not Failed with the raw sentence, and is not counted as a failure', () => {
    seed(SAID);
    const row = screen.getByTestId('inbox-row');
    const chip = within(row).getByTestId('risk-chip');
    expect(chip).toHaveTextContent('Limit reached');
    expect(chip.className).toMatch(/text-attn-text/);
    expect(chip.className).not.toMatch(/danger/);
    expect(within(row).getByTestId('row-ask').textContent).toBe(`Resets ${whenText(at)}`);
    expect(row).not.toHaveTextContent(/Failed|Asia\/Calcutta|You've hit/);
    expect(document.body).not.toHaveTextContent(/1 failed/);
  });
  it('offers Switch agent on the card when another agent has an account, and it opens the chat with the agent picker', async () => {
    const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
    const view = seed(SAID, [personal, gem]);
    const btn = within(screen.getByTestId('inbox-row')).getByTestId('inbox-limit-switch');
    expect(btn).toHaveTextContent('Switch agent');
    await view.user.click(btn);
    await vi.waitFor(() => expect(useSwitcher.getState().scope).toBe(switcherScope('s1', null)));
    expect(view.store.getState().activeSessionByProject.p1).toBe('s1');
    act(() => useSwitcher.getState().close());
  });
  it('with no other agent to take the chat the card has no Switch agent, only Open chat', () => {
    seed(SAID);
    const row = screen.getByTestId('inbox-row');
    expect(within(row).queryByTestId('inbox-limit-switch')).toBeNull();
    expect(within(row).getByTestId('inbox-open')).toBeInTheDocument();
  });
  it('the card title is the full first message when the short name was cut, and wraps to two lines before it is cut', () => {
    const view = seed(SAID);
    view.unmount();
    renderWithIdx(<InboxPage />, {
      client: createFakeHost({ 'session.results': () => [] }),
      state: {
        connection: 'open', view: 'home', windowProjectIds: ['p1'], profiles: [personal],
        projects: { p1: makeProject({ id: 'p1', name: 'harbor-notes', kind: 'repo', path: '/code/harbor-notes', quick: false }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', title: 'Move the sync queue into its own module…', titleFull: 'Move the sync queue into its own module and keep the tests green.', status: 'error', lastError: SAID, lastActivityAt: NOW - 60_000, createdAt: NOW - 3_600_000 }) },
        attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'error', since: NOW - 60_000 })],
      },
    });
    openCards();
    const title = within(screen.getByTestId('inbox-row')).getByTestId('row-title');
    expect(title).toHaveTextContent('Move the sync queue into its own module and keep the tests green.');
    expect(title.querySelector('span')!.className).toMatch(/line-clamp-2/);
    expect(title.querySelector('span')!.className).not.toMatch(/\btruncate\b/);
    expect(title.className).toMatch(/flex-1/);
  });
  it('any other error is still a Failed card', () => {
    seed('The CLI exited with code 1');
    expect(within(screen.getByTestId('inbox-row')).getByTestId('risk-chip')).toHaveTextContent('Failed');
  });
});
