import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_CARD, LIMIT_REACHED, LIMIT_VIEW, WORDS } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import type { LimitResume, Message } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useLabsStore } from '../store/labs';
import { LimitReached } from './LimitReached';
import { chatReach } from './limit';
import { useAccountMeta } from './meta';
import { tipOf } from '../test/tooltip';

/** IDX-728: the limit card for a CLI that reports a quota failure (Gemini, Grok, Cursor), behind Labs ▸ Limit card. */
const L = LIMIT_CARD.copy;
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
const gem2 = makeProfile({ id: 'gem2', label: 'Gem two', provider: 'gemini', kind: 'gemini-google' });
const claude = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
/** Ticket 2032: the button that continues the chat at the reset. */
const atReset = () => screen.getByTestId('limit-at-reset');
/** Ticket 2032: the quieter ways are in the card's menu. */
const more = async (user: { click(e: Element): Promise<void> }): Promise<void> => { await user.click(screen.getByTestId('limit-more')); };
const note = (ts = Date.now() - 1000): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts, parts: [{ type: 'notice', kind: 'limit', title: LIMIT_CARD.noticeTitle, detail: 'Quota exceeded', tone: 'warning', limitStatus: 'rejected' }] });
const state = (kind: 'gemini' | 'grok', profiles = [gem, claude], messages: Message[] = [note()]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'gem', kind, providerSessionId: 'prov' }) },
  profiles, messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] }), ...messages] },
});
const wait = (o: Partial<LimitResume> & { sessionId: string; at: number }): LimitResume => ({ projectId: 'p1', profileId: 'gem', kind: 'gemini', state: 'waiting', source: 'auto', tries: 0, since: 1, ...o });
const setLab = (st: 'on' | 'off'): void => {
  const row = { id: LIMIT_CARD.labId, name: 'Limit card', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state: st, projects: [], cap: null } as LabRow;
  act(() => useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' }));
};
beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); setLab('on'); });
afterEach(() => act(() => useLabsStore.setState({ snapshot: null, load: 'loading' })));

