import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_CARD, LIMIT_REACHED } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import type { Message } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useLabsStore } from '../store/labs';
import { LimitReached } from './LimitReached';
import { chatReach } from './limit';
import { useAccountMeta } from './meta';

/** IDX-728: the limit card for a CLI that reports a quota failure (Gemini, Grok, Cursor), behind Labs ▸ Limit card. */
const L = LIMIT_CARD.copy;
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
const gem2 = makeProfile({ id: 'gem2', label: 'Gem two', provider: 'gemini', kind: 'gemini-google' });
const claude = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const note = (ts = Date.now() - 1000): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts, parts: [{ type: 'notice', kind: 'limit', title: LIMIT_CARD.noticeTitle, detail: 'Quota exceeded', tone: 'warning', limitStatus: 'rejected' }] });
const state = (kind: 'gemini' | 'grok', profiles = [gem, claude], messages: Message[] = [note()]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'gem', kind, providerSessionId: 'prov' }) },
  profiles, messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] }), ...messages] },
});
const setLab = (st: 'on' | 'off'): void => {
  const row = { id: LIMIT_CARD.labId, name: 'Limit card', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state: st, projects: [], cap: null } as LabRow;
  act(() => useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' }));
};
beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); setLab('on'); });
afterEach(() => act(() => useLabsStore.setState({ snapshot: null, load: 'loading' })));

describe('limit card for a non-Claude CLI (IDX-728)', () => {
  it('a quota note shows the card with the CLI named, the reset unknown said plainly, and no Wait (nothing to wait for)', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini') });
    expect(screen.getByTestId('limit-title')).toHaveTextContent(/^Usage limit reached/);
    expect(screen.getByTestId('limit-next')).toHaveTextContent(L.next('Gemini', null));
    expect(screen.getByTestId('limit-next')).not.toHaveTextContent('Claude');
    expect(screen.queryByTestId('limit-wait')).toBeNull();
    expect(screen.queryByTestId('limit-usage')).toBeNull();
    const tick = screen.getByTestId('limit-resume-tick');
    expect(tick).not.toBeChecked();
    expect(tick).toBeDisabled();
    expect(screen.getByText(L.resumeTick)).toBeInTheDocument();
    expect(screen.getByTestId('limit-resume-closed')).toHaveTextContent(L.resumeClosed);
  });

  it('a tick with a reset time schedules one Continue and Undo clears it; nothing is sent by the tick', async () => {
    const at = Date.now() + 3_600_000;
    const client = createFakeHost({
      'limitResume.arm': (p) => ({ sessionId: p.sessionId, at: p.at }),
      'limitResume.clear': () => ({ ok: true as const }),
    });
    const { user, store } = renderWithIdx(<LimitReached sessionId="s1" />, {
      client,
      state: state('gemini', [gem, claude], [makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Weekly limit reached', limitStatus: 'rejected', tone: 'warning', resetsAt: at }] })]),
    });
    const tick = screen.getByTestId('limit-resume-tick');
    expect(tick).toBeEnabled();
    expect(tick).not.toBeChecked();
    await user.click(tick);
    await waitFor(() => expect(screen.getByTestId('limit-resume-armed')).toHaveTextContent(/Will continue at /));
    expect(client.calls.filter((c) => c.method === 'limitResume.arm').map((c) => c.params)).toEqual([{ sessionId: 's1', at }]);
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(store.getState().resumeAt.s1).toBe(at);
    await user.click(screen.getByTestId('limit-resume-undo'));
    expect(screen.getByTestId('limit-resume-tick')).not.toBeChecked();
    expect(client.calls.some((c) => c.method === 'limitResume.clear')).toBe(true);
    expect(store.getState().resumeAt.s1).toBeUndefined();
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
    await user.click(screen.getByRole('button', { name: /Switch account/ }));
    expect(screen.getByRole('menuitem', { name: /Gem two/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Personal/ })).toBeNull();
  });

  it('no hand-off button when no other CLI has an account', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: state('gemini', [gem, gem2]) });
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
