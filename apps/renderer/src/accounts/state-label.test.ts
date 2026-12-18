import { describe, expect, it } from 'vitest';
import { CLI_MARK } from '#config';
import type { AccountStatus } from '../host/rpc';
import { stateLabel } from './parts';

const missing = { id: 'a', state: 'unknown', problem: 'cli-missing', checkedAt: 1 } as AccountStatus;

describe('IDX-1807.1 missing-CLI status names its own agent', () => {
  it('Codex reads Codex, not Claude', () => {
    expect(stateLabel(missing, 'codex')).toContain(CLI_MARK.names.codex);
    expect(stateLabel(missing, 'codex')).not.toContain(CLI_MARK.names.claude);
  });
  it('without an agent the old Claude word stays', () => {
    expect(stateLabel(missing)).toContain(CLI_MARK.names.claude);
  });
});
