import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToolboxCard } from './Toolbox';

const empty = { intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat, servers: [], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] };
const row = {
  id: '1', kind: 'server' as const, name: 'Ping', about: 'Says pong', sourceLabel: 'Added here', scopeLabel: 'You',
  enabled: true, allAgents: true, agents: [{ id: 'claude', name: 'Claude', on: true }, { id: 'grok', name: 'Grok', on: true }],
  health: 'Connected · 1 tool', healthState: 'connected' as const, tools: 1, notPortable: [], chatOff: false, keysNote: null,
};

describe('Toolbox on Connections', () => {
  it('shows a tool server with its source, scope and health, and a switch per agent', async () => {
    const client = createFakeHost({
      'toolbox.status': () => ({ intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat, servers: [row], skills: [], commands: [], plugins: [], found: [], problems: [], agents: [] }),
    });
    renderWithIdx(<ToolboxCard />, { client, state: { activeProjectId: 'p1' } });
    expect(await screen.findByRole('heading', { name: TOOLBOX.copy.servers })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: TOOLBOX.copy.skills })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: TOOLBOX.copy.commands })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: TOOLBOX.copy.plugins })).toBeInTheDocument();
    expect(screen.getByText('Ping')).toBeInTheDocument();
    expect(screen.getByText('Connected · 1 tool')).toBeInTheDocument();
    expect(screen.getByText(/Added here/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ping for Claude' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Ping for Grok' })).toBeChecked();
  });

  it('shows a failed save in plain words and leaves the list unchanged', async () => {
    const client = createFakeHost({
      'toolbox.status': () => empty,
      'toolbox.add': () => { throw new Error('Give the command that starts the tool server.'); },
    });
    const { user } = renderWithIdx(<ToolboxCard />, { client });
    await user.click(await screen.findByRole('button', { name: TOOLBOX.copy.addServer }));
    await user.type(screen.getByRole('textbox', { name: TOOLBOX.copy.name }), 'Ping');
    await user.click(screen.getByRole('button', { name: TOOLBOX.copy.save }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the command that starts the tool server.');
    expect(screen.queryByRole('switch', { name: 'Ping' })).not.toBeInTheDocument();
  });
});
