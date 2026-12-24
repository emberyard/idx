import { AGENT_PRESENCE, SWITCHABLE_AGENTS } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Profile } from '../host/rpc';
import { AgentStateLine, AllAgentsOffLine, everyAgentOff } from '../chat/AgentStateLine';
import { forkTargets } from '../chat/ForkToCli';
import { pickerProfiles } from '../composer/switcher/switcherModel';
import { migratePickerHidden } from '../store/agentSwitch';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { stripAccounts } from '../usage/stripModel';
import { AgentSwitch, AgentSwitchesProvider, lastOneOff, switchableAgents } from './AgentSwitches';
import { HostSettingsProvider } from './row';

/**
 * Ticket 1387 (owner: "I had Grok which I disabled"): one real off switch per agent. Off: the host marks the agent's accounts `off` and
 * `available: false`; every surface reads that one mark. Invented names.
 */
afterEach(() => { usePrefs.setState(sanitizePrefs({})); localStorage.clear(); });

const claude = makeProfile({ id: 'personal', label: 'Personal' });
const gemini = makeProfile({ id: 'gm', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const grok = (extra: Partial<Profile> = {}) => makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default', ...extra } as never);
const kimi = (extra: Partial<Profile> = {}) => makeProfile({ id: 'kimi', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never, ...extra } as never);
const OFF = { available: false, off: true } as Partial<Profile>;

function hostWith(settings: Record<string, unknown>, list: () => Profile[]) {
  const stored = { ...settings };
  const client = createFakeHost({
    'settings.get': () => ({ ...stored }) as never,
    'settings.set': ((p: Record<string, unknown>) => { Object.assign(stored, p); return { ...stored }; }) as never,
    'profile.list': () => list(),
  } as never);
  return { client, stored };
}

/** The switches as the cards draw them, without the cards. */
const Switches = () => <ul aria-label="switches"><AgentSwitchesProvider>{SWITCHABLE_AGENTS.map((id) => <li key={id}><AgentSwitch id={id} /></li>)}</AgentSwitchesProvider></ul>;

describe('Settings › Agents and accounts: one switch per agent', () => {
  it('lists every built-in agent with an account; switching Grok off writes it and reloads the accounts; on again removes it', async () => {
    let profiles = [claude, gemini, grok()];
    const { client, stored } = hostWith({}, () => profiles);
    const r = renderWithIdx(<HostSettingsProvider><Switches /></HostSettingsProvider>, { client, state: { profiles } as never });
    const list = await screen.findByRole('list', { name: 'switches' });
    expect([...list.querySelectorAll('[data-agent-switch]')].map((e) => e.getAttribute('data-agent-switch'))).toEqual(['claude', 'gemini', 'grok']);
    const sw = within(list).getByRole('switch', { name: AGENT_PRESENCE.switchLabel('Grok') });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    profiles = [claude, gemini, grok(OFF)];
    await r.user.click(sw);
    await waitFor(() => expect(stored.agentsOff).toEqual(['grok']));
    await waitFor(() => expect(r.store.getState().profiles.find((p) => p.id === 'grok')?.off).toBe(true));
    await waitFor(() => expect(within(list).getByRole('switch', { name: AGENT_PRESENCE.switchLabel('Grok') })).not.toBeChecked());
    profiles = [claude, gemini, grok()];
    await r.user.click(within(list).getByRole('switch', { name: AGENT_PRESENCE.switchLabel('Grok') }));
    await waitFor(() => expect(stored.agentsOff).toEqual([]));
    await waitFor(() => expect(r.store.getState().profiles.find((p) => p.id === 'grok')?.off).toBeUndefined());
  });

  it('turning Kimi on here also lifts the old Kimi switch (one switch, one answer)', async () => {
    const profiles = [claude, kimi(OFF)];
    const { client, stored } = hostWith({ kimiEnabled: false }, () => profiles);
    const r = renderWithIdx(<HostSettingsProvider><Switches /></HostSettingsProvider>, { client, state: { profiles } as never });
    const sw = await screen.findByRole('switch', { name: AGENT_PRESENCE.switchLabel('Kimi') });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).not.toBeChecked();
    await r.user.click(sw);
    await waitFor(() => expect(stored.kimiEnabled).toBe(true));
  });

  it('switching off the last agent that works is allowed and explained, never blocked', async () => {
    const list = [claude, { ...gemini, available: false } as Profile, grok(OFF)];
    expect(lastOneOff(list, ['grok'], 'claude')).toBe(true);
    expect(lastOneOff([claude, gemini, grok(OFF)], ['grok'], 'claude')).toBe(false);
    const { client, stored } = hostWith({ agentsOff: ['grok'] }, () => list);
    const r = renderWithIdx(<HostSettingsProvider><Switches /></HostSettingsProvider>, { client, state: { profiles: list } as never });
    const sw = await screen.findByRole('switch', { name: AGENT_PRESENCE.switchLabel('Claude') });
    await waitFor(() => expect(sw).toBeEnabled());
    await r.user.click(sw);
    await waitFor(() => expect(stored.agentsOff).toEqual(['grok', 'claude']));
  });

  it('switchableAgents leaves out added ACP agents and agents with no account', () => {
    expect(switchableAgents([claude, makeProfile({ id: 'a1', label: 'Added', provider: 'acp' as never, kind: 'acp' as never })])).toEqual(['claude']);
  });
});

describe('the old model picker Hide list becomes the off switch, once', () => {
  it('a hidden Grok counts as off; it leaves the Hide list; a second launch changes nothing; an explicit off stays off', async () => {
    usePrefs.setState(sanitizePrefs({ pickerHidden: ['grok', 'acct:work', 'acp:x1'] }));
    const { client, stored } = hostWith({ agentsOff: ['cursor'] }, () => []);
    expect(await migratePickerHidden(client)).toEqual(['grok']);
    expect(stored).toMatchObject({ agentsOff: ['cursor', 'grok'], agentsOffMigrated: true });
    expect(usePrefs.getState().pickerHidden).toEqual(['acct:work', 'acp:x1']);
    // He turns Grok back on later, then hides something in the picker again: the move never runs twice.
    stored.agentsOff = ['cursor'];
    usePrefs.setState(sanitizePrefs({ pickerHidden: ['grok'] }));
    expect(await migratePickerHidden(client)).toEqual([]);
    expect(stored.agentsOff).toEqual(['cursor']);
  });
});

describe('every surface reads the off mark', () => {
  const list = [claude, gemini, grok(OFF), makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, available: false } as never)];
  it('model picker: no Grok; it is not offered under Add an agent either (that is for agents not installed)', () => {
    const r = pickerProfiles(list, null);
    expect(r.shown.map((p) => p.id)).toEqual(['personal', 'gm']);
    expect(r.missing).toEqual(['codex']);
  });
  it('hand-off: never to an agent that is off or missing', () => {
    expect(forkTargets(list).map((p) => p.id)).toEqual(['personal', 'gm']);
  });
  it('usage: no card for an off agent, even with an old reading', () => {
    const u = { accountId: 'grok', updatedAt: 1, windows: [{ id: 'seven_day', percent: 5, resetsAt: 10 }] } as never;
    expect(stripAccounts(list, { grok: u }, {}, 2).map((a) => a.id)).not.toContain('grok');
  });
});

