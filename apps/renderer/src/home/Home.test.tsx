import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { COMPOSER, SEND_LATENCY, shortcutInfo, SHORTCUTS } from '#config';
import { shortcutForMenuCommand } from '../keys/shortcuts';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { NEW_CHAT_TITLE } from './HomeHero';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');
const { useGlobalShortcuts } = await import('../app/useGlobalShortcuts');

const placement = () => document.querySelector('[data-placement]')?.getAttribute('data-placement');
const png = () => Object.assign(new File(['x'], 'image.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });
function Shortcuts() { useGlobalShortcuts(); return null; }

describe('Home (IDX-25)', () => {
  it('IDX-1156: the page exposes exactly one level-1 heading', () => {
    renderWithIdx(<ChatView />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
  it('renders when no project is active: the line, the centred composer (focused), the start-a-chat placeholder', async () => {
    renderWithIdx(<ChatView />);
    expect(screen.getByRole('heading', { name: NEW_CHAT_TITLE })).toBeInTheDocument();
    expect(NEW_CHAT_TITLE).not.toMatch(/IDX/);
    expect(placement()).toBe('center');
    expect(document.querySelector('[data-new-chat-page]')).not.toBeNull();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByRole('banner', { name: 'Chat' })).toBeNull();
    const box = screen.getByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveAttribute('placeholder', COMPOSER.placeholderNew);
    expect(screen.getByRole('group', { name: 'Chat settings' })).toBeInTheDocument();
  });

  it('Enter creates a sandbox chat with the draft settings, opens it here, docks the composer and sends the message with its attachments', async () => {
    let release: () => void = () => {};
    const { user, client, store } = renderWithIdx(<ChatView />, { state: { draft: { model: 'opus', mode: 'accept-edits', profileId: 'personal' } } });
    client.handlers['session.quickStart'] = () => ({
      project: makeProject({ id: 'c1', name: 'chat-abc234', kind: 'sandbox' }),
      session: makeSession({ id: 'sq', projectId: 'c1' }),
    });
    client.handlers['session.send'] = () => new Promise((r) => { release = () => r(); });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, { clipboardData: { files: [png()], types: ['Files'] } });
    await screen.findByRole('img', { name: 'paste-1.png' });
    await user.type(box, 'build a todo app{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.send')).toBe(true));
    expect(client.calls.find((c) => c.method === 'session.quickStart')?.params).toEqual({ permissionMode: 'accept-edits', asPicked: true, firstPrompt: 'build a todo app', profileId: 'personal', model: 'opus', clientId: expect.any(String) });
    expect(client.calls.find((c) => c.method === 'session.send')?.params).toEqual({
      sessionId: 'sq', text: 'build a todo app', clientId: expect.any(String), attachments: [{ path: '/tmp/idx/paste-1.png', kind: 'image' }],
    });
    expect(store.getState().activeProjectId).toBe('c1');
    expect(store.getState().windowProjectIds).toContain('c1');
    expect(store.getState().activeSessionByProject.c1).toBe('sq');
    // The message is on its way: the composer has already docked (same element, no remount).
    expect(placement()).toBe('dock');
    expect(screen.getByRole('textbox', { name: 'Message' })).toBe(box);
    await act(async () => { release(); });
    expect(store.getState().sending).toEqual({});
  });

  it('a failed quick start keeps Home (nothing sent); ticket 663: the message stays as a bubble with Retry', async () => {
    const { user, client, store } = renderWithIdx(<ChatView />);
    client.handlers['session.quickStart'] = () => Promise.reject(new Error('disk full'));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'hi{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.quickStart')).toBe(true));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(store.getState().activeProjectId).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: SEND_LATENCY.copy.retry })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: SEND_LATENCY.copy.edit }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('hi');
    expect(screen.getByRole('heading', { name: NEW_CHAT_TITLE })).toBeInTheDocument();
  });

  it('⌘0 (Projects) and ⌘⇧H (Inbox) come from the shortcut table (native Go menu + ⌘K) and ⌘N is the New chat page: tabs kept, none active, last-used draft', async () => {
    const row = shortcutInfo('projects.go');
    expect(row).toMatchObject({ keys: ['mod+0'], menu: 'go', command: 'go-projects' });
    expect(shortcutInfo('inbox.go')).toMatchObject({ keys: ['mod+shift+i', 'mod+shift+h'], menu: 'go', command: 'go-inbox' });
    expect(SHORTCUTS.filter((s) => s.keys.some((k) => k === 'mod+shift+h'))).toHaveLength(1);
    // Unique among app-wide keys. IDX-65's page-scoped ⌘0 (actual size) only fires in main while a browser page has focus.
    expect(SHORTCUTS.filter((s) => s.scope === 'app' && s.keys.some((k) => k === 'mod+0'))).toHaveLength(1);
    expect(shortcutForMenuCommand('go-projects')).toEqual({ id: 'projects.go' });
    usePrefs.getState().update({ lastMode: 'plan', lastModel: 'sonnet', lastProfileId: 'work' });
    const { store } = renderWithIdx(<><Shortcuts /><ChatView /></>, { state: {
      windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' }) },
      profiles: [makeProfile({ id: 'personal' }), makeProfile({ id: 'work', label: 'Work' })],
      draft: { model: 'opus', mode: 'ask', profileId: 'personal' },
    } });
    expect(screen.queryByRole('heading', { name: NEW_CHAT_TITLE })).toBeNull();
    // ticket 456: ⌘N is the New chat page: no project in front, tabs kept, the last-used draft, the composer focused.
    act(() => { store.setState({ activeProjectId: null, view: 'home' }); }); // IDX-1162: with a project in front ⌘N is that project's chat
    act(() => { fireEvent.keyDown(window, { key: 'n', metaKey: true }); });
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'chat', windowProjectIds: ['p1'] });
    expect(store.getState().draft).toEqual({ model: 'sonnet', mode: 'plan', profileId: 'work' });
    expect(screen.getByRole('heading', { name: NEW_CHAT_TITLE })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus());
  });
  it('⌘⇧H opens the Inbox and ⌘0 opens the Projects page: tabs kept, none active', () => {
    const { store } = renderWithIdx(<Shortcuts />, { state: { windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' }) } } });
    act(() => { fireEvent.keyDown(window, { key: 'h', metaKey: true, shiftKey: true }); });
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'home', windowProjectIds: ['p1'] });
    act(() => { store.setState({ view: 'chat', activeProjectId: 'p1' }); });
    act(() => { fireEvent.keyDown(window, { key: '0', metaKey: true }); });
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'projects' });
  });
});
