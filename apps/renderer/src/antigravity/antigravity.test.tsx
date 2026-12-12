import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AGY_CHAT, ANTIGRAVITY } from '#config';
import { ProfilePicker } from '../composer/Pickers';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { AntigravityNote } from '../settings/Accounts';
import { AntigravityChat, AntigravityStart } from './AntigravityChat';
import { tipOf } from '../test/tooltip';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const agy = makeProfile({ id: 'antigravity', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
// IDX-1705: the chat view is the default, so the terminal accounts of these tests store the explicit Off.
const agyPro = makeProfile({ id: 'pro1', label: 'Pro one', provider: 'gemini', kind: 'antigravity-google', folder: '/d/accounts/pro1/agy-home', env: { [AGY_CHAT.personalChatOffEnv]: '••••' } });

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('ticket 275: Antigravity is a first-class agent in the account picker', () => {
  it('lists Claude, Gemini and Antigravity by name; the tooltip says what it does and where the line is', async () => {
    const { user } = renderWithIdx(<ProfilePicker />, {
      state: { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, gemini, agy, agyPro], draft: { model: null, mode: 'ask', profileId: 'pro1' } },
    });
    const trigger = screen.getByRole('button', { name: 'Agent: Antigravity · Pro one' });
    expect(trigger.getAttribute('aria-description')).toContain(ANTIGRAVITY.copy.explain);
    expect(trigger.getAttribute('aria-description')).toContain(ANTIGRAVITY.copy.boundary);
    expect(trigger).not.toHaveAttribute('title');
    await user.click(trigger);
    const menu = screen.getByRole('menu');
    for (const head of ['Claude', 'Gemini', 'Antigravity']) expect(within(menu).getAllByText(head).length).toBeGreaterThan(0);
    const row = within(menu).getByRole('menuitemcheckbox', { name: /^Pro one/ });
    expect(row).toHaveTextContent('Opens in a terminal');
    expect(row).not.toHaveAttribute('title');
    expect(tipOf(row)).toContain(ANTIGRAVITY.copy.explain);
  });
});

describe('IDX-1705: Antigravity opens in the chat view by default', () => {
  it('a new Antigravity account (no stored Off) is not a terminal account; a stored Off is', async () => {
    const { isAntigravity } = await import('../store/profiles');
    const fresh = makeProfile({ id: 'new1', label: 'New', provider: 'gemini', kind: 'antigravity-google', env: {} });
    expect(isAntigravity(fresh)).toBe(false);
    expect(isAntigravity(agyPro)).toBe(true);
    const { user } = renderWithIdx(<ProfilePicker />, {
      state: { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, gemini, fresh, agyPro], draft: { model: null, mode: 'ask', profileId: 'new1' } },
    });
    await user.click(screen.getByRole('button', { name: 'Agent: Antigravity · New' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^New/ })).toHaveTextContent('Opens in the chat view');
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Pro one/ })).toHaveTextContent('Opens in a terminal');
  });
});

describe('ticket 275: the Antigravity note and start surface', () => {
  it('Settings note: one sentence, with the boundary behind Details', async () => {
    const { user } = renderWithIdx(<AntigravityNote />);
    const note = screen.getByTestId('antigravity-note');
    expect(note).toHaveTextContent(ANTIGRAVITY.copy.explain);
    expect(note).not.toHaveTextContent(ANTIGRAVITY.copy.boundary);
    await user.click(within(note).getByRole('button', { name: 'Details' }));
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
    // IDX-734: the draft's mode is kept (here Bypass, which agy has as --dangerously-skip-permissions); the model is still never sent.
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toEqual({ projectId: PROJECT, profileId: 'pro1', kind: 'gemini', permissionMode: 'bypass', asPicked: true });
    const { user } = renderWithIdx(<AntigravityStart />, { store, client });
    expect(screen.getByText(AGY_CHAT.copy.terminalLine, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: AGY_CHAT.copy.openInTerminal }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(2));
  });

  it("IDX-734: a draft left on a mode agy lacks (Don't ask) starts in Ask first", async () => {
    const client = createFakeHost({ 'session.create': () => makeSession({ projectId: PROJECT, profileId: 'pro1', kind: 'gemini' }) });
    const store = createIdxStore('w1', { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, agyPro], draft: { model: null, mode: 'dont-ask', profileId: 'pro1' } });
    await createActions(client, store).startAntigravity();
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ permissionMode: 'ask' });
  });

  it('a chat whose agy is not running offers Resume on a click (session.resume), and sends nothing by itself', async () => {
    const session = makeSession({ id: 's9', projectId: PROJECT, profileId: 'pro1', kind: 'gemini', providerSessionId: 'agy:11111111-2222-3333-4444-555555555555' });
    const client = createFakeHost({ 'session.resume': () => session });
    const { user } = renderWithIdx(<AntigravityChat projectId={PROJECT} sessionId="s9" />, {
      client, state: { projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [agyPro], sessions: { s9: session }, live: {} },
    });
    const sent = () => client.calls.filter((c) => c.method !== 'settings.get');
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole('button', { name: ANTIGRAVITY.copy.resume }));
    expect(sent()).toEqual([{ method: 'session.resume', params: { sessionId: 's9' } }]);
    expect(client.calls.some((c) => (c.method as string) === 'session.send' || (c.method as string) === 'terminal.write')).toBe(false);
  });
});

describe('ticket 1259 / IDX-1705: the start card offers the chat view switch', () => {
  it('shows "Use Antigravity in the chat view" with its wording, and turning it on clears the stored Off', async () => {
    const client = createFakeHost({ 'profile.setEnv': () => ({ ok: true }) } as never);
    const store = createIdxStore('w1', { activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, profiles: [personal, agyPro], draft: { model: null, mode: 'ask', profileId: 'pro1' } });
    const { user } = renderWithIdx(<AntigravityStart />, { store, client });
    await user.click(screen.getByRole('button', { name: AGY_CHAT.copy.chatViewLink }));
    const box = await screen.findByTestId('antigravity-chat-switch');
    expect(box).toHaveTextContent(AGY_CHAT.copy.personalChatToggle);
    expect(box).toHaveTextContent(AGY_CHAT.copy.personalChatHint);
    expect(box).toHaveTextContent(AGY_CHAT.copy.chatViewRisk);
    await user.click(within(box).getByRole('switch', { name: AGY_CHAT.copy.personalChatToggle }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'pro1', name: AGY_CHAT.personalChatOffEnv, value: null }));
  });
});