describe('a chat on a switched-off agent stays readable, with one line and the way back', () => {
  it('says the agent is off and links to Settings; a missing agent says not installed', async () => {
    const project = makeProject({ id: 'p1' });
    const s = makeSession({ id: 's1', projectId: 'p1', kind: 'grok' as never, profileId: 'grok' } as never);
    const r = renderWithIdx(<AgentStateLine profileId="grok" />, { state: { projects: { p1: project }, sessions: { s1: s }, profiles: [claude, grok(OFF)] } as never });
    const line = document.querySelector('[data-agent-line]') as HTMLElement;
    expect(line).toHaveAttribute('data-agent-line', 'off');
    expect(line).toHaveTextContent(AGENT_PRESENCE.offLine('Grok'));
    await r.user.click(within(line).getByText(AGENT_PRESENCE.offLink));
    expect(r.store.getState().settingsSection).toBe('profiles');
    r.unmount();
    renderWithIdx(<AgentStateLine profileId="grok" />, { state: { profiles: [claude, grok({ available: false })] } as never });
    expect(document.querySelector('[data-agent-line]')).toHaveTextContent(AGENT_PRESENCE.missingLine('Grok'));
  });
  it('every agent off: New chat shows one line and a link', () => {
    expect(everyAgentOff([{ ...claude, ...OFF }, grok(OFF)])).toBe(true);
    expect(everyAgentOff([claude, grok(OFF)])).toBe(false);
    expect(everyAgentOff([{ ...claude, available: false }])).toBe(false);
    renderWithIdx(<AllAgentsOffLine />);
    expect(screen.getByText(AGENT_PRESENCE.allOff)).toBeInTheDocument();
  });
});

describe('the message box of a chat on a switched-off agent', () => {
  it('shows the line in place of any start error, and Enter sends nothing', async () => {
    const { Composer } = await import('../composer/Composer');
    const project = makeProject({ id: 'p1', path: '/work/app' });
    const s = makeSession({ id: 's1', projectId: 'p1', kind: 'grok' as never, profileId: 'grok', status: 'idle' } as never);
    const client = createFakeHost({ 'session.send': () => ({ messageId: 'm1' }) } as never);
    const r = renderWithIdx(<Composer />, { client, state: { activeProjectId: 'p1', projects: { p1: project }, sessions: { s1: s }, activeSessionByProject: { p1: 's1' }, profiles: [claude, grok(OFF)] } as never });
    expect(await screen.findByText(AGENT_PRESENCE.offLine('Grok'))).toBeInTheDocument();
    const box = screen.getByRole('textbox');
    await r.user.type(box, 'hello{Enter}');
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });
});
