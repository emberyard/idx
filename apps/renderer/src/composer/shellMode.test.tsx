import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHELL_MODE } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { Composer } from './Composer';
import { decodeBox, encodeBox, useShellSettings } from './shellMode';
import { promptHistory } from './logic';
import { resetRestoreMemoryForTests } from '../store/restoreMemory';

const state = (extra = {}) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', path: '/work/my-app', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
const box = () => screen.getByRole('textbox', { name: 'Message' });
const shellCalls = (c: { method: string }[]) => c.filter((x) => x.method === 'session.runShell' || x.method === 'session.stopShell' || x.method === 'session.send');
const toastTitles = () => useToasts.getState().items.map((i) => i.title);
const form = () => screen.getByRole('form', { name: 'Composer' });
const host = (settings: object = { sandboxCleanupDays: 0, shellModeExplained: true }) => createFakeHost({ 'settings.get': () => settings as never, 'session.runShell': () => ({ messageId: 'shell:1' }) });

beforeEach(() => { useShellSettings.setState({ enabled: true, explained: false, loaded: false }); resetRestoreMemoryForTests(); });
afterEach(() => { useShellSettings.setState({ enabled: true, explained: false, loaded: false }); });

describe('ticket 357: the draft carries its mode', () => {
  it('encodes shell mode as a leading ! and reads it back', () => {
    expect(encodeBox(true, 'git status')).toBe('!git status');
    expect(encodeBox(false, 'hello')).toBe('hello');
    expect(decodeBox('!git status')).toEqual({ shell: true, text: 'git status' });
    expect(decodeBox('plain')).toEqual({ shell: false, text: 'plain' });
    expect(decodeBox(encodeBox(true, ''))).toEqual({ shell: true, text: '' });
  });
  it('the history lists a command run with ! as !command, after the prompts', () => {
    const ran = makeMessage({ sessionId: 's1', role: 'system', parts: [{ type: 'shell', command: 'git status', cwd: '/w', status: 'done', output: '', exitCode: 0, startedAt: 1, context: 'pending' }] });
    expect(promptHistory([makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('hello')] }), ran], 10)).toEqual(['hello', '!git status']);
  });
});

