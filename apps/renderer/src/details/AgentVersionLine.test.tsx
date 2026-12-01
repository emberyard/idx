import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { AgentVersionLine, versionLineFacts } from './AgentVersionLine';

const OLD = { agent: 'Claude Code', started: '2.1.300', newer: '2.1.322' };

describe('AgentVersionLine (ticket 1567)', () => {
  it('pure: unknown shows nothing; idle offers Restart now; working says it restarts on its next start', () => {
    expect(versionLineFacts(null, false)).toBeNull();
    expect(versionLineFacts({ agent: 'Claude Code', started: null, newer: null }, false)).toBeNull();
    expect(versionLineFacts({ agent: 'Claude Code', started: '2.1.300', newer: null }, false)).toBeNull();
    expect(versionLineFacts(OLD, false)).toEqual({ text: 'Runs Claude Code 2.1.300 until it stops. 2.1.322 is installed.', canRestart: true });
    expect(versionLineFacts(OLD, true)).toEqual({ text: 'Runs Claude Code 2.1.300 until it stops. 2.1.322 is installed. It restarts on its next start.', canRestart: false });
  });

  it('shows the line and restarts the same conversation: stop, then resume', async () => {
    const order: string[] = [];
    const client = createFakeHost({
      'session.runningVersion': () => OLD,
      'session.release': () => { order.push('release'); return { stopped: true }; },
      'session.resume': (p) => { order.push(`resume:${p.sessionId}`); return {} as never; },
    });
    const { user } = renderWithIdx(<AgentVersionLine sessionId="s1" />, { client });
    expect(await screen.findByTestId('agent-version-line')).toHaveTextContent('Runs Claude Code 2.1.300 until it stops. 2.1.322 is installed.');
    await user.click(screen.getByTestId('agent-version-restart'));
    await waitFor(() => expect(order).toEqual(['release', 'resume:s1']));
  });

  it('renders nothing when the version is unknown', async () => {
    const client = createFakeHost({ 'session.runningVersion': () => ({ agent: null, started: null, newer: null }) });
    renderWithIdx(<AgentVersionLine sessionId="s1" />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.runningVersion')).toBe(true));
    expect(screen.queryByTestId('agent-version-line')).toBeNull();
  });
});
