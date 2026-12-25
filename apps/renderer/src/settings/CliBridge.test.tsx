import { screen, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI_BRIDGE, SETTING_HOMES } from '#config';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CliBridge } from './CliBridge';
import { ORCH_MCP, SCOPED_COPY } from '@idx/protocol/config-control';

const C = CLI_BRIDGE.copy;
/** The words of a switch come from the key's home, not from the host's group label. */
const name = (setting: string): string => { const h = SETTING_HOMES[setting]; return h?.kind === 'setting' ? h.label : setting; };
const openMenu = async (user: ReturnType<typeof renderWithIdx>['user']) => { await user.click(await screen.findByRole('button', { name: `${C.section}: more` })); };
const row = (state: 'on' | 'off') => ({ id: CLI_BRIDGE.labId, name: C.section, what: '', writes: '', since: '0.1.73', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null });
const GROUPS = [
  { id: 'read', setting: 'mcpReadTools', label: 'Read', help: 'Status and lists.', on: true, isDefault: true },
  { id: 'chatText', setting: 'mcpReadChats', label: 'Chat titles and text', help: 'Titles.', on: false, isDefault: true },
  { id: 'settings', setting: 'mcpWriteSettings', label: 'Change settings', help: 'Settings.', on: false, isDefault: true },
  { id: 'chats', setting: 'mcpControlChats', label: 'Run chats', help: 'Chats.', on: false, isDefault: true },
  { id: 'dangerous', setting: 'mcpDangerous', label: 'Act for me', help: 'Approvals.', on: false, isDefault: true },
];
/** IDX-1334: "Act for me" does nothing for an agent and is not shown. ticket 1747: "Change settings" works for a chat again and is shown. */
const SHOWN = GROUPS.filter((g) => g.id !== 'dangerous');
const bridge = (over: Record<string, unknown> = {}) => ({
  on: true, readTools: true, writeSettings: false, readChats: false, command: 'claude mcp add x -- y', groups: GROUPS,
  tools: [{ name: 'idx_about', kind: 'read', help: 'h', group: 'read', title: 'About the app' }, { name: 'idx_chat_send', kind: 'write', help: 'h', group: 'chats', title: 'Send a message' }],
  later: [...CLI_BRIDGE.later], allowed: [{ key: 'composerVim', help: 'v' }], changes: [], ...over,
});
const setLabState = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [row(state)] } as never, load: 'ready' });

