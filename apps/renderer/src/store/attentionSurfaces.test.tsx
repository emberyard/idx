import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useNeedsYouSurfaces } from '../app/useNeedsYouSurfaces';
import { SettingsNav } from '../settings/SettingsNav';
import { SettingsView } from '../settings/SettingsView';
import { ProjectStrip } from '../shell/ProjectStrip';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { installResizeObserver } from '../test/resizeObserver';
import { renderWithIdx } from '../test/render';
import { needsYouByProject, needsYouList } from './attention';
import { IdxProvider } from './context';
import { createIdxStore } from './store';
import type { Finding } from './observer';
import { useObserverStore } from './observerStore';
import { waitingChats } from './needsYou';
import { windowTitle } from './selectors';

/**
 * ticket 636: every attention surface derives from the single Needs you list. The audit's seed: 13 projects, 120 chats, 45 old finished
 * replies (unread), some chats working, and ONE approval. Expected: title "(1)", one tab marked, Dock report = that one chat.
 */
function seed() {
  const projects = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`p${i}`, makeProject({ id: `p${i}`, name: `proj-${i}`, kind: 'repo', quick: false })]));
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  const attention: ReturnType<typeof makeAttention>[] = [];
  for (let i = 0; i < 120; i++) {
    const projectId = `p${i % 13}`;
    const id = `c${i}`;
    const finished = i < 45;
    const working = i >= 45 && i < 50;
    sessions[id] = makeSession({ id, projectId, status: finished ? 'done' : working ? 'working' : 'idle' });
    if (finished) attention.push(makeAttention({ sessionId: id, projectId, kind: 'done' }));
  }
  sessions['ask'] = makeSession({ id: 'ask', projectId: 'p7', status: 'needs_you' });
  attention.push(makeAttention({ sessionId: 'ask', projectId: 'p7', kind: 'permission' }));
  return { projects, sessions, attention, permissions: {}, pendingArchive: {}, windowProjectIds: Object.keys(projects), activeProjectId: 'p0', activeSessionByProject: {} };
}

describe('ticket 636 attention surfaces read the one Needs you list', () => {
  it('seed: 45 finished + 5 working + 1 approval -> the list holds the approval only; title (1); one project counted', () => {
    const s = seed();
    const list = needsYouList(waitingChats(s), [], s.sessions);
    expect(list.map((e) => e.sessionId)).toEqual(['ask']);
    expect(windowTitle(s, 'App', list.length)).toBe('(1) proj-0 + 12 more');
    expect([...needsYouByProject(list)]).toEqual([['p7', 1]]);
  });

  it('a Stuck / Failing chat (Observer) counts in the title and the project count like a request', () => {
    const s = seed();
    const stuck: Finding = { rule: 'stuck', sessionId: 'c60', since: 2, from: 1, text: 'Stuck' };
    const list = needsYouList(waitingChats(s), [stuck], s.sessions);
    expect(list).toHaveLength(2);
    expect(windowTitle(s, 'App', list.length)).toMatch(/^\(2\) /);
    expect(needsYouByProject(list).get(`p${60 % 13}`)).toBe(1);
  });

  it('project tabs: exactly one tab marked (a quiet number), no spinner or check on any tab', () => {
    installResizeObserver();
    renderWithIdx(<ProjectStrip />, { state: seed() });
    // ticket 652: unread replies roll up as the ink dot (never a spinner or check); needs you stays one quiet number.
    const marks = screen.getByRole('tablist').querySelectorAll('[data-glyph]:not([data-glyph="unread"])');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveAttribute('data-glyph', 'needs-you-count');
    expect(within(screen.getByRole('tab', { name: /proj-7/ })).getByRole('img', { name: '1 needs you' })).toBeInTheDocument();
  });

  it('Dock badge: the window reports exactly the Needs you chat ids to main, and again when the list changes', async () => {
    const report = pm().reportNeedsYou as ReturnType<typeof vi.fn>;
    report.mockClear();
    const { store } = renderWithIdx(<Probe />, { state: seed() });
    await waitFor(() => expect(report).toHaveBeenLastCalledWith(['ask']));
    act(() => store.setState({ attention: store.getState().attention.filter((a) => a.kind === 'done') }));
    await waitFor(() => expect(report).toHaveBeenLastCalledWith([]));
    act(() => useObserverStore.getState().set(new Map([['c60', [{ rule: 'loop', sessionId: 'c60', since: 2, from: 1, text: 'Failing' } satisfies Finding]]])));
    await waitFor(() => expect(report).toHaveBeenLastCalledWith(['c60']));
    act(() => useObserverStore.getState().set(new Map()));
  });

  it('hook returns the same list it reports', () => {
    const { result } = renderHook(() => useNeedsYouSurfaces(), { wrapper: ({ children }) => renderWrapper(children) });
    expect(result.current.map((e) => e.sessionId)).toEqual(['ask']);
  });

  it('Settings: "Notify when a chat needs me" on, "Notify when a chat finishes" off by default; turning it on saves, Reset turns it off', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { client, state: { view: 'settings' } });
    const needs = await screen.findByRole('switch', { name: 'Notify when a chat needs me' });
    const finished = await screen.findByRole('switch', { name: 'Notify when a chat finishes' });
    await waitFor(() => expect(finished).toBeEnabled());
    expect(needs).toBeChecked();
    expect(finished).not.toBeChecked();
    expect(document.querySelector('[data-action=reset-notify-finished]')).toBeNull();
    await user.click(finished);
    expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ notifyFinished: true });
    const reset = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-action=reset-notify-finished]');
      expect(b).toBeTruthy();
      return b!;
    });
    await user.click(reset);
    expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ notifyFinished: false });
  });
});

function Probe() {
  useNeedsYouSurfaces();
  return null;
}

function renderWrapper(children: ReactNode) {
  return <IdxProvider store={createIdxStore('w1', seed())} client={createFakeHost()}>{children}</IdxProvider>;
}
