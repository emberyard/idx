import { describe, expect, it } from 'vitest';
import { SCRUBBED_EXACT, scrubAgentEnv } from '../../../scripts/test/scrub-agent-env.js';

describe('IDX-1390 test env scrub', () => {
  it('this test process already runs without the inherited agent and IDX variables', () => {
    for (const k of SCRUBBED_EXACT) expect(process.env[k], k).toBeUndefined();
    expect(Object.keys(process.env).filter((k) => k.startsWith('CLAUDE_CODE_') || k.startsWith('IDX_NIGHTLY_'))).toEqual([]);
  });
  it('removes exact names and prefixes, keeps everything else', () => {
    const env: NodeJS.ProcessEnv = { CLAUDE_CONFIG_DIR: '/real', IDX_DATA_DIR: '/real', CLAUDE_CODE_SESSION_ID: 'x', IDX_NIGHTLY_GATE: '1', PATH: '/bin', IDX_FAKE_DRIVER: '1', HOME: '/h' };
    expect(scrubAgentEnv(env).sort()).toEqual(['CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR', 'IDX_DATA_DIR', 'IDX_NIGHTLY_GATE']);
    expect(env).toEqual({ PATH: '/bin', IDX_FAKE_DRIVER: '1', HOME: '/h' });
  });
});
