import { act, screen, waitFor } from '@testing-library/react';
import { USAGE_SAMPLES } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatInfo } from './ChatInfoView';

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); });

const state = (profile: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) },
  profiles: [makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-default', ...profile } as never)],
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude' }) },
  activeSessionByProject: { p1: 's1' },
});
const host = () => createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'usage.recheck': () => [] as never });
const rechecks = (h: ReturnType<typeof host>) => h.calls.filter((c) => c.method === 'usage.recheck');
const reading = (ageMs: number) => ({ a: { accountId: 'a', updatedAt: Date.now() - ageMs, windows: [{ id: 'seven_day', percent: 40, resetsAt: Date.now() + 86_400_000, at: Date.now() - ageMs }] } } as never);

describe('Details opening asks for one fresh reading (the account\'s newest reading is stale)', () => {
  it('a stale reading: one usage.recheck for that account, with the Details reason; the figure keeps saying its age meanwhile', async () => {
    useAccountMeta.setState({ usage: reading(USAGE_SAMPLES.detailsStaleAfterMs + 5_000) });
    let release: (v: never) => void = () => undefined;
    const h = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'usage.recheck': () => new Promise((r) => { release = r as never; }) as never });
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: h, state: state() });
    await waitFor(() => expect(rechecks(h)).toHaveLength(1));
    expect(rechecks(h)[0]!.params).toEqual({ accountId: 'a', reason: 'details' });
    expect(document.querySelector('[data-limit-window]')).toHaveTextContent(/as of 1 min ago/);
    await act(async () => { release([] as never); });
    expect(rechecks(h)).toHaveLength(1);
    expect(screen.getByTestId('chat-info')).toBeInTheDocument();
  });
  it('a fresh reading: no call', async () => {
    useAccountMeta.setState({ usage: reading(5_000) });
    const h = host();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: h, state: state() });
    await act(async () => { await Promise.resolve(); });
    expect(rechecks(h)).toHaveLength(0);
  });
  it('an agent that is switched off, not installed, or not Claude: no call', async () => {
    for (const extra of [{ off: true }, { available: false }]) {
      const h = host();
      const view = renderWithIdx(<ChatInfo sessionId="s1" />, { client: h, state: state(extra) });
      await act(async () => { await Promise.resolve(); });
      expect(rechecks(h)).toHaveLength(0);
      view.unmount();
    }
    const h = host();
    renderWithIdx(<ChatInfo sessionId="s1" />, { client: h, state: { ...state(), profiles: [makeProfile({ id: 'a', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never)], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'grok' }) } } });
    await act(async () => { await Promise.resolve(); });
    expect(rechecks(h)).toHaveLength(0);
  });
});
