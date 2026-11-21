import { MODEL_SWITCHER } from '#config';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray, trayRow, trayRows } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { modelForProject } from './modelPrefs';

const state = (withSession = true) => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  activeSessionByProject: { p1: withSession ? 's1' : null },
  sessions: withSession ? { s1: makeSession({ id: 's1', projectId: 'p1', model: 'default' }) } : {},
  profiles: [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'work', label: 'Work' })],
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
});
const host = () => createFakeHost({
  'files.scan': () => ({ entries: [
    { name: 'greet.js', path: 'greet.js', kind: 'file' }, { name: 'README.md', path: 'README.md', kind: 'file' },
    { name: 'src', path: 'src', kind: 'dir', children: [{ name: 'components', path: 'src/components', kind: 'dir', children: [
      { name: 'Button.tsx', path: 'src/components/Button.tsx', kind: 'file' }] }] },
  ], truncated: false }),
  'session.commands': () => [
    { name: 'review', description: 'Review changes', argumentHint: '[pr]' }, { name: 'login', description: 'Sign in' },
    { name: 'statusline', description: 'Set up the status line', terminalOnly: true }, { name: 'frontend:design', description: 'A plugin skill' },
  ],
  // Synthetic ids: real model names never appear in tests.
  'session.models': () => [
    { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
    { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
    { value: 'fam-a-5-1', displayName: 'Fam A 5.1' },
    { value: 'fam-b-4-6', displayName: 'Fam B 4.6' },
  ],
});

describe('composer menus', () => {
  it('model picker works before any session: cached list, Default first, choice remembered per project', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<Composer />, { client, state: state(false) });
    const tray = await openModelTray(user, 'Model: Fam A 5.5');
    expect(client.calls.find((c) => c.method === 'session.models')?.params).toEqual({});
    await user.click(trayRow(tray, 'Fam B 4.6'));
    expect(store.getState().draft.model).toBe('fam-b-4-6');
    expect(modelForProject('p1')).toBe('fam-b-4-6');
    expect(screen.getByRole('button', { name: 'Model: Fam B 4.6' })).toBeInTheDocument();
  });
  it('model picker says "Model: Default model" when no list was ever cached (never "Model: default", never the mode name Auto)', async () => {
    renderWithIdx(<Composer />, { client: createFakeHost(), state: state(false) });
    expect(await screen.findByRole('button', { name: 'Model: Default model' })).toBeInTheDocument();
  });
  it('@ opens a file listbox; Enter inserts the path', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'see @gre');
    expect(await screen.findByRole('option', { name: 'greet.js' })).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant');
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('see @greet.js ');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('/ lists commands from the host; Escape closes; empty state', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/');
    expect(await screen.findByRole('option', { name: /review/ })).toBeInTheDocument();
    await user.type(box, 'zzz');
    expect(await screen.findByText('No matching commands')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('No matching commands')).toBeNull();
  });
  it('terminal-only commands open a terminal instead of sending', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '/login{Escape}{Enter}');
    const methods = client.calls.map((c) => c.method);
    expect(methods).not.toContain('session.send');
    // The terminal tab hands the active Claude session to the CLI (subsystem E opens the PTY).
    const tabs = Object.values(store.getState().terminals).flat();
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.launch).toMatchObject({ type: 'claude-handoff' });
  });
  it('model and mode pickers call the host; profile picker locks once a session exists', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const tray = await openModelTray(user, 'Model: Fam A 5.5');
    // ticket 76 / 1266: the agent in the rail, Default first and explained (now in front, ticked), then Latest; search is always there.
    expect(within(tray).getByRole('navigation', { name: MODEL_SWITCHER.copy.agents })).toHaveTextContent(/Claude/);
    expect(within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel })).toHaveFocus();
    const def = trayRow(tray, /^Default model/);
    expect(def).toHaveTextContent(/Claude Code chooses \(now Fam A 5\.5\)/);
    // IDX-1259: the tick sits on the model the default runs, with "(default)" after its name, not on the Default row.
    expect(within(def).queryByLabelText(MODEL_SWITCHER.copy.current)).toBeNull();
    expect(within(trayRow(tray, /^Fam A 5\.5 \(default\)/)).getByLabelText(MODEL_SWITCHER.copy.current)).toBeInTheDocument();
    expect(trayRows(tray).map((e) => e.querySelector(':scope > span')?.textContent)).toEqual(['Default model', 'Fam A 5.5 (default)', 'Fam B 4.6', 'Fam A 5.1']);
    await user.click(trayRow(tray, 'Fam A 5.1'));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'fam-a-5-1' } });
    await user.click(screen.getByRole('button', { name: /Mode: Ask first/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Plan only/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'plan' } });
    const profile = screen.getByRole('button', { name: /^Agent: Claude/ });
    // IDX-94 / IDX-288: once the session exists the chip keeps the account name; with other accounts of the same CLI it opens a
    // "Switch this chat to" menu (with a warning before anything moves), without any it is fixed.
    // ticket 793: a started chat still shows the CLI name. A compact slab is what drops it.
    // ticket 1266: the mark (and the account name, with two accounts) opens the same picker; the agent stays fixed for this chat.
    expect(profile).toHaveTextContent('Personal');
    expect(profile).toHaveAccessibleName(/Personal/);
    expect(profile).toHaveAttribute('data-locked', 'true');
    expect(profile).toBeEnabled();
    expect(profile).not.toHaveAttribute('title');
  });
  it('before the first send the profile chip shows its name and can change', async () => {
    renderWithIdx(<Composer />, { client: host(), state: { ...state(), activeSessionByProject: {} } });
    const profile = await screen.findByRole('button', { name: /^Agent: Claude/ });
    expect(profile).toBeEnabled();
    expect(profile).toHaveTextContent('Personal');
    expect(profile).not.toHaveAttribute('data-locked');
  });
});

