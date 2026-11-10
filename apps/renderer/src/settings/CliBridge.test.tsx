import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI_BRIDGE, SETTING_HOMES } from '#config';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CliBridge } from './CliBridge';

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
    expect(await screen.findByText('claude mcp add x -- y')).toBeInTheDocument();
    for (const g of GROUPS) expect((screen.getByRole('switch', { name: name(g.setting) }) as HTMLInputElement).checked, g.label).toBe(g.on);
    expect(screen.getByRole('switch', { name: name('mcpReadTools') })).toBeChecked();
    expect(screen.getByRole('switch', { name: name('mcpDangerous') })).not.toBeChecked();
    // each key once, on its own row
    for (const k of ['projectMemory', ...GROUPS.map((g) => g.setting)]) expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    // nothing differs from the default: the heading menu offers Reset switches, disabled
    await openMenu(user);
    expect(await screen.findByRole('menuitem', { name: `${C.resetSwitches}…` })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    expect(document.querySelectorAll('[data-cli-group-risk]')).toHaveLength(1);
    expect(screen.getByText(C.actsAsYou)).toBeInTheDocument();
    expect(screen.queryByText('About the app')).toBeNull();
    await user.click(screen.getByRole('button', { name: new RegExp(C.toolsTitle) }));
    expect(screen.getByText(`Read · ${C.toolsByGroup(1)}`)).toBeInTheDocument();
    expect(screen.getByText('About the app')).toBeInTheDocument();
    expect(screen.getByText('Send a message')).toBeInTheDocument();
    expect(screen.getByText(C.noChanges)).toBeInTheDocument();
  });

  it('flipping a switch saves that group\'s setting; Reset switches appears once one differs and resets all five', async () => {
    setLabState('on');
    const client = createFakeHost({
      'mcp.state': () => bridge({ groups: GROUPS.map((g) => (g.id === 'chats' ? { ...g, on: true, isDefault: false } : g)) }) as never,
      'settings.set': () => ({}) as never,
      'settings.reset': () => ({}) as never,
    });
    const { user } = renderWithIdx(<CliBridge />, { client });
    await user.click(await screen.findByRole('switch', { name: name('mcpDangerous') }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ mcpDangerous: true });
    expect(document.querySelectorAll('[data-cli-group-risk]')).toHaveLength(1);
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
    expect(client.calls.find((c) => c.method === 'settings.reset')?.params).toEqual({ keys: GROUPS.map((g) => g.setting) });
  });

  it('Project memory writes projectMemory, and the dangerous key keeps its warning line', async () => {
    setLabState('on');
    const client = createFakeHost({ 'mcp.state': () => bridge() as never, 'settings.set': () => ({}) as never });
    const { user } = renderWithIdx(<CliBridge />, { client });
    await user.click(await screen.findByRole('switch', { name: name('projectMemory') }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ projectMemory: false });
    const danger = document.querySelector('[data-setting-key="mcpDangerous"]') as HTMLElement;
    expect(within(danger).getByText(C.actsAsYou)).toBeInTheDocument();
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
