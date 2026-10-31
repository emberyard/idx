import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useStopConfirm } from './stopState';
import { resetEscRepeat } from './useRequestStop';
import { SENDING } from '#config';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { usePrefs } from '../theme/prefs';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const state = (status: 'idle' | 'working', extra = {}) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
// The model picker loads the chat's catalogue (account.models, then session.models); these tests are about turn control.
const methods = (calls: { method: string }[]) => calls.map((c) => c.method).filter((m) => m !== 'session.models' && m !== 'account.models' && m !== 'prompt.history');


afterEach(() => { resetEscRepeat(); useStopConfirm.getState().close(); });
describe('Composer', () => {
  it('with the chat header hidden, the context meter and Running tray sit by the composer (ticket 62 fallback)', () => {
    const ctx = makeMessage({ id: 'context:r', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 144_000, maxTokens: 200_000, percentage: 72 }] }); // ticket 632: the chip shows from 70% up
    const withCtx = { messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('p')] }), ctx] } };
    const { unmount } = renderWithIdx(<Composer />, { state: state('idle', withCtx) });
    expect(screen.queryByTestId('context-meter')).toBeNull(); // the header shows it
    unmount();
    act(() => usePrefs.getState().update({ sessionHeader: false }));
    try {
      renderWithIdx(<Composer />, { state: state('idle', withCtx) });
      expect(screen.getByTestId('context-meter')).toHaveTextContent('72% context');
    } finally {
      act(() => usePrefs.getState().update({ sessionHeader: true }));
    }
  });
  it('an empty sandbox reads as a fresh chat; anything else is a neutral "Message" (not every chat is about code)', () => {
    const sandbox = { projects: { p1: makeProject({ id: 'p1', kind: 'sandbox' }) }, messages: { s1: [] } };
    const { unmount } = renderWithIdx(<Composer />, { state: state('idle', sandbox) });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', 'Start a chat · @ for files · / for commands');
    unmount();
    const repo = { projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, messages: { s1: [] } };
    renderWithIdx(<Composer />, { state: state('idle', repo) });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', 'Message · @ for files · / for commands');
  });
  it('sandbox with history keeps the normal placeholder; a focus request focuses the box', async () => {
    const { store } = renderWithIdx(<Composer />, { state: state('idle', { projects: { p1: makeProject({ id: 'p1', kind: 'sandbox' }) } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toHaveAttribute('placeholder', 'Message · @ for files · / for commands');
    expect(box).not.toHaveFocus();
    act(() => store.setState({ composerFocus: 1 }));
    expect(box).toHaveFocus();
  });
  it('sends on Enter, newline on Shift+Enter, and clears', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'line1{Shift>}{Enter}{/Shift}line2{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'line1\nline2', attachments: [] } });
    expect(box).toHaveValue('');
  });
  it('ticket 63: Enter while working sends to the host at once (it queues the message into the running turn)', async () => {
    const { user, store, client } = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.getByText(/send now/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'later{Enter}');
    expect(methods(client.calls)).toEqual(['session.send']);
    expect(client.calls.at(-1)?.params).toEqual({ sessionId: 's1', text: 'later', attachments: [] });
    expect(store.getState().queued.s1 ?? []).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });
  it('ticket 63: a queued message taken back to edit lands in its composer before what was typed', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('working') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'new words');
    act(() => store.setState({ composerPut: { key: 's1', text: 'queued words', nonce: 1 } }));
    expect(box).toHaveValue('queued words\nnew words');
    expect(store.getState().composerPut).toBeNull();
    // Another chat's text is parked for that chat's composer, not put here.
    act(() => store.setState({ composerPut: { key: 's9', text: 'elsewhere', nonce: 2 } }));
    expect(box).toHaveValue('queued words\nnew words');
    expect(store.getState().composerDrafts.s9).toBe('elsewhere');
  });
  it('redirects with ⌘Enter while working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'stop{Meta>}{Enter}{/Meta}');
    expect(methods(client.calls)).toEqual(['session.interrupt', 'session.send']);
  });
  it('IDX-665: the Stop button asks first; Enter stops', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual([]);
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(methods(client.calls)).toEqual(['session.takeQueued']);
  });
  it('IDX-221: Esc in the composer asks first (Enter stops); Esc with the @ menu open only closes the menu', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '@');
    await user.keyboard('{Escape}');
    expect(methods(client.calls)).not.toContain('session.takeQueued');
    await user.keyboard('{Escape}');
    expect(methods(client.calls)).not.toContain('session.takeQueued');
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(methods(client.calls)).toContain('session.takeQueued');
  });
  it('the Stop tooltip names both keys', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('working') });
    await user.hover(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop (⌘.) · asks first');
  });
  it('Stop stays visible while you type during a turn, beside Send now and Send buttons', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'next');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(methods(client.calls)).toEqual(['session.send']);
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual(['session.send']);
    expect(screen.getByTestId('stop-confirm')).toBeInTheDocument();
  });
  it('recalls the previous prompt with ↑', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt');
  });
  it('IDX-350: ↑ also recalls prompts from the project\'s other chats (newest first, this chat\'s last), and a new chat has them too', async () => {
    const host = createFakeHost({ 'prompt.history': () => ['from another chat', 'older from another chat', 'earlier prompt'] });
    const { user } = renderWithIdx(<Composer />, { state: state('idle'), client: host });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt'); // this chat's own prompt is nearest
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('from another chat');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('older from another chat');
  });
  it('ticket 351: Shift+Tab cycles the permission mode and keeps the focus in the box', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: { ...state('idle'), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', permissionMode: 'ask' }) } } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(client.calls.filter((c) => c.method === 'session.setMode').map((c) => c.params)).toEqual([{ sessionId: 's1', mode: 'accept-edits' }]);
    expect(box).toHaveFocus();
  });
  it('ticket 351: Esc Esc clears the typed text and Up brings it back; so does Ctrl+C; one Esc changes nothing', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle', { messages: { s1: [] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'half a thought');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('half a thought');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('half a thought');
    await user.keyboard('{Control>}c{/Control}');
    expect(box).toHaveValue('');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('half a thought');
  });
  it('ticket 352: Ctrl+R searches earlier prompts: type filters, ↵ puts one in the box (never sends), Esc keeps the draft', async () => {
    const host = createFakeHost({ 'prompt.history': () => ['check the build', 'run the tests', 'build the docs'] }); // the host sends newest first
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle', { messages: { s1: [] } }), client: host });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'my draft');
    await user.keyboard('{Control>}r{/Control}');
    expect(box).toHaveValue('');
    expect(box).toHaveAttribute('placeholder', 'Search earlier prompts…');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['check the build', 'run the tests', 'build the docs']); // newest first
    await user.type(box, 'build');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['check the build', 'build the docs']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box).toHaveValue('build the docs');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    await user.keyboard('{Control>}r{/Control}');
    await user.type(box, 'zzz');
    expect(screen.getByText('No earlier prompt matches')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('build the docs'); // the draft from before the search
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('ticket 199: stays typeable while a permission is pending (the message is held for after the answer)', () => {
    renderWithIdx(<Composer />, { state: state('working', { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toBeEnabled();
    expect(box).toHaveAttribute('placeholder', SENDING.waitingPlaceholder);
  });
  it('the composer slab shows a focus ring while the message box has focus', () => {
    renderWithIdx(<Composer />, { state: state('idle') });
    expect(screen.getByRole('form', { name: 'Composer' }).className).toContain('composer-surface');
    // The slab's hairline firms to the input border while anything inside has focus (IDX-11: no 2-px halo; IDX-54: neutral, no accent).
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles.css'), 'utf8');
    expect(css).toMatch(/@utility composer-surface \{[^}]*&:focus-within \{ outline-color: var\(--idx-input\); \}/);
  });
});