describe('slash and @ menus (composer input)', () => {
  it('@ fuzzy-matches nested paths from one project listing and inserts @path', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'fix @butn');
    expect(await screen.findByRole('option', { name: /Button\.tsx/ })).toHaveAttribute('aria-selected', 'true');
    expect(client.calls.find((c) => c.method === 'files.scan')?.params).toEqual({ root: '/work/idx', depth: 8 });
    await user.keyboard('{Tab}');
    expect(box).toHaveValue('fix @src/components/Button.tsx ');
  });
  it('/ shows descriptions and argument hints, marks terminal-only commands, matches plugin skills, Tab picks', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/');
    expect(await screen.findByRole('option', { name: /\/review \[pr\].*Review changes/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /statusline.*opens a terminal/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /login.*opens a terminal/ })).toBeInTheDocument();
    await user.type(box, 'front');
    expect(await screen.findByRole('option', { name: /frontend:design/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Tab}');
    expect(box).toHaveValue('/frontend:design ');
  });
  it('arrows move the selection; Enter picks; a second Enter sends the command through the session', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/');
    await screen.findByRole('option', { name: /review/ });
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(box).toHaveValue('/review ');
    await user.keyboard('{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: '/review', attachments: [] } });
  });
  it('a host-flagged terminal-only command opens a terminal on send', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/statusl');
    await screen.findByRole('option', { name: /statusline/ });
    await user.keyboard('{Enter}{Enter}');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(Object.values(store.getState().terminals).flat()).toHaveLength(1);
  });
  it('on Home (no project) / still lists the cached commands; @ opens no menu', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: { ...state(false), activeProjectId: null } });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/');
    expect(await screen.findByRole('option', { name: /review/ })).toBeInTheDocument();
    expect(client.calls.find((c) => c.method === 'session.commands')?.params).toEqual({});
    await user.clear(box);
    await user.type(box, 'hi @');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('menu edge cases (verifier findings)', () => {
  it('Enter with no match closes the menu and sends (one Enter, no stray newline)', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'thanks @bob');
    await screen.findByText('No matching files');
    await user.keyboard('{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'thanks @bob', attachments: [] } });
  });
  it('a mid-text @ completion does not double the space', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await user.type(box, 'see  please');
    box.setSelectionRange(4, 4);
    await user.type(box, '@butn', { initialSelectionStart: 4, initialSelectionEnd: 4 });
    await screen.findByRole('option', { name: /Button\.tsx/ });
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('see @src/components/Button.tsx please');
  });
});

describe('Mention in chat (Files ▸ context menu)', () => {
  it('appends the mention to the draft once, with spacing, and clears the request', async () => {
    const { store, user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: /message/i });
    await user.type(box, 'look at');
    act(() => store.setState({ composerInsert: { text: '@src/a.ts', nonce: 1 } }));
    expect(box).toHaveValue('look at @src/a.ts ');
    expect(store.getState().composerInsert).toBeNull();
  });
});

describe('while a New chat is opening', () => {
  it('Send is disabled and Enter keeps the text (it is not sent to the session still in front)', async () => {
    const client = host();
    const { store, user } = renderWithIdx(<Composer />, { client, state: { ...state(), startingChat: true } });
    const box = screen.getByRole('textbox', { name: /message/i });
    await user.type(box, 'for the new chat{Enter}');
    expect(box).toHaveValue('for the new chat');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    act(() => store.setState({ startingChat: false }));
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });
});
