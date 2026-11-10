import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS } from '#config';
import type { AccountSharing } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

const C = ACCOUNTS.share.copy;
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription', folder: '/d/accounts/work/claude', sharingMode: 'share' });
const rows: AccountSharing['rows'] = [
  { id: 'claudeMd', label: 'Your instructions (CLAUDE.md)', state: 'linked', source: '/h/.claude/CLAUDE.md', target: '/d/CLAUDE.md' },
  { id: 'skills', label: 'Skills', state: 'own', source: '/h/.claude/skills', target: '/d/skills' },
  { id: 'agents', label: 'Agents', state: 'broken', source: '/h/.claude/agents', target: '/d/agents' },
  { id: 'rules', label: 'Rules', state: 'missing', source: '/h/.claude/rules', target: '/d/rules' },
  { id: 'settings', label: 'Settings', state: 'copy-clean', source: '/h/.claude/settings.json', target: '/d/settings.json' },
  { id: 'plugins', label: 'Plugins', state: 'linked', source: '/h/.claude/plugins', target: '/d/accounts/work/claude', detail: C.pluginsOn },
  { id: 'mcp', label: 'MCP servers', state: 'refreshed', source: '/h/.claude.json', target: '/d/idx-mcp.json', detail: `${C.mcpOn} ${C.mcpLeft('withEnv')}` },
];

function setup(mode: AccountSharing['mode'] = 'share', accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }), work]) {
  let current = mode;
  let selected: string[] = [];
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.folderState': (() => ({ id: 'work', exists: true, inUse: false, warnings: [] })) as never,
    'account.retiredFolders': (() => []) as never,
    'account.sharing': (() => ({ applicable: true, mode: current, selected, rows })) as never,
    'account.setSharing': ((p: { mode: AccountSharing['mode']; selected?: string[] }) => { current = p.mode; selected = p.selected ?? []; return { applicable: true, mode: current, selected, rows }; }) as never,
    'account.relinkShare': (() => ({ applicable: true, mode: current, selected, rows })) as never,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}
/** ticket 1165: Share setup moved into the page's closed Advanced fold. */
const openAdvanced = async (user: ReturnType<typeof setup>['user']) => {
  const toggle = await waitFor(() => { const t = document.querySelector<HTMLElement>('[data-advanced-toggle]'); expect(t).not.toBeNull(); return t!; });
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
};
const openIt = async (user: ReturnType<typeof setup>['user']) => {
  await openAdvanced(user);
  await user.click(await screen.findByRole('button', { name: `${C.heading}: Work` }));
  return screen.findByTestId('share-setup');
};

describe('ticket 279 Shares with your setup', () => {
  it('only an app-made sign-in account has it; the built-in one does not', async () => {
    const { user } = setup();
    await openAdvanced(user);
    await screen.findByTestId('share-setup');
    expect(screen.getAllByTestId('share-setup')).toHaveLength(1);
  });

  it('the inherits table shows each item as Linked, Own copy, Missing at source… with its source path and a plain line', async () => {
    const { user } = setup();
    const box = await openIt(user);
    const item = (id: string) => within(box).getByText(rows.find((r) => r.id === id)!.label).closest('[data-share-item]') as HTMLElement;
    expect(item('claudeMd')).toHaveTextContent(C.states.linked!);
    expect(item('claudeMd')).toHaveTextContent('/h/.claude/CLAUDE.md');
    expect(item('skills')).toHaveTextContent(C.states.own!);
    expect(item('rules')).toHaveTextContent(C.states.missing!);
    expect(item('settings')).toHaveTextContent(C.stateHint['copy-clean']!);
    expect(item('agents')).toHaveTextContent(C.states.broken ?? 'broken');
  });

  it('IDX-287 plugins and MCP servers show as rows: plugins read from your folder, MCP rebuilt at each start with what was left out', async () => {
    const { user } = setup();
    const box = await openIt(user);
    const item = (id: string) => within(box).getByText(rows.find((r) => r.id === id)!.label).closest('[data-share-item]') as HTMLElement;
    expect(item('plugins')).toHaveTextContent(C.states.linked!);
    expect(item('plugins')).toHaveTextContent('read-only');
    expect(item('mcp')).toHaveTextContent(C.states.refreshed!);
    expect(item('mcp')).toHaveTextContent('Left out because they hold a sign-in (env or headers): withEnv.');
    expect(item('mcp').querySelector('button')).toBeNull(); // nothing to re-link: it is rebuilt by the app
  });

  it('picking Start clean asks the host and the label follows; Choose shows a checkbox per item and sends the picks', async () => {
    const { user, client } = setup();
    const box = await openIt(user);
    await user.click(within(box).getByRole('radio', { name: C.modes.clean }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'account.setSharing', params: { id: 'work', mode: 'clean', selected: [] } }));
    await user.click(within(box).getByRole('radio', { name: C.modes.selected }));
    await user.click(await within(box).findByRole('checkbox', { name: 'Share Skills' }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'account.setSharing', params: { id: 'work', mode: 'selected', selected: ['skills'] } }));
  });

  it('Re-link is offered for a broken link; a file in the way is replaced only by the explicit button (which keeps a backup)', async () => {
    const { user, client } = setup();
    const box = await openIt(user);
    await user.click(within(box).getByRole('button', { name: `${C.relink}: Agents` }));
    expect(client.calls).toContainEqual({ method: 'account.relinkShare', params: { id: 'work', item: 'agents' } });
    await user.click(within(box).getByRole('button', { name: `${C.replaceWithLink}: Skills` }));
    expect(client.calls).toContainEqual({ method: 'account.relinkShare', params: { id: 'work', item: 'skills', replace: true } });
    expect(within(box).queryByRole('button', { name: new RegExp(`${C.replaceWithLink}: Settings`) })).toBeNull();
  });

  it('adding a sign-in account asks with Share my setup ticked, and sends the choice', async () => {
    const { user, client } = setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    const box = within(form).getByRole('checkbox', { name: C.modes.share });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toMatchObject({ kind: 'claude-subscription', sharing: 'clean' }));
  });
});
