import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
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
  'files.tree': () => [{ name: 'greet.js', path: 'greet.js', kind: 'file' }, { name: 'README.md', path: 'README.md', kind: 'file' }],
  'session.commands': () => [{ name: 'review', description: 'Review changes' }, { name: 'login', description: 'Sign in' }],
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
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5.5' }));
    expect(client.calls.find((c) => c.method === 'session.models')?.params).toEqual({});
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Fam B 4.6' }));
    expect(store.getState().draft.model).toBe('fam-b-4-6');
    expect(modelForProject('p1')).toBe('fam-b-4-6');
    expect(screen.getByRole('button', { name: 'Model: Fam B 4.6' })).toBeInTheDocument();
  });
  it('model picker says "Model: default" when no list was ever cached', async () => {
    renderWithIdx(<Composer />, { client: createFakeHost(), state: state(false) });
    expect(await screen.findByRole('button', { name: 'Model: default' })).toBeInTheDocument();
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
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5.5' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /Default.*Recommended · Fam A 5\.5/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByRole('menuitemcheckbox').map((e) => e.textContent)).toEqual(['DefaultRecommended · Fam A 5.5', 'Fam A 5.5', 'Fam B 4.6']);
    await user.click(screen.getByRole('menuitem', { name: 'More models ›' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Fam A 5.1' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'fam-a-5-1' } });
    await user.click(screen.getByRole('button', { name: /Mode: Ask first/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Plan only/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'plan' } });
    const profile = screen.getByRole('button', { name: /Profile: Personal/ });
    expect(profile).toBeDisabled();
    // Audit: once the session exists the chip collapses to its icon (name in aria-label and title).
    expect(profile).not.toHaveTextContent('Personal');
    expect(profile).toHaveAttribute('data-collapsed', 'true');
    expect(profile.getAttribute('title')).toBe('Profile: Personal (fixed for this session)');
  });
  it('before the first send the profile chip shows its name and can change', async () => {
    renderWithIdx(<Composer />, { client: host(), state: { ...state(), activeSessionByProject: {} } });
    const profile = await screen.findByRole('button', { name: /Profile: Personal/ });
    expect(profile).toBeEnabled();
    expect(profile).toHaveTextContent('Personal');
    expect(profile).not.toHaveAttribute('data-collapsed');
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
