import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { McpServer } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { useToasts } from '../ui';
import { renderWithIdx } from '../test/render';
import { McpServers } from './McpServers';
import { MCP } from '#config';

const base: McpServer[] = [
  { name: 'github', status: 'connected', scope: 'user', toolCount: 12, toolNames: ['create_issue', 'list_prs'], serverVersion: '1.2.0' },
  { name: 'figma', status: 'failed', scope: 'plugin', toolCount: 0, error: 'spawn figma ENOENT' },
  { name: 'linear', status: 'needs-auth', scope: 'project', toolCount: 0 },
  { name: 'old', status: 'disabled', toolCount: 0 },
];
const calls = (client: { calls: { method: string; params: unknown }[] }, m: string) => client.calls.filter((c) => c.method === m).map((c) => c.params);

describe('ticket 201: MCP servers, state and Reconnect', () => {
  beforeEach(() => useToasts.setState({ items: [] }));
  it('a failed status read says so in plain words, never the program error', async () => {
    const client = createFakeHost({ 'mcp.status': () => { throw new Error("Cannot read properties of undefined (reading 'map')"); } });
    renderWithIdx(<McpServers sessionId="s1" />, { client });
    expect(await screen.findByText(MCP.copy.statusFailedTitle)).toBeInTheDocument();
    expect(screen.queryByText(/Cannot read properties/)).toBeNull();
  });
  it('shows state in plain words, error text, tools, and what each state means', async () => {
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: 's1', servers: base }) });
    renderWithIdx(<McpServers sessionId="s1" />, { client });
    const rows = (await screen.findByRole('list', { name: 'Connected tools' })).querySelectorAll('li');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('create_issue, list_prs, …');
    expect(rows[1]).toHaveTextContent('spawn figma ENOENT');
    expect(rows[1]).toHaveTextContent('It could not start or lost its connection');
    expect(rows[2]).toHaveTextContent('Run /mcp in a terminal chat to sign in');
    expect(within(rows[3]!).queryByRole('button', { name: /Reconnect/ })).toBeNull();
    expect(within(rows[3]!).getByRole('button', { name: 'Turn on old' })).toBeInTheDocument();
  });

  it('Reconnect asks the chat to reconnect that server and shows the new state', async () => {
    let figma = 'failed';
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: 's1', servers: base }),
      'mcp.reconnect': (p: { name: string }) => { figma = 'connected'; return { sessionId: 's1', servers: base.map((s) => (s.name === p.name ? { ...s, status: figma, error: undefined } : s)) }; },
    } as never);
    const { user } = renderWithIdx(<McpServers sessionId="s1" />, { client });
    await user.click(await screen.findByRole('button', { name: 'Reconnect figma' }));
    expect(calls(client, 'mcp.reconnect')).toEqual([{ sessionId: 's1', name: 'figma' }]);
    const row = document.querySelector('[data-mcp-server=figma]') as HTMLElement;
    await within(row).findByText('Connected');
  });

  it('a failed reconnect says why, in plain words, and keeps the server listed', async () => {
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: 's1', servers: base }),
      'mcp.reconnect': () => { throw new Error('Server figma is not responding'); },
    } as never);
    const { user } = renderWithIdx(<McpServers sessionId="s1" />, { client });
    await user.click(await screen.findByRole('button', { name: 'Reconnect figma' }));
    await waitFor(() => expect(useToasts.getState().items.map((t) => [t.title, t.description])).toEqual([["figma didn't reconnect", expect.stringContaining('Server figma is not responding')]]));
    expect(document.querySelector('[data-mcp-server=figma]')).not.toBeNull();
  });

  it('Turn off / Turn on call mcp.toggle with enabled false / true', async () => {
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: 's1', servers: base }),
      'mcp.toggle': (p: { name: string; enabled: boolean }) => ({ sessionId: 's1', servers: base.map((s) => (s.name === p.name ? { ...s, status: p.enabled ? 'connected' : 'disabled' } : s)) }),
    } as never);
    const { user } = renderWithIdx(<McpServers sessionId="s1" />, { client });
    await user.click(await screen.findByRole('button', { name: 'Turn off github' }));
    await user.click(await screen.findByRole('button', { name: 'Turn on old' }));
    expect(calls(client, 'mcp.toggle')).toEqual([{ sessionId: 's1', name: 'github', enabled: false }, { sessionId: 's1', name: 'old', enabled: true }]);
  });

  it('no running chat: says so and offers no buttons', async () => {
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) });
    renderWithIdx(<McpServers sessionId={null} />, { client });
    expect(await screen.findByText('No chat is running')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('rows variant: switch = mcp.toggle, row ⋯ = Reconnect, no Reconnect for a disabled server', async () => {
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: 's1', servers: base }),
      'mcp.toggle': (p: { name: string; enabled: boolean }) => ({ sessionId: 's1', servers: base.map((s) => (s.name === p.name ? { ...s, status: p.enabled ? 'connected' : 'disabled' } : s)) }),
      'mcp.reconnect': () => ({ sessionId: 's1', servers: base }),
    } as never);
    const { user } = renderWithIdx(<McpServers variant="rows" sessionId="s1" />, { client });
    await user.click(await screen.findByRole('switch', { name: 'Turn off github' }));
    expect(screen.queryByRole('button', { name: 'old: more' })).toBeNull();
    await user.click(await screen.findByRole('switch', { name: 'Turn on old' }));
    expect(calls(client, 'mcp.toggle')).toEqual([{ sessionId: 's1', name: 'github', enabled: false }, { sessionId: 's1', name: 'old', enabled: true }]);
    await user.click(screen.getByRole('button', { name: 'figma: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reconnect' }));
    expect(calls(client, 'mcp.reconnect')).toEqual([{ sessionId: 's1', name: 'figma' }]);
  });
});
