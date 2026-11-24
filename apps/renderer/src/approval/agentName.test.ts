import { AGENT_CHOICE_LABEL } from '#config';
import { describe, expect, it } from 'vitest';
import { agentName } from './parts';

describe('agentName', () => {
  it('uses the CLI’s own name, and only an unknown id falls back to Claude', () => {
    for (const [id, label] of Object.entries(AGENT_CHOICE_LABEL)) expect(agentName(id)).toBe(label);
    expect(agentName('not-a-cli')).toBe('Claude');
    expect(agentName('')).toBe('Claude');
  });
});
