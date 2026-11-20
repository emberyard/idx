import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { DEFAULT_PREFS, setProjectSurface, usePrefs } from '../theme/prefs';

vi.mock('../terminal/TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => <div data-testid="terminal-view" data-id={terminalId} />,
}));
vi.mock('../terminal', async (orig) => ({
  ...(await orig<typeof import('../terminal')>()),
  TerminalView: ({ terminalId }: { terminalId: string }) => <div data-testid="terminal-view" data-id={terminalId} />,
}));
const { ChatView } = await import('./ChatView');

const claude = makeProfile();
const base = {
  profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }), p2: makeProject({ id: 'p2', kind: 'repo' }) },
};
const created = (c: { calls: Array<{ method: string }> }) => c.calls.filter((x) => x.method === 'session.create' || x.method === 'session.quickStart').length;
afterEach(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); });

describe('ticket 423: a new Claude terminal chat is a draft until Start', () => {
  it('every entry point opens the Start card and creates nothing (new chat, per-project plus, palette/shortcut terminal)', async () => {
    setProjectSurface('p1', 'terminal');
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, kind: p.kind }) });
    const store = createIdxStore('w1', base);
    const actions = createActions(client, store);
    await actions.newSession(); // ⌘T / palette "New chat in this project"
    await actions.newChatInProject('p1'); // sidebar plus
    await actions.newTerminalChat(); // ⌥⌘T / palette "New chat in terminal"
    expect(created(client)).toBe(0);
    expect(store.getState().draft.surface).toBe('terminal');
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(Object.keys(store.getState().sessions)).toHaveLength(0);
    actions.dispose();
  });

  it('shows Start (and Enter on it starts): exactly one session and one terminal tab, then the draft is gone', async () => {
    setProjectSurface('p1', 'terminal');
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, kind: p.kind }) });
    const { user, store } = renderWithIdx(<ChatView />, { client, state: { ...base } });
    const actions = createActions(client, store);
    await actions.newSession();
    expect(await screen.findByTestId('terminal-draft')).toBeInTheDocument();
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument();
    expect(created(client)).toBe(0);
    await user.click(screen.getByTestId('terminal-draft-start'));
    expect(created(client)).toBe(1);
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'p1', kind: 'claude', deferStart: true });
    expect(store.getState().draft.surface).toBeUndefined();
    expect(store.getState().terminals.p1).toHaveLength(1);
    actions.dispose();
  });

  it('abandoning the draft (another chat, another project) discards it silently and creates nothing', async () => {
    setProjectSurface('p1', 'terminal');
    const client = createFakeHost({});
    const other = makeSession({ id: 'o1', projectId: 'p1' });
    const store = createIdxStore('w1', { ...base, sessions: { o1: other } });
    const actions = createActions(client, store);
    await actions.newSession();
    expect(store.getState().draft.surface).toBe('terminal');
    actions.selectSession('p1', 'o1');
    expect(store.getState().draft.surface).toBeUndefined();
    await actions.newSession();
    await actions.openProject('p2');
    expect(store.getState().draft.surface).toBeUndefined();
    expect(created(client)).toBe(0);
    actions.dispose();
  });

  it('"Write in the chat instead" turns the draft into the composer, still nothing created; a Gemini account never gets the card', async () => {
    setProjectSurface('p1', 'terminal');
    const client = createFakeHost({});
    const { user, store } = renderWithIdx(<ChatView />, { client, state: { ...base } });
    const actions = createActions(client, store);
    await actions.newSession();
    await user.click(await screen.findByRole('button', { name: 'Write in the chat instead' }));
    expect(screen.queryByTestId('terminal-draft')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Message')).toBeInTheDocument();
    expect(created(client)).toBe(0);
    actions.dispose();
  });

  it('a chat-surface project is unchanged: the composer, no card', async () => {
    const client = createFakeHost({});
    const { store } = renderWithIdx(<ChatView />, { client, state: { ...base } });
    const actions = createActions(client, store);
    await actions.newSession();
    expect(store.getState().draft.surface).toBeUndefined();
    expect(screen.queryByTestId('terminal-draft')).not.toBeInTheDocument();
    expect(created(client)).toBe(0);
    actions.dispose();
  });
});
