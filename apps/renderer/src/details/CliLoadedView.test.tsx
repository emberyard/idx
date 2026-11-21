import { CLI_LOADED } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CliLoaded } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DetailsView } from './DetailsView';

const claude: CliLoaded = {
  sessionId: 's1', cli: 'claude', takenAt: 1,
  groups: [
    { kind: 'memory', status: 'listed', items: [{ name: 'CLAUDE.md', detail: '/Users/r/site/CLAUDE.md', path: '/Users/r/site/CLAUDE.md', scope: 'project' }] },
    { kind: 'hooks', status: 'listed', items: [{ name: 'PreToolUse · Bash', detail: 'echo hi', source: 'Project settings', disabled: true }] },
    { kind: 'skills', status: 'listed', items: [{ name: '/deploy', detail: 'Ship it', path: '/Users/r/site/.claude/skills/deploy/SKILL.md', scope: 'project' }, { name: '/plug:thing', scope: 'plugin' }] },
    { kind: 'agents', status: 'listed', items: [] },
    { kind: 'commands', status: 'listed', items: [{ name: '/help', scope: 'builtin' }], more: 4 },
  ],
};
const grok: CliLoaded = {
  sessionId: 's1', cli: 'grok', takenAt: 1,
  groups: [
    { kind: 'memory', status: 'notReported', items: [] }, { kind: 'hooks', status: 'notReported', items: [] }, { kind: 'skills', status: 'notReported', items: [] },
    { kind: 'agents', status: 'notReported', items: [] }, { kind: 'commands', status: 'listed', items: [{ name: '/context', detail: 'Show context window usage' }] },
  ],
};
const state = (kind: string) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', kind: kind as never, providerSessionId: 'prov' }) },
  messages: { s1: [] }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: true, tab: 'details' as const },
});
const open = async (kind: string, result: CliLoaded | (() => never)) => {
  const client = createFakeHost({ 'session.cliLoaded': typeof result === 'function' ? result : () => result } as never);
  const r = renderWithIdx(<DetailsView projectId="p1" />, { state: state(kind), client });
  expect(client.calls.some((c) => c.method === 'session.cliLoaded')).toBe(false); // nothing is asked until the user opens it
  await r.user.click(screen.getByTestId('details-more'));
  await r.user.click(within(await screen.findByRole('menu')).getByText(CLI_LOADED.open));
  return { ...r, client, panel: await screen.findByTestId('cli-loaded') };
};

describe('IDX-239: What the agent loaded, in Details', () => {
  it('Claude: a section per kind in order, empty lists say so, counts, scope and source words, "and N more"', async () => {
    const { panel, client } = await open('claude', claude);
    expect(client.calls.filter((c) => c.method === 'session.cliLoaded').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    const order = [...panel.querySelectorAll('[data-loaded-group]')].map((g) => g.getAttribute('data-loaded-group'));
    expect(order).toEqual(['memory', 'hooks', 'skills', 'agents', 'commands']);
    const group = (k: string) => panel.querySelector(`[data-loaded-group=${k}]`) as HTMLElement;
    expect(group('memory')).toHaveTextContent('Memory files');
    expect(group('memory')).toHaveTextContent('This project');
    expect(group('hooks')).toHaveTextContent('Project settings · Not running in this mode');
    expect(group('skills')).toHaveTextContent('Skills and custom commands');
    expect(group('agents')).toHaveTextContent('No agents.');
    expect(group('commands')).toHaveTextContent('and 4 more');
    expect(group('commands')).toHaveTextContent('Built in');
  });
  it('Open in editor opens exactly the file the host named; only items with a file get the button, built-in commands never get Edit in terminal', async () => {
    const { panel, user } = await open('claude', claude);
    const memory = panel.querySelector('[data-loaded-group=memory]') as HTMLElement;
    await user.click(within(memory).getByRole('button', { name: /^Open in .*: CLAUDE\.md$/ }));
    expect(getPreloadMock().openInEditor).toHaveBeenCalledWith('/Users/r/site/CLAUDE.md', expect.anything());
    const plug = panel.querySelector('[data-loaded-item="/plug:thing"]') as HTMLElement;
    expect(within(plug).queryByRole('button', { name: /Open in/ })).toBeNull();
    expect(within(plug).queryByRole('button', { name: /Edit in terminal/ })).toBeNull(); // a plugin's file is not the user's to edit here
    const help = panel.querySelector('[data-loaded-item="/help"]') as HTMLElement;
    expect(within(help).queryAllByRole('button')).toHaveLength(0);
    // The hint is the button's Tooltip now (IDX-1164), no longer a title attribute.
    await user.hover(within(memory).getByRole('button', { name: /Edit in terminal/ }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('/memory');
  });
  it('Grok: only the advertised commands are listed; every other kind says "Not reported by Grok", never an empty list; no edit buttons', async () => {
    const { panel } = await open('grok', grok);
    for (const k of ['memory', 'hooks', 'skills', 'agents']) {
      const g = panel.querySelector(`[data-loaded-group=${k}]`) as HTMLElement;
      expect(g).toHaveAttribute('data-status', 'notReported');
      expect(g).toHaveTextContent('Not reported by Grok.');
    }
    expect(panel.querySelector('[data-loaded-group=commands]')).toHaveTextContent('/context');
    expect(within(panel).queryByRole('button', { name: /Edit in terminal/ })).toBeNull();
    expect(panel).toHaveTextContent('Grok lists its slash commands.');
  });
  it('a Claude chat that is not running says to send a message, and draws no groups', async () => {
    const { panel } = await open('claude', { sessionId: 's1', cli: 'claude', takenAt: 1, groups: [], waiting: true });
    expect(await screen.findByTestId('cli-loaded-waiting')).toHaveTextContent('Send a message to start it');
    expect(panel.querySelectorAll('[data-loaded-group]')).toHaveLength(0);
  });
  it('a failing read is a calm warning with the reason; the toggle goes back to the items', async () => {
    const { user } = await open('claude', () => { throw new Error('boom'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('The agent did not answer. Try again in a moment. boom');
    await user.click(screen.getByTestId('details-more'));
    await user.click(within(await screen.findByRole('menu')).getByText(CLI_LOADED.open));
    expect(screen.queryByTestId('cli-loaded')).toBeNull();
  });
});
