import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { TOOLBOX_COMPAT, toolboxCompatRows } from '@idx/protocol/config-toolbox-compat';
import { ToolboxCard, toolboxItemRisk, toolboxItemState } from './Toolbox';

const empty = { intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat, servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] };
const row = {
  id: '1', kind: 'server' as const, name: 'Ping', about: 'Says pong', sourceLabel: 'Added here', scopeLabel: 'You',
  enabled: true, allAgents: true, agents: [{ id: 'claude', name: 'Claude', on: true }, { id: 'grok', name: 'Grok', on: true }],
  health: 'Connected · 1 tool', healthState: 'connected' as const, tools: 1, notPortable: [], chatOff: false, keysNote: null,
};

/** ticket 1928: skills, commands and plugins sit behind one fold under the tool servers. */
const openSkills = async (user: { click(el: Element): Promise<void> }): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: /^Skills/ }));
};

describe('Toolbox on Connections', () => {
  it('shows a tool server with its source, scope and health, and a switch per agent', async () => {
    const client = createFakeHost({
      'toolbox.status': () => ({ intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat, servers: [row], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] }),
    });
    const { user } = renderWithIdx(<ToolboxCard />, { client, state: { activeProjectId: 'p1' } });
    expect(await screen.findByRole('heading', { name: TOOLBOX.copy.servers })).toBeInTheDocument();
    await openSkills(user);
    expect(screen.getByRole('heading', { name: TOOLBOX.copy.skills })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: TOOLBOX.copy.commands })).toBeInTheDocument();
    expect(screen.getByText('Ping')).toBeInTheDocument();
    // ticket 1327: at rest the row is its name, what it is for, its state and its switch; the rest opens.
    expect(screen.getByText('Says pong')).toBeInTheDocument();
    expect(screen.getByText('Connected · 1 tool')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ping' })).toBeChecked();
    expect(screen.queryByText(/Added here/)).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Ping for Claude' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Ping/ }));
    expect(screen.getByText(/Added here/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ping for Claude' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Ping for Grok' })).toBeChecked();
    expect(screen.queryByText(TOOLBOX.copy.empty)).not.toBeInTheDocument();
  });

  it('IDX-1477: a secret store has "Let agents read secret values", off, and turning it on sends secretValues', async () => {
    const store = { ...row, id: 'v', name: 'Vault', secretStore: true, secretValues: false, trusted: true };
    const sent: unknown[] = [];
    const client = createFakeHost({
      'toolbox.status': () => ({ ...empty, servers: [store] }),
      'toolbox.set': (p: unknown) => { sent.push(p); return { ...empty, servers: [{ ...store, secretValues: true }] }; },
    });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await user.click(await screen.findByRole('button', { name: /^Vault/ }));
    const toggle = screen.getByRole('switch', { name: `Vault ${TOOLBOX_COMPAT.copy.secretValues}` });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(TOOLBOX_COMPAT.copy.secretValuesNote)).toBeInTheDocument();
    await user.click(toggle);
    expect(sent).toEqual([{ id: 'v', secretValues: true }]);
  });

  it('IDX-1477: a run card names every secret and shows the exact command and the Bypass rule that held it', async () => {
    const ask = { id: 'a1', agent: 'claude', agentName: 'Claude', secret: 'GITHUB, NPM', chatId: 'c1', kind: 'run' as const, names: ['GITHUB', 'NPM'], command: 'npm publish --tag next', held: 'Publishes or deploys' };
    const client = createFakeHost({ 'toolbox.status': () => ({ ...empty, asks: [ask] }) });
    renderWithIdx(<ToolboxCard />, { client });
    expect(await screen.findByText(TOOLBOX_COMPAT.copy.runAsk('Claude', ['GITHUB', 'NPM']))).toBeInTheDocument();
    expect(document.querySelector('[data-toolbox-ask-command]')).toHaveTextContent('npm publish --tag next');
    expect(screen.getByText(TOOLBOX_COMPAT.copy.runHeld('Publishes or deploys'))).toBeInTheDocument();
  });

  it('ticket 1327: the warning mark and colour are only on an item that carries a risk; waiting for a first OK is not one', async () => {
    const plain = { ...row, id: 'a', name: 'Tickets', trusted: false, confirm: 'Confirm this tool server once before an agent can use it.', powers: ['Runs a local command'] };
    const risky = { ...row, id: 'b', name: 'Scraper', trusted: false, confirm: 'Confirm this tool server once before an agent can use it.', unpinned: 'This package has no version, so a later change cannot be seen.' };
    expect(toolboxItemRisk(plain)).toBe(false);
    expect(toolboxItemRisk(risky)).toBe(true);
    expect(toolboxItemRisk({ ...row, keysNote: 'A key is missing.' })).toBe(true);
    expect(toolboxItemState(plain)).toEqual({ label: 'Needs your OK', tone: 'muted' });
    expect(toolboxItemState(risky)).toEqual({ label: 'Needs your OK', tone: 'attn' });
    expect(toolboxItemState({ ...row, enabled: false })).toEqual({ label: 'Off', tone: 'muted' });
    expect(toolboxItemState({ ...row, healthState: 'failed' as const, health: 'Did not start' })).toEqual({ label: 'Did not start', tone: 'danger' });
    const client = createFakeHost({ 'toolbox.status': () => ({ ...empty, servers: [plain, risky] }) });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await screen.findByText('Tickets');
    expect(document.querySelector('[data-toolbox-item="a"]')).not.toHaveAttribute('data-toolbox-risk');
    expect(document.querySelector('[data-toolbox-item="a"] [data-toolbox-state]')!.className).not.toContain('text-attn-text');
    expect(document.querySelector('[data-toolbox-item="a"] [data-toolbox-state] svg')).toBeNull();
    expect(document.querySelector('[data-toolbox-item="b"]')).toHaveAttribute('data-toolbox-risk');
    expect(document.querySelector('[data-toolbox-item="b"] [data-toolbox-state]')!.className).toContain('text-attn-text');
    expect(document.querySelector('[data-toolbox-item="b"] [data-toolbox-state] svg')).not.toBeNull();
    // Opened, the plain item's "confirm once" line is ordinary ink.
    await user.click(screen.getByRole('button', { name: /^Tickets/ }));
    expect(screen.getAllByText(/Confirm this tool server once/)[0]!.className).not.toContain('text-attn-text');
  });

  it('ticket 1383: Codex is not held any more: it has a Point button and a line under What each agent can use', async () => {
    const compat = toolboxCompatRows().map((r) => ({ id: r.id, label: r.label, cells: r.cells.map((c) => ({ agent: c.agent, name: c.name, how: c.how, why: c.why, here: false })) }));
    expect(compat.flatMap((r) => r.cells.map((c) => c.agent))).toContain('codex');
    const client = createFakeHost({ 'toolbox.status': () => ({ ...empty, compat }) });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    expect(await screen.findByRole('button', { name: TOOLBOX.copy.previewTitle('Claude') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: TOOLBOX.copy.previewTitle('Codex') })).toBeInTheDocument();
    // IDX-1807.3: each agent is a row with its status and one button.
    const rows = document.querySelectorAll('[data-toolbox-agent]');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      expect(r.querySelector('[data-testid="toolbox-agent-status"]')).toHaveTextContent(TOOLBOX.copy.statusNotApplied);
      expect(r.querySelectorAll('button')).toHaveLength(1);
    }
    // The table is one closed row; opened, one row per kind, closed; a kind opened, one line per agent.
    expect(document.querySelector('[data-toolbox-compat]')).toBeNull();
    await user.click(document.querySelector('[data-toolbox-compat-all] button')!);
    expect(document.querySelectorAll('[data-toolbox-compat]')).toHaveLength(compat.length);
    const first = document.querySelector('[data-toolbox-compat]')!;
    expect(first.querySelectorAll('[data-compat-agent]')).toHaveLength(0);
    await user.click(first.querySelector('button')!);
    expect(first.querySelectorAll('[data-compat-agent]')).toHaveLength(compat[0]!.cells.length);
    expect(first.querySelector('[data-compat-agent="codex"]')).not.toBeNull();
  });

  it('ticket 1327: a long list shows six rows and opens the rest in place; Plugins with nothing is not drawn; Look sits beside Add when it has nothing to list', async () => {
    const skills = Array.from({ length: 9 }, (_, i) => ({ ...row, id: `s${i}`, kind: 'skill' as const, name: `skill-${i}` }));
    const client = createFakeHost({ 'toolbox.status': () => ({ ...empty, skills }) });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await openSkills(user);
    await screen.findByText('skill-0');
    expect(document.querySelectorAll('[data-toolbox-item]')).toHaveLength(6);
    const more = document.querySelector('[data-toolbox-show-all]') as HTMLElement;
    expect(more).toHaveTextContent('Show all 9');
    await user.click(more);
    expect(document.querySelectorAll('[data-toolbox-item]')).toHaveLength(9);
    expect(screen.queryByRole('heading', { name: TOOLBOX.copy.plugins })).not.toBeInTheDocument();
    // IDX-1807.3: one Add… menu per list; Look is an entry of the tool-server menu beside Add a tool server.
    expect(screen.queryByRole('button', { name: TOOLBOX.copy.look })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: TOOLBOX.copy.addMenu })[0]!);
    expect(screen.getByRole('menuitem', { name: TOOLBOX.copy.addServer })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: TOOLBOX.copy.look }));
    expect(client.calls.some((c) => c.method === 'toolbox.scan')).toBe(true);
  });

  it('ticks everything that can be copied and leaves an account connector unticked', async () => {
    const found = [
      { key: 'local', kind: 'server' as const, name: 'Local', about: 'A program', fromAgent: 'claude', agentName: 'Claude', scopeLabel: 'You', enabledThere: true },
      { key: 'gmail', kind: 'server' as const, name: 'Gmail', about: 'Account', fromAgent: 'claude', agentName: 'Claude', scopeLabel: 'You', enabledThere: true, cloud: true, cloudNote: 'This lives in the Claude account, so it cannot be copied. Connect it in Claude. No local program is named for it.' },
    ];
    let imported: string[] = [];
    const client = createFakeHost({
      'toolbox.status': () => ({ ...empty, found }),
      'toolbox.import': (p: { keys: string[] }) => { imported = p.keys; return { ...empty, found: [] }; },
    });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    expect(await screen.findByRole('checkbox', { name: 'Bring in Local' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Bring in Gmail' })).not.toBeInTheDocument();
    expect(screen.getByText(/Claude account/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bring in what you already have' }));
    expect(imported).toEqual(['local']);
  });

  it('shows a failed save in plain words and leaves the list unchanged', async () => {
    const client = createFakeHost({
      'toolbox.status': () => empty,
      'toolbox.add': () => { throw new Error('Give the command that starts the tool server.'); },
    });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await user.click((await screen.findAllByRole('button', { name: TOOLBOX.copy.addMenu }))[0]!);
    await user.click(screen.getByRole('menuitem', { name: TOOLBOX.copy.addServer }));
    await user.type(screen.getByRole('textbox', { name: TOOLBOX.copy.name }), 'Ping');
    await user.click(screen.getByRole('button', { name: TOOLBOX.copy.save }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the command that starts the tool server.');
    expect(screen.queryByRole('switch', { name: 'Ping' })).not.toBeInTheDocument();
  });

  it('IDX-1335 (finding 6): the trust prompt shows the exact command line and the file it came from; a project server says it needs its own Trust', async () => {
    const cloned = { ...row, id: 'c', name: 'Cloned', scopeLabel: TOOLBOX.copy.scopeProject, trusted: false, enabled: false, confirm: 'Confirm this tool server once before an agent can use it.',
      commandLine: "node tools/server.js --api-key ••• 'two words'", sourceFile: '~/code/repo/.mcp.json' };
    const mine = { ...row, id: 'm', name: 'Mine', commandLine: 'echo hi', sourceFile: null };
    const client = createFakeHost({ 'toolbox.status': () => ({ ...empty, servers: [cloned, mine] }) });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await user.click(await screen.findByRole('button', { name: /^Cloned/ }));
    const box = document.querySelector('[data-toolbox-item="c"]')!;
    expect(box.querySelector('[data-toolbox-command]')).toHaveTextContent("node tools/server.js --api-key ••• 'two words'");
    expect(box.querySelector('[data-toolbox-source]')).toHaveTextContent('Found in ~/code/repo/.mcp.json');
    expect(screen.getByText(TOOLBOX_COMPAT.copy.projectOwnTrust)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Mine/ }));
    expect(document.querySelector('[data-toolbox-item="m"] [data-toolbox-source]')).toHaveTextContent(TOOLBOX_COMPAT.copy.addedByHand);
    expect(document.querySelector('[data-toolbox-item="m"]')!.textContent).not.toContain(TOOLBOX_COMPAT.copy.projectOwnTrust);
  });
});
