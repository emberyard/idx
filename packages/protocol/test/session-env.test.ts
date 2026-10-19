import { describe, expect, it } from 'vitest';
import { CLAUDE_SESSION_ENV, isClaudeSessionEnv, scrubClaudeSessionEnv } from '../src/config.js';

describe('Claude Code session env scrub (IDX launched from inside a Claude Code session)', () => {
  it('removes every session marker, keeps user configuration, and forces transcripts on', () => {
    const env: Record<string, string | undefined> = {
      CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'a', CLAUDE_PID: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_MESSAGING_SOCKET: '/s', CLAUDE_CODE_MESSAGING_TOKEN: 't',
      CLAUDE_CODE_BRIDGE_SESSION_ID: 'b', CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS: '4', CLAUDE_CODE_EXECPATH: '/x',
      CLAUDE_CONFIG_DIR: '/c', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/s2', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1', AWS_REGION: 'us-east-1', HOME: '/h', PATH: '/bin', CLAUDE_AGENT_SDK_VERSION: '0.3.302',
    };
    const removed = scrubClaudeSessionEnv(env);
    expect(removed).toEqual(['CLAUDECODE', 'CLAUDE_AGENT_SDK_VERSION', 'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_ENTRYPOINT',
      'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SESSION_ATTENDED',
      'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS', 'CLAUDE_PID']);
    expect(env).toEqual({
      CLAUDE_CONFIG_DIR: '/c', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/s2', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1', AWS_REGION: 'us-east-1', HOME: '/h', PATH: '/bin', [CLAUDE_SESSION_ENV.forcePersistence]: '1',
    });
  });
  it('never treats user configuration as a marker', () => {
    for (const k of ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK',
      'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_DISABLE_WORKFLOWS', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', CLAUDE_SESSION_ENV.forcePersistence]) {
      expect(isClaudeSessionEnv(k)).toBe(false);
    }
  });
});
