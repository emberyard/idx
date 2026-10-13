import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');

type Handler = (p: Record<string, unknown>) => unknown;
const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Greet', providerSessionId: 'prov' });
const state = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, sessions: { s1 },
  messages: { s1: [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello **there**.')] }),
  ] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
};
const press = (key: string) => fireEvent.keyDown(window, { key, metaKey: true, shiftKey: true });

describe('session keys from the shortcut table', () => {
  it('⌘⇧C copies the last answer, ⌘⇧M the transcript', async () => {
    renderWithIdx(<ChatView />, { state });
    press('c');
    // Under a loaded machine the clipboard round trip can exceed waitFor's 1 s default (seen flaking on main too).
    await vi.waitFor(async () => expect(await navigator.clipboard.readText()).toBe('Hello **there**.'), { timeout: 5000 });
    press('m');
    await vi.waitFor(async () => expect(await navigator.clipboard.readText()).toMatch(/^# Greet\n/), { timeout: 5000 });
  });
  it('⌘⇧E opens the title editor, ⌘⇧D forks', async () => {
    const { client } = renderWithIdx(<ChatView />, { state });
    act(() => { press('e'); });
    expect(screen.getByRole('textbox', { name: 'Chat title' })).toBeInTheDocument();
    (client.handlers as Record<string, Handler>)['session.fork'] = () => ({ ...s1, id: 's2' });
    await act(async () => { press('d'); });
    expect(client.calls).toContainEqual({ method: 'session.fork', params: { sessionId: 's1' } });
  });
  it('⌘⇧⌫ archives the session (hidden at once with Undo; the host call waits out the Undo window)', () => {
    const { store, client } = renderWithIdx(<ChatView />, { state });
    act(() => { press('Backspace'); });
    expect(store.getState().pendingArchive).toEqual({ s1: true });
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.archive')).toBe(false);
  });
  it('⌘⇧L jumps to the latest message', () => {
    renderWithIdx(<ChatView />, { state });
    const el = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 3000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 500 });
    el.scrollTop = 100;
    fireEvent.scroll(el);
    act(() => { press('l'); });
    expect(el.scrollTop).toBe(3000);
  });
});
