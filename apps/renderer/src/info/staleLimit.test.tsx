import { screen, within } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { limitReached, limitView } from '@idx/protocol/limit-view';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useAccountMeta } from '../accounts/meta';
import { ChatInfo } from './ChatInfoView';
import { resetInfoTab } from './infoTab';

const H = 3_600_000;
const D = 24 * H;
const NO_SERVERS = () => createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'session.contextMap': () => ({ sessionId: 's1', cli: 'claude', level: 'total', takenAt: 1, usedTokens: 0, maxTokens: 600_000, slices: [] }) as never });
const section = (name: string) => screen.getByRole('region', { name });
const state = (messages: ReturnType<typeof makeMessage>[], profiles = [makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })]) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) }, profiles,
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude' }) }, activeSessionByProject: { p1: 's1' },
  messages: { s1: messages },
});
const refusal = (ts: number, extra: Record<string, unknown> = {}, id = 'lim') => makeMessage({ id, sessionId: 's1', role: 'system', ts, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', limitStatus: 'rejected', tone: 'warning', ...extra }] as never });
const reply = (ts: number, text = 'Done, everything is merged.', extra: Record<string, unknown> = {}) => makeMessage({ id: `r${ts}`, sessionId: 's1', role: 'assistant', ts, parts: [{ type: 'text', text }] as never, ...extra });
// A chat with nothing to say shows no Status block at all (IDX-1899), so "Ready" is the block being absent.
const status = () => screen.queryByRole('region', { name: 'Status' })?.querySelector('[data-info-status-word]')?.textContent ?? 'Ready';

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } resetInfoTab(); act(() => useAccountMeta.setState({ usage: {}, details: {}, loaded: true })); });

describe('IDX-1541: a refusal ends when it is over, on every surface that reads the chat', () => {
  it('still current (no reset passed, no newer reading, no later reply): Limit reached, with its reset', () => {
    const now = Date.now();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([refusal(now - 1000, { resetsAt: now + 2 * H })]) });
    expect(status()).toBe('Limit reached');
    expect(section('Status')).toHaveTextContent(/Resets/);
  });

  it('refusal with no reset time, then a newer account reading: the account\'s own word clears it', () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: { a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 2, resetsAt: now + 5 * D, at: now }] } } as never }));
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([refusal(now - 60_000)]) });
    expect(status()).toBe('Ready');
  });

  it('refusal whose reset time has passed: Ready', () => {
    const now = Date.now();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([refusal(now - 5 * H, { resetsAt: now - H })]) });
    expect(status()).toBe('Ready');
  });

  it('refusal with no reset time, then a real reply from the chat: Ready', () => {
    const now = Date.now();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([refusal(now - 60_000), reply(now - 1000)]) });
    expect(status()).toBe('Ready');
  });

  it('a sub-agent refusal does not block a chat that is answering; a sub-agent\'s own text is not the chat answering', () => {
    const now = Date.now();
    const sub = refusal(now - 60_000);
    sub.parentToolUseId = 'toolu_agent';
    const r1 = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([sub, reply(now - 1000)]) });
    expect(status()).toBe('Ready');
    r1.unmount();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([sub, reply(now - 1000, 'Agent notes.', { parentToolUseId: 'toolu_agent' })]) });
    expect(status()).toBe('Limit reached');
  });

  it('a long answer that talks about limits never reads as a refusal (the owner\'s chat: its own answers were turned into notices)', () => {
    const now = Date.now();
    const talk = `Status block reads: Usage limit reached.\n${'More about the work.\n'.repeat(40)}`;
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([refusal(now - 60_000), reply(now - 1000, talk)]) });
    expect(status()).toBe('Ready');
  });
});

describe('IDX-1541: other accounts after a reset', () => {
  it('a reading past its reset, or a full reading with no reset read long ago, is "no figure", not "at limit"; a current one still counts', async () => {
    const now = Date.now();
    act(() => useAccountMeta.setState({ usage: {
      a: { accountId: 'a', updatedAt: now, windows: [{ id: 'seven_day', percent: 2, resetsAt: now + 5 * D, at: now }] },
      afterReset: { accountId: 'afterReset', updatedAt: now - 2 * D, windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: now - H, at: now - 2 * D, statusAt: now - 2 * D }] },
      oldFull: { accountId: 'oldFull', updatedAt: now - 2 * D, windows: [{ id: 'seven_day', percent: 100, at: now - 2 * D }] },
      current: { accountId: 'current', updatedAt: now, windows: [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: now + D, at: now, statusAt: now }] },
      room: { accountId: 'room', updatedAt: now, windows: [{ id: 'seven_day', percent: 30, resetsAt: now + D, at: now }] },
    } as never }));
    const profiles = ['a', 'afterReset', 'oldFull', 'current', 'room'].map((id) => makeProfile({ id, label: id, provider: 'claude', kind: 'claude-subscription' }));
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([], profiles) });
    await user.click(screen.getByRole('tab', { name: 'Usage' }));
    await user.click(screen.getByRole('button', { name: /^Show all \(/ }));
    const figure = (id: string) => document.querySelector(`[data-limits-account="${id}"] [data-limit-value]`)?.textContent;
    // A reading past its reset, or a full one with no reset read long ago, is "Not reported" (still listed); a current one still counts.
    expect(['afterReset', 'oldFull'].map((id) => document.querySelector(`[data-limits-account="${id}"] [data-limits-note]`)?.textContent)).toEqual(['Not reported', 'Not reported']);
    expect([figure('current'), figure('room')]).toEqual(['Limit reached', '30% used \u00b7 70% left']);
  });
});

describe('IDX-1541: the one limit rule in the protocol', () => {
  const now = 1_800_000_000_000;
  it('a rejection ends on a later reading with room, not on one taken with the verdict', () => {
    const w = { id: 'seven_day', percent: 100, status: 'rejected' as const, resetsAt: now + D, at: now - H, statusAt: now - H };
    expect(limitReached(w, now)).toBe(true);
    expect(limitReached({ ...w, percent: 2, at: now - H }, now)).toBe(true);
    expect(limitReached({ ...w, percent: 2, at: now - 1000 }, now)).toBe(false);
  });
  it('a full reading with no reset time and no fresh read says nothing', () => {
    const u = { accountId: 'x', updatedAt: now - D, windows: [{ id: 'seven_day', percent: 100, at: now - D }] };
    expect(limitView(u as never, now).windows).toHaveLength(0);
  });
});

describe('IDX-1541: the context bar is never in a warning colour at 40%', () => {
  it('no segment uses an attention, warning or danger colour', async () => {
    const now = Date.now();
    const ctx = makeMessage({ id: 'c', sessionId: 's1', role: 'system', ts: now, parts: [{ type: 'context', usedTokens: 240_000, maxTokens: 600_000, percentage: 40 }] as never });
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { client: NO_SERVERS(), state: state([ctx]) });
    await user.click(screen.getByRole('tab', { name: 'Context' }));
    const bar = screen.getByRole('tabpanel').querySelector('[data-context-level]')!;
    expect(bar.getAttribute('data-context-level')).toBe('ok');
    for (const seg of bar.querySelectorAll('[data-bucket]')) expect(seg.className).not.toMatch(/attn|warning|danger/);
  });
});
