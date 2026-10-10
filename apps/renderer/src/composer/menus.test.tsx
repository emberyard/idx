import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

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
  'session.models': () => [{ value: 'default', displayName: 'Default' }, { value: 'm-large', displayName: 'Large' }],
});

describe('composer menus', () => {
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
    await user.click(await screen.findByRole('button', { name: /Model: default/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Large' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'm-large' } });
    await user.click(screen.getByRole('button', { name: /Mode: Ask first/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Plan only/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'plan' } });
    expect(screen.getByRole('button', { name: /Profile: Personal/ })).toBeDisabled();
  });
});