describe('Settings ▸ Connections ▸ CLI access (ticket 831, IDX-932)', () => {
  beforeEach(() => setLabState('off'));

  it('is off by default: only the master switch and its explanation show', async () => {
    renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge({ on: false }) as never }) });
    expect(await screen.findByText(C.masterOff)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: C.master })).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: name('mcpDangerous') })).toBeNull();
    expect(document.querySelectorAll('[data-setting-key]')).toHaveLength(0);
  });

  it('when on: one switch per group as the host reports it, the command; tools per group fold under Advanced; no Reset at defaults', async () => {
    setLabState('on');
    const { user } = renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge() as never }) });
    // ticket 1899: the command is copied, not printed.
    await waitFor(() => expect(document.querySelector('[data-cli-bridge-command]')).toHaveAttribute('data-cli-bridge-command', 'claude mcp add x -- y'));
    // ticket 1327: closed, the row says how many kinds are on and shows no switch; a dangerous kind that is on is named in red.
    const access = document.querySelector('[data-cli-access-toggle]') as HTMLElement;
    expect(access).toHaveAttribute('aria-expanded', 'false');
    expect(access).toHaveTextContent(C.accessSummary(SHOWN.filter((g) => g.on).length, SHOWN.length));
    expect(screen.queryByRole('switch', { name: name('mcpDangerous') })).toBeNull();
    expect(document.querySelector('[data-cli-access-danger]')).toBeNull();
    await user.click(await screen.findByRole('button', { name: new RegExp(C.accessTitle) })); // ticket 1327: the per-kind switches are one closed row
    for (const g of SHOWN) expect((screen.getByRole('switch', { name: name(g.setting) }) as HTMLInputElement).checked, g.label).toBe(g.on);
    expect(screen.getByRole('switch', { name: name('mcpReadTools') })).toBeChecked();
    // IDX-1334: no switch that does nothing; one plain line says who can.
    expect(screen.queryByRole('switch', { name: name('mcpDangerous') })).toBeNull();
    expect(screen.getByRole('switch', { name: name('mcpWriteSettings') })).not.toBeChecked();
    expect(document.querySelector('[data-cli-only-you]')).toHaveTextContent(SCOPED_COPY.onlyYou);
    // each key once, on its own row
    for (const k of ['projectMemory', ...SHOWN.map((g) => g.setting)]) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    // nothing differs from the default: the heading menu offers Reset switches, disabled
    await openMenu(user);
    expect(await screen.findByRole('menuitem', { name: `${C.resetSwitches}…` })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    expect(document.querySelectorAll('[data-cli-group-risk]')).toHaveLength(0);
    expect(screen.queryByText('About the app')).toBeNull();
    await user.click(screen.getByRole('button', { name: new RegExp(C.toolsTitle) }));
    expect(screen.getByText(`Read · ${C.toolsByGroup(1)}`)).toBeInTheDocument();
    expect(screen.getByText('About the app')).toBeInTheDocument();
    expect(screen.getByText('Send a message')).toBeInTheDocument();
    // ticket 1327: a log with nothing in it is not drawn.
    expect(screen.queryByText(C.noChanges)).toBeNull();
    expect(document.querySelector(`[data-settings-section="${C.changesTitle}"]`)).toBeNull();
  });

  it('flipping a switch saves that group\'s setting; Reset switches appears once one differs and resets the shown ones', async () => {
    setLabState('on');
    const client = createFakeHost({
      'mcp.state': () => bridge({ groups: GROUPS.map((g) => (g.id === 'chats' ? { ...g, on: true, isDefault: false } : g)) }) as never,
      'settings.set': () => ({}) as never,
      'settings.reset': () => ({}) as never,
    });
    const { user } = renderWithIdx(<CliBridge />, { client });
    await user.click(await screen.findByRole('button', { name: new RegExp(C.accessTitle) })); // ticket 1327: the per-kind switches are one closed row
    await user.click(await screen.findByRole('switch', { name: name('mcpReadChats') }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ mcpReadChats: true });
    // Reset switches asks first, names the change, and writes nothing until confirmed
    await openMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: `${C.resetSwitches}…` }));
    const ask = await screen.findByTestId('reset-switches-confirm');
    expect(ask).toHaveTextContent('Run chats: on → off');
    expect(client.calls.find((c) => c.method === 'settings.reset')).toBeUndefined();
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(client.calls.find((c) => c.method === 'settings.reset')).toBeUndefined();
    await openMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: `${C.resetSwitches}…` }));
    await user.click(within(await screen.findByTestId('reset-switches-confirm')).getByRole('button', { name: C.resetSwitches }));
    expect(client.calls.find((c) => c.method === 'settings.reset')?.params).toEqual({ keys: SHOWN.map((g) => g.setting) });
  });

  it('Project memory writes projectMemory; Act for me is not shown (IDX-1334: an agent can never use it)', async () => {
    setLabState('on');
    const client = createFakeHost({ 'mcp.state': () => bridge() as never, 'settings.set': () => ({}) as never });
    const { user } = renderWithIdx(<CliBridge />, { client });
    await user.click(await screen.findByRole('switch', { name: name('projectMemory') }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ projectMemory: false });
    await user.click(await screen.findByRole('button', { name: new RegExp(C.accessTitle) })); // ticket 1327: the per-kind switches are one closed row
    expect(document.querySelector('[data-setting-key="mcpDangerous"]')).toBeNull();
    expect(screen.queryByText(C.actsAsYou)).toBeNull();
  });

  it('changes: a plain sentence, "from a chat" when a chat made it, Undo only where it can be undone', async () => {
    setLabState('on');
    const now = Date.now();
    const client = createFakeHost({
      'mcp.state': () => bridge({ changes: [
        { id: 'c1', at: now, key: 'idx_chat_archive', tool: 'idx_chat_archive', what: 'Archived a chat', caller: 'chat-1', group: 'chats', undo: { kind: 'unarchive', target: 's1' } },
        { id: 'c2', at: now, key: 'idx_chat_send', tool: 'idx_chat_send', what: 'Sent a message (5 characters)', group: 'chats' },
        { id: 'c3', at: now, key: 'composerVim', from: false, to: true },
        { id: 'c4', at: now, key: 'idx_chat_rename', tool: 'idx_chat_rename', what: 'Renamed a chat', undo: { kind: 'rename', target: 's1' }, undoneAt: now },
      ] }) as never,
      'mcp.undo': () => bridge() as never,
    });
    const { user } = renderWithIdx(<CliBridge />, { client });
    const archived = (await screen.findByText('Archived a chat')).closest('[data-settings-row]') as HTMLElement;
    expect(within(archived).getByText(new RegExp(C.fromChat))).toBeInTheDocument();
    const sent = screen.getByText('Sent a message (5 characters)').closest('[data-settings-row]') as HTMLElement;
    expect(within(sent).queryByRole('button', { name: C.undo })).toBeNull();
    expect(screen.getByText('composerVim: false → true')).toBeInTheDocument();
    const renamed = screen.getByText('Renamed a chat').closest('[data-settings-row]') as HTMLElement;
    expect(within(renamed).getByText(C.undone)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: C.undo })).toHaveLength(2);
    await user.click(within(archived).getByRole('button', { name: C.undo }));
    expect(client.calls.find((c) => c.method === 'mcp.undo')?.params).toEqual({ id: 'c1' });
  });
});

