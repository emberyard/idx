import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLI_BRIDGE } from '#config';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CliBridge } from './CliBridge';

const C = CLI_BRIDGE.copy;
const row = (state: 'on' | 'off') => ({ id: CLI_BRIDGE.labId, name: C.section, what: '', writes: '', since: '0.1.73', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null });
const bridge = (over: Record<string, unknown> = {}) => ({
  on: true, readTools: true, writeSettings: false, readChats: false, command: 'claude mcp add x -- y',
  tools: CLI_BRIDGE.tools.map((t) => ({ name: t.name, kind: t.kind, help: t.help })), later: [...CLI_BRIDGE.later], allowed: [{ key: 'composerVim', help: 'v' }], changes: [], ...over,
});
const setLabState = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [row(state)] } as never, load: 'ready' });

describe('Settings ▸ Connections ▸ CLI access (ticket 831)', () => {
  beforeEach(() => setLabState('off'));

  it('is off by default: only the master switch and its explanation show', async () => {
    renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge({ on: false }) as never }) });
    expect(await screen.findByText(C.masterOff)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: C.master })).not.toBeChecked();
    expect(screen.queryByText(C.writeSettings)).toBeNull();
  });

  it('when on: the three switches, the command, the tools and Later; write defaults to off', async () => {
    setLabState('on');
    renderWithIdx(<CliBridge />, { client: createFakeHost({ 'mcp.state': () => bridge() as never }) });
    expect(await screen.findByText('claude mcp add x -- y')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: C.readTools })).toBeChecked();
    expect(screen.getByRole('switch', { name: C.writeSettings })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: C.readChats })).not.toBeChecked();
    for (const t of CLI_BRIDGE.tools) expect(screen.getByText(t.name)).toBeInTheDocument();
    expect(screen.getByText(CLI_BRIDGE.later.join(', '))).toBeInTheDocument();
    expect(screen.getByText(C.noChanges)).toBeInTheDocument();
  });

  it('flipping the write switch saves it; a change by a CLI shows with Undo, which asks the host', async () => {
    setLabState('on');
    const client = createFakeHost({
      'mcp.state': () => bridge({ changes: [{ id: 'c1', at: Date.now(), key: 'composerVim', from: false, to: true }] }) as never,
      'mcp.undo': () => bridge() as never,
      'settings.set': () => ({}) as never,
    });
    const { user } = renderWithIdx(<CliBridge />, { client });
    await screen.findByText('composerVim: false → true');
    await user.click(screen.getByRole('switch', { name: C.writeSettings }));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ mcpWriteSettings: true });
    await user.click(screen.getByRole('button', { name: C.undo }));
    expect(client.calls.find((c) => c.method === 'mcp.undo')?.params).toEqual({ id: 'c1' });
  });
});