describe('ticket 357: shell mode in the message box', () => {
  it('a ! first switches to shell mode: visible label with the folder, firm ring, the ! is not in the box; Esc leaves and keeps the command', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), '!');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    expect(box()).toHaveValue('');
    expect(screen.getByText(SHELL_MODE.copy.label('my-app'))).toBeInTheDocument();
    expect(box()).toHaveAttribute('placeholder', SHELL_MODE.copy.placeholder);
    await user.type(box(), 'ls -la');
    await user.keyboard('{Escape}');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('ls -la');
  });
  it('Backspace on an empty box leaves shell mode; Backspace with text only deletes', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), '!ab');
    await user.keyboard('{Backspace}{Backspace}');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    expect(box()).toHaveValue('');
    await user.keyboard('{Backspace}');
    expect(form()).not.toHaveAttribute('data-mode');
  });
  it('a ! typed after other text, or in the middle, is just a character; a paste starting with ! stays text (IDX-1183)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), 'wow!');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('wow!');
    await user.clear(box());
    await user.click(box());
    await user.paste('!echo pasted');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('!echo pasted');
  });
  it('Enter runs the command through the host, sends nothing to the agent, clears the box and drops back to normal mode', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), '!git status{Enter}');
    expect(shellCalls(client.calls)).toEqual([{ method: 'session.runShell', params: { sessionId: 's1', command: 'git status' } }]);
    expect(box()).toHaveValue('');
    expect(form()).not.toHaveAttribute('data-mode');
    await user.type(box(), '!ls{Enter}');
    expect(shellCalls(client.calls).map((c) => (c as unknown as { params: { command: string } }).params.command)).toEqual(['git status', 'ls']);
  });
  it('the first time it explains and asks; Cancel runs nothing and keeps the command; Run it saves the answer and runs', async () => {
    const client = host({ sandboxCleanupDays: 0 });
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), '!rm -rf build{Enter}');
    expect(screen.getByTestId('shell-first-use')).toHaveTextContent(SHELL_MODE.copy.firstUseTitle);
    expect(screen.getByTestId('shell-first-use')).toHaveTextContent('my-app');
    expect(shellCalls(client.calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: SHELL_MODE.copy.firstUseCancel }));
    expect(screen.queryByTestId('shell-first-use')).toBeNull();
    expect(box()).toHaveValue('rm -rf build');
    expect(shellCalls(client.calls)).toEqual([]);
    await user.click(box());
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: SHELL_MODE.copy.firstUseRun }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ shellModeExplained: true });
    expect(shellCalls(client.calls)).toEqual([{ method: 'session.runShell', params: { sessionId: 's1', command: 'rm -rf build' } }]);
    expect(useShellSettings.getState().explained).toBe(true);
  });
  it('Esc on the explanation cancels it', async () => {
    const client = host({ sandboxCleanupDays: 0 });
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), '!ls{Enter}');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('shell-first-use')).toBeNull();
    expect(shellCalls(client.calls)).toEqual([]);
  });
  it('with the setting off a ! is only a character and the chat sends it as a message', async () => {
    const client = host({ sandboxCleanupDays: 0, shellMode: false });
    useShellSettings.setState({ enabled: false, explained: false, loaded: true });
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), '!ls{Enter}');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(shellCalls(client.calls)).toEqual([{ method: 'session.send', params: { sessionId: 's1', text: '!ls', attachments: [] } }]);
  });
  it('turning the setting off while the mode is on puts the box back to a normal message', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), '!ls');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    act(() => useShellSettings.setState({ enabled: false, loaded: true }));
    expect(form()).not.toHaveAttribute('data-mode');
  });
  it('a waiting approval blocks running (a toast, nothing sent)', async () => {
    const approval = { permissions: { s1: [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf build' } })] } };
    const client = host();
    const first = renderWithIdx(<Composer />, { client, state: state(approval) });
    await first.user.type(box(), '!ls{Enter}');
    expect(shellCalls(client.calls)).toEqual([]);
    expect(toastTitles()).toContain(SHELL_MODE.copy.waitingApproval);
    expect(box()).toHaveValue('ls');
  });
  it('a waiting question does not block running a command', async () => {
    const q = { permissions: { s1: [makePermission({ id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which?', header: 'H', multiSelect: false, options: [{ label: 'a', description: '' }, { label: 'b', description: '' }] }] } })] } };
    const second = renderWithIdx(<Composer />, { client: host(), state: state(q) });
    await second.user.type(box(), '!ls{Enter}');
    expect(shellCalls(second.client.calls)).toEqual([{ method: 'session.runShell', params: { sessionId: 's1', command: 'ls' } }]);
  });
  it('a chat that has not started yet cannot run a command: it says so and keeps the text', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: { activeProjectId: 'p1', activeSessionByProject: { p1: null }, projects: { p1: makeProject({ id: 'p1', path: '/work/my-app', kind: 'repo' }) } } });
    await user.type(box(), '!ls{Enter}');
    expect(shellCalls(client.calls)).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent(SHELL_MODE.copy.needsChat); // IDX-1183: under the box, not a corner toast
    expect(toastTitles()).not.toContain(SHELL_MODE.copy.needsChat);
    expect(box()).toHaveValue('ls');
  });
  it('IDX-1183 UX-28: "Send as message" sends the command text as a normal message, "!" kept', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, shellModeExplained: true }) as never, 'session.create': () => makeSession({ id: 's9', projectId: 'p1' }) });
    const claude = makeProfile();
    const { user } = renderWithIdx(<Composer />, { client, state: { activeProjectId: 'p1', activeSessionByProject: { p1: null }, projects: { p1: makeProject({ id: 'p1', path: '/work/my-app', kind: 'repo' }) }, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, sessions: {}, messages: {} } });
    await user.type(box(), '!ls{Enter}');
    await user.click(screen.getByRole('button', { name: SHELL_MODE.copy.sendAsMessage }));
    expect(form()).not.toHaveAttribute('data-mode');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.create')).toBe(true)); // the chat starts: it was sent, not run as a command
    expect(client.calls.some((c) => c.method === 'session.runShell')).toBe(false);
  });
  it('IDX-1183 UX-28: pasted text that starts with "!" stays text; no shell mode, the "!" is kept', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.click(box());
    await user.paste('!important: read this first');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('!important: read this first');
  });
  it('Ctrl+C on an empty box stops the running command, else leaves shell mode', async () => {
    const running = makeMessage({ id: 'shell:7', sessionId: 's1', role: 'system', parts: [{ type: 'shell', command: 'sleep 30', cwd: '/w', status: 'running', output: '', startedAt: 1, context: 'pending' }] });
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state({ messages: { s1: [running] } }) });
    await user.type(box(), '!');
    await user.keyboard('{Control>}c{/Control}');
    expect(shellCalls(client.calls)).toEqual([{ method: 'session.stopShell', params: { sessionId: 's1', messageId: 'shell:7' } }]);
    expect(form()).toHaveAttribute('data-mode', 'shell');
  });
  it('Ctrl+C on an empty box with nothing running leaves shell mode', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), '!');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    await user.keyboard('{Control>}c{/Control}');
    expect(form()).not.toHaveAttribute('data-mode');
  });
  it('Up brings back an earlier command in shell mode, and a normal prompt back in normal mode', async () => {
    const ran = makeMessage({ sessionId: 's1', role: 'system', parts: [{ type: 'shell', command: 'git status', cwd: '/w', status: 'done', output: '', exitCode: 0, startedAt: 1, context: 'sent' }] });
    const msgs = [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] }), ran];
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state({ messages: { s1: msgs } }) });
    await user.click(box());
    await user.keyboard('{ArrowUp}');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    expect(box()).toHaveValue('git status');
    await user.keyboard('{ArrowUp}');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('earlier prompt');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('');
  });
  it('a draft left in shell mode is still in shell mode when the chat comes back', async () => {
    const first = renderWithIdx(<Composer />, { client: host(), state: state() });
    await first.user.type(box(), '!npm te');
    first.unmount();
    renderWithIdx(<Composer />, { client: host(), state: state() });
    expect(form()).toHaveAttribute('data-mode', 'shell');
    expect(box()).toHaveValue('npm te');
  });
});

