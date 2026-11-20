import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_COPY } from '#config';
import { Composer } from '../composer/Composer';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { profileForProject, setProjectDefaultAccount } from '../store/profiles';
import { usePrefs } from '../theme/prefs';

const main = makeProfile({ id: 'main', label: 'Main', kind: 'claude-subscription' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const key = makeProfile({ id: 'key', label: 'Key', kind: 'claude-api-key', metered: true });
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
const state = (withSession: boolean) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  activeSessionByProject: { p1: withSession ? 's1' : null },
  sessions: withSession ? { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'main', model: 'default' }) } : {},
  profiles: [main, work, key, gem], draft: { model: null, mode: 'ask' as const, profileId: 'main' },
});

describe('IDX-288 per-project default account', () => {
  it('a pinned default wins over the last one used; clearing it falls back; a pay-per-token account is never offered', async () => {
    usePrefs.getState().update({ profileByProject: { p1: 'work' }, defaultAccountByProject: {} });
    expect(profileForProject([main, work, key], 'p1')).toBe('work'); // last used
    setProjectDefaultAccount('p1', 'main');
    expect(profileForProject([main, work, key], 'p1')).toBe('main'); // pinned wins
    setProjectDefaultAccount('p1', 'key');
    expect(profileForProject([main, work, key], 'p1')).toBe('work'); // a metered pin is ignored (never auto-selected)
    setProjectDefaultAccount('p1', null);
    expect(usePrefs.getState().defaultAccountByProject).toEqual({});
  });
  it('the account menu pins and unpins the chosen account for the project', async () => {
    usePrefs.getState().update({ defaultAccountByProject: {} });
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost(), state: state(false) });
    await user.click(await screen.findByRole('button', { name: 'Agent: Claude · Main' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Use Main for new chats in this project/ }));
    expect(usePrefs.getState().defaultAccountByProject).toEqual({ p1: 'main' });
    await user.click(await screen.findByRole('button', { name: 'Agent: Claude · Main' }));
    expect(screen.getByRole('menuitemcheckbox', { description: /Default here/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Main is this project's default/ }));
    expect(usePrefs.getState().defaultAccountByProject).toEqual({});
  });
  it('on a pay-per-token account the pin is explained, not offered', async () => {
    const s = state(false);
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost(), state: { ...s, draft: { ...s.draft, profileId: 'key', consentFor: 'key' } } });
    await user.click(await screen.findByRole('button', { name: /^Agent: Claude · Key/ }));
    expect(screen.getByText(CAPABILITY_COPY.projectDefault.meteredNo)).toBeInTheDocument();
  });
});

describe('IDX-288 switching a started chat', () => {
  it('lists only the same agent, shows the warning with limits and history, and moves the chat only after Continue', async () => {
    const client = createFakeHost({ 'session.setAccount': ((p: { sessionId: string; profileId: string }) => makeSession({ id: p.sessionId, projectId: 'p1', profileId: p.profileId, model: 'default' })) as never } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: state(true) });
    await user.click(await screen.findByRole('button', { name: /^Agent: Claude · Main/ }));
    const menu = screen.getByRole('menu', { name: 'Agent' });
    expect(within(menu).getByText('Switch this chat to')).toBeInTheDocument();
    expect(within(menu).queryByText('Gem')).toBeNull(); // another CLI is a new chat, not a switch
    await user.click(within(menu).getByRole('menuitem', { name: /^Work/ }));
    const warn = await screen.findByTestId('switch-warning');
    expect(warn).toHaveTextContent("Limits differ: from now on this chat counts against Work's limits, not Main's.");
    expect(warn).toHaveTextContent(CAPABILITY_COPY.switch.history);
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false); // nothing moved yet
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    await act(async () => undefined);
    expect(client.calls.find((c) => c.method === 'session.setAccount')?.params).toEqual({ sessionId: 's1', profileId: 'work' });
  });
  it('Stay changes nothing, and a metered target still asks for its project confirm after the warning', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<Composer />, { client, state: state(true) });
    await user.click(await screen.findByRole('button', { name: /^Agent: Claude · Main/ }));
    await user.click(within(screen.getByRole('menu', { name: 'Agent' })).getByRole('menuitem', { name: /^Work/ }));
    await user.click(await screen.findByRole('button', { name: CAPABILITY_COPY.switch.cancel }));
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    await user.click(await screen.findByRole('button', { name: /^Agent: Claude · Main/ }));
    await user.click(within(screen.getByRole('menu', { name: 'Agent' })).getByRole('menuitem', { name: /^Key/ }));
    expect(await screen.findByTestId('switch-warning')).toHaveTextContent('Billing changes: Flat plan becomes Pay per token.');
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false); // the metered confirm comes first
    expect(await screen.findByText(/billed per token/i)).toBeInTheDocument();
  });
});