describe('limit card for a non-Claude CLI (IDX-728)', () => {
  it('a quota note shows the card with the CLI named, the reset unknown said plainly, and no Wait (nothing to wait for)', async () => {
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini') });
    expect(screen.getByTestId('limit-title')).toHaveTextContent(LIMIT_VIEW.copy.reached);
    expect(screen.getByTestId('limit-line').textContent).toBe(WORDS.limit.line('Gemini · Gem', undefined, LIMIT_VIEW.copy.resetsUnknown));
    expect(screen.getByTestId('limit-next')).toHaveTextContent(L.next('Gemini', null));
    expect(screen.getByTestId('limit-next')).not.toHaveTextContent('Claude');
    // With no reset time neither way to wait can be picked, and each says why.
    expect(atReset()).toHaveAttribute('aria-disabled', 'true');
    expect(atReset()).toHaveAttribute('aria-pressed', 'false');
    expect(tipOf(atReset())).toBe(L.resumeNoTime);
    await more(user);
    expect(screen.getByRole('menuitemcheckbox', { name: new RegExp(L.whenTell) })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('menuitem', { name: LIMIT_REACHED.copy.openUsage })).toBeNull();
  });

  it('IDX-1499: a default account named like its CLI is said once in the title', () => {
    const plain = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-google' });
    renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini', [plain, claude]) });
    expect(screen.getByTestId('limit-line').textContent).toBe('Gemini. Reset time not reported.');
  });

  it('a tick with a reset time schedules one Continue and Undo clears it; nothing is sent by the tick', async () => {
    const at = Date.now() + 3_600_000;
    const client = createFakeHost({
      'limitResume.arm': (p) => wait({ sessionId: p.sessionId, at: p.at, source: 'you' }),
      'limitResume.clear': () => ({ ok: true as const }),
    });
    const { user, store } = renderWithIdx(<LimitReached sessionId="s1" />, {
      client,
      state: state('gemini', [gem, claude], [makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Weekly limit reached', limitStatus: 'rejected', tone: 'warning', resetsAt: at }] })]),
    });
    expect(atReset()).not.toHaveAttribute('aria-disabled');
    expect(atReset()).toHaveAttribute('aria-pressed', 'false'); // nothing is picked by default
    await user.click(atReset());
    await waitFor(() => expect(atReset()).toHaveAttribute('aria-pressed', 'true'));
    expect(tipOf(atReset())).toMatch(/^Waiting for Gemini limit · resumes /);
    expect(client.calls.filter((c) => c.method === 'limitResume.arm').map((c) => c.params)).toEqual([{ sessionId: 's1', at }]);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(store.getState().resumeAt.s1).toMatchObject({ at, state: 'waiting' });
    await user.click(atReset()); // pressing it again clears it
    expect(atReset()).toHaveAttribute('aria-pressed', 'false');
    expect(client.calls.some((c) => c.method === 'limitResume.clear')).toBe(true);
    expect(store.getState().resumeAt.s1).toBeUndefined();
  });

  it('a wait the host armed by itself (kept across a restart) shows the waiting line and Cancel, and the hand-off stays offered', async () => {
    const at = Date.now() + 3_600_000;
    const client = createFakeHost({ 'limitResume.clear': () => ({ ok: true as const }) });
    const base = state('gemini', [gem, claude], [makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Weekly limit reached', limitStatus: 'rejected', tone: 'warning', resetsAt: at }] })]);
    const { user, store } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: { ...base, resumeAt: { s1: wait({ sessionId: 's1', at }) } } });
    expect(atReset()).toHaveAttribute('aria-pressed', 'true');
    expect(tipOf(atReset())).toMatch(/^Waiting for Gemini limit · resumes /);
    // Ticket 2032: the way on is rightmost, waiting beside it.
    expect(screen.getByTestId('limit-handoff').closest('[data-answer-row]')).toContainElement(atReset());
    expect(screen.getByTestId('limit-handoff').className).toMatch(/bg-primary/);
    await user.click(atReset());
    expect(client.calls.filter((c) => c.method === 'limitResume.clear').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    expect(store.getState().resumeAt.s1).toBeUndefined();
  });

  it('a wait that stopped says why, and the tick can set it again', () => {
    const at = Date.now() + 3_600_000;
    const base = state('gemini', [gem, claude], [makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Weekly limit reached', limitStatus: 'rejected', tone: 'warning', resetsAt: at }] })]);
    renderWithIdx(<LimitReached sessionId="s1" />, { state: { ...base, resumeAt: { s1: wait({ sessionId: 's1', at, state: 'stopped', reason: L.stopped.approval }) } } });
    expect(screen.getByTestId('limit-resume-stopped')).toHaveTextContent(L.stoppedLine(L.stopped.approval));
    expect(atReset()).not.toHaveAttribute('aria-disabled');
  });

  it('Switch agent only opens the model picker on its agents (ticket 1266); it sends and creates nothing', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: state('grok') });
    expect(useSwitcher.getState().scope).toBeNull();
    await user.click(screen.getByTestId('limit-handoff'));
    expect(useSwitcher.getState()).toMatchObject({ scope: 's1', start: 'rail' });
    useSwitcher.getState().close();
    expect(client.calls.filter((c) => /^session\.(create|send)$/.test(c.method))).toEqual([]);
  });

  it('Switch account lists the same CLI only, and picking one is the person\'s press (nothing switches by itself)', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: state('gemini', [gem, gem2, claude]) });
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    await more(user);
    await user.click(screen.getByRole('menuitem', { name: /Switch account/ }));
    expect(screen.getByRole('menuitem', { name: /Gem two/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Personal/ })).toBeNull();
  });

  it('no other CLI, but another sign-in of the same CLI: the way on names that account, and a press asks first (tickets 1340, 2032)', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: state('gemini', [gem, gem2]) });
    expect(screen.getByTestId('limit-banner')).toBeInTheDocument();
    const on = screen.getByTestId('limit-continue-account');
    expect(on).toHaveTextContent(WORDS.limit.continueWith('Gem two', undefined)); // nothing reported: nothing said about what is left
    await user.click(on);
    expect(screen.getByTestId('switch-warning')).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
  });

  it('no hand-off button when no other CLI and no other sign-in has an account', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini', [gem]) });
    expect(screen.getByTestId('limit-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('limit-handoff')).toBeNull();
  });

  it('a stored Off still shows the hand-off and the CLI-specific wording', () => {
    setLab('off');
    renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini') });
    expect(screen.getByTestId('limit-handoff')).toBeInTheDocument();
    expect(screen.getByTestId('limit-next')).toHaveTextContent(L.next('Gemini', null));
  });

  it('a Claude chat gets the hand-off too, and keeps its own wording', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: { ...state('gemini', [claude, gem]), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', providerSessionId: 'prov' }) } } });
    expect(screen.getByTestId('limit-handoff')).toBeInTheDocument();
    expect(screen.getByTestId('limit-next')).toHaveTextContent(LIMIT_REACHED.copy.next(null));
  });
});

describe('the note clears itself (IDX-728)', () => {
  const reply = makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 9, parts: [textPart('Here is the answer.')] });
  it('a real answer after the note means sending worked: no card; a limit message does not count as an answer', () => {
    const now = Date.now();
    const n = { ...note(now - 1000) };
    expect(chatReach(undefined, [n], now)).toMatchObject({ name: 'Usage' });
    expect(chatReach(undefined, [n, { ...reply, ts: now - 500 }], now)).toBeNull();
    expect(chatReach(undefined, [n, { ...reply, ts: now - 500, parts: [textPart("You've hit your limit")] }], now)).toMatchObject({ name: 'Usage' });
  });
  it('with no reset time it expires on its own', () => {
    const now = Date.now();
    expect(chatReach(undefined, [note(now - 31 * 60_000)], now)).toBeNull();
  });
});
