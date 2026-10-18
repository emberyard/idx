import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ANTIGRAVITY } from '#config';
import { ProfilePicker } from '../composer/Pickers';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { AntigravityNote } from '../settings/Accounts';
import { AntigravityChat, AntigravityStart } from './AntigravityChat';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const agy = makeProfile({ id: 'antigravity', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
const agyPro = makeProfile({ id: 'pro1', label: 'Pro one', provider: 'gemini', kind: 'antigravity-google', folder: '/d/accounts/pro1/agy-home' });

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('ticket 275: Antigravity is a first-class agent in the account picker', () => {
  it('lists Claude, Gemini CLI and Antigravity (Google) as separate groups; the tooltip says what it does and where the line is', async () => {
    const { user } = renderWithIdx(<ProfilePicker />, {
      state: { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, gemini, agy, agyPro], draft: { model: null, mode: 'ask', profileId: 'pro1' } },
    });
    const trigger = screen.getByRole('button', { name: 'Account: Pro one' });
    expect(trigger.getAttribute('title')).toContain(ANTIGRAVITY.copy.explain);
    expect(trigger.getAttribute('title')).toContain('does not allow wrapping agy');
    await user.click(trigger);
    const menu = screen.getByRole('menu');
    for (const head of ['Claude', 'Gemini CLI', 'Antigravity (Google)']) expect(within(menu).getByText(head)).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Pro one/ })).toHaveTextContent(ANTIGRAVITY.copy.explain);
  });
});

describe('ticket 275: the Antigravity note and start surface', () => {
  it('Settings note: what it does, the boundary, no rotation, the FAQ link', () => {
    renderWithIdx(<AntigravityNote />);
    const note = screen.getByTestId('antigravity-note');
    expect(note).toHaveTextContent(ANTIGRAVITY.copy.explain);
    expect(note).toHaveTextContent(ANTIGRAVITY.copy.boundary);
    expect(note).toHaveTextContent(ANTIGRAVITY.copy.noRotation);
    expect(within(note).getByRole('button', { name: ANTIGRAVITY.copy.faqLink })).toBeInTheDocument();
  });

  it('a draft on an Antigravity account has no message box: Open Antigravity creates the chat with ask mode and no model', async () => {
    const project = makeProject({ id: PROJECT });
    const client = createFakeHost({ 'session.create': () => makeSession({ projectId: PROJECT, profileId: 'pro1', kind: 'gemini' }) });
    const store = createIdxStore('w1', { activeProjectId: PROJECT, projects: { [PROJECT]: project }, profiles: [personal, agyPro], draft: { model: 'some-model', mode: 'bypass', profileId: 'pro1' } });
    const actions = createActions(client, store);
    await actions.startAntigravity();
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toEqual({ projectId: PROJECT, profileId: 'pro1', kind: 'gemini', permissionMode: 'ask' });
    const { user } = renderWithIdx(<AntigravityStart />, { store, client });
    expect(screen.getByText(ANTIGRAVITY.copy.explain)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open Antigravity' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(2));
  });

  it('a chat whose agy is not running offers Resume on a click (session.resume), and sends nothing by itself', async () => {
    const session = makeSession({ id: 's9', projectId: PROJECT, profileId: 'pro1', kind: 'gemini', providerSessionId: 'agy:11111111-2222-3333-4444-555555555555' });
    const client = createFakeHost({ 'session.resume': () => session });
    const { user } = renderWithIdx(<AntigravityChat projectId={PROJECT} sessionId="s9" />, {
      client, state: { projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [agyPro], sessions: { s9: session }, live: {} },
    });
    expect(client.calls).toEqual([]);
    await user.click(screen.getByRole('button', { name: ANTIGRAVITY.copy.resume }));
    expect(client.calls).toEqual([{ method: 'session.resume', params: { sessionId: 's9' } }]);
    expect(client.calls.some((c) => (c.method as string) === 'session.send' || (c.method as string) === 'terminal.write')).toBe(false);
  });
});
