import { AGENT_PRESENCE } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AgentStateLine } from './AgentStateLine';

describe('ticket 1803: the agent-off line is the kit Notice', () => {
  it('draws a kit notice with the words and the Agents and accounts link', () => {
    renderWithIdx(<AgentStateLine profileId="p1" />, { state: { profiles: [makeProfile({ id: 'p1', provider: 'claude', available: false, off: true } as never)] } });
    const n = screen.getByRole('status');
    expect(n).toHaveAttribute('data-kit', 'notice');
    expect(n).toHaveAttribute('data-agent-line', 'off');
    expect(screen.getByText(AGENT_PRESENCE.offLink)).toBeInTheDocument();
  });
});