describe('IDX-1271: Agent activity and Memory waiting for you', () => {
  beforeEach(() => setLabState('on'));
  const now = Date.now();
  const audit = [
    { id: 2, at: now - 60_000, tool: 'idx_worker_start', group: 'orchestrate', caller: 'c1', callerTitle: 'Lead chat', callerCli: 'claude', verified: true, outcome: 'not_allowed', ms: 3, target: null, count: 1 },
    { id: 1, at: now - 120_000, tool: 'idx_swarm', group: 'read', caller: 'x', verified: false, outcome: 'ok', ms: 3, target: null, count: 4 },
  ];
  const memoryPending = [{ id: 'm1', scope: 'project', projectId: 'p1', project: 'idx', text: 'Use pnpm, never npm', why: 'owner said so', state: 'pending', caller: 'c1', cli: 'claude', createdAt: now - 60_000, decidedAt: null, expiresAt: null }];

  it('a call reads as the tool\'s title, the calling chat and agent, how many times; a refusal shows its plain word; an unknown caller says so', async () => {
    renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge({ audit, memoryPending: [] }) as never }) });
    const start = await screen.findByText('Start a worker');
    const row1 = start.closest('[data-agent-call]') as HTMLElement;
    expect(within(row1).getByText(ORCH_MCP.outcome.not_allowed!)).toBeInTheDocument();
    expect(row1.textContent).toContain('Lead chat · Claude');
    const row2 = (await screen.findByText('Every chat and worker now')).closest('[data-agent-call]') as HTMLElement;
    expect(row2.textContent).toContain(`${ORCH_MCP.auditUnverified} · ${ORCH_MCP.auditTimes(4)}`);
    expect(document.body.textContent).not.toContain('idx_worker_start');
  });

  it('a suggestion shows where it is for and why; Keep and Dismiss go to the host', async () => {
    const calls: unknown[] = [];
    const { user } = renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge({ audit: [], memoryPending }) as never, 'mcp.memory.decide': (p: unknown) => { calls.push(p); return bridge({ audit: [], memoryPending: [] }) as never; } }) });
    const row = (await screen.findByText('Use pnpm, never npm')).closest('[data-memory-suggestion]') as HTMLElement;
    expect(row.textContent).toContain('idx · owner said so · from Claude');
    await user.click(within(row).getByRole('button', { name: ORCH_MCP.memoryKeep }));
    expect(calls).toEqual([{ id: 'm1', decision: 'keep' }]);
  });
});