describe('ticket 357: the settings store', () => {
  it('a read that was started before a change never undoes it', async () => {
    const { loadShellSettings, saveShellSettings } = await import('./shellMode');
    let release: (v: object) => void = () => undefined;
    const slow = createFakeHost({ 'settings.get': () => new Promise((r) => { release = r as (v: object) => void; }) as never, 'settings.set': () => ({}) as never });
    useShellSettings.setState({ enabled: false, explained: false, loaded: true });
    const reading = loadShellSettings(slow);
    await saveShellSettings(slow, { shellMode: true });
    release({ sandboxCleanupDays: 0, shellMode: false });
    await reading;
    expect(useShellSettings.getState().enabled).toBe(true);
  });
  it('a refused save puts the old value back', async () => {
    const { saveShellSettings } = await import('./shellMode');
    const bad = createFakeHost({ 'settings.set': () => { throw new Error('no'); } });
    useShellSettings.setState({ enabled: true, explained: false, loaded: true });
    expect(await saveShellSettings(bad, { shellMode: false })).toBe(false);
    expect(useShellSettings.getState().enabled).toBe(true);
  });
});

describe('ticket 368: the shell hint never sits on the account chip', () => {
  const hintShown = () => document.querySelector('[data-shell-hint]') !== null;
  it('roomy toolbar: the hint shows, with a probe that measures it', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    await user.type(box(), '!');
    expect(hintShown()).toBe(true);
    expect(document.querySelector('[data-hint-probe]')?.getAttribute('data-text')).toBe(SHELL_MODE.copy.toolbarHint);
  });
  it('a toolbar too narrow for the hint beside the chips and buttons hides it (no overlap at any width)', async () => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const w = this.hasAttribute('data-hint-probe') ? 330 : this.hasAttribute('data-actions') ? 120 : 90;
      return { width: w, height: 20, left: 0, top: 0, right: w, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    try {
      const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
      await user.type(box(), '!');
      expect(form()).toHaveAttribute('data-mode', 'shell');
      expect(hintShown()).toBe(false);
      expect(screen.getByText(SHELL_MODE.copy.label('my-app'))).toBeInTheDocument(); // the label still says where it runs
    } finally { rect.mockRestore(); client.mockRestore(); }
  });
});
