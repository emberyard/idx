import type { CanUseTool, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import { PERMISSION_MODE_IDS } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { buildQueryOptions, toSdkMode } from '../src/options.js';

const canUseTool: CanUseTool = async (_t, input) => ({ behavior: 'allow', updatedInput: input });
const base = {
  cwd: '/tmp/proj', claudeExecutable: '/Users/me/.local/bin/claude',
  baseEnv: { PATH: '/usr/bin', HOME: '/Users/me' }, profileEnv: {}, mode: 'ask' as const, canUseTool,
};

describe('buildQueryOptions', () => {
  it('applies the spec §6 fixed options', () => {
    const o = buildQueryOptions(base);
    expect(o).toMatchObject({
      cwd: '/tmp/proj', pathToClaudeCodeExecutable: '/Users/me/.local/bin/claude',
      systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
      includePartialMessages: true, enableFileCheckpointing: true, extraArgs: { 'replay-user-messages': null },
      permissionMode: 'default',
    });
    expect(o.canUseTool).toBe(canUseTool);
    expect(o.model).toBeUndefined();
    expect(o.resume).toBeUndefined();
  });
  it('spreads the inherited env and layers the profile on top (SDK env replaces, never merges)', () => {
    const o = buildQueryOptions({ ...base, profileEnv: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2' }, clientApp: 'idx/0.1.0' });
    expect(o.env).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2', CLAUDE_AGENT_SDK_CLIENT_APP: 'idx/0.1.0' });
  });
  it('profile values override inherited ones', () => {
    const o = buildQueryOptions({ ...base, baseEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/a' }, profileEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b' } });
    expect(o.env).toEqual({ CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b' });
  });
  it('maps every IDX mode to its SDK 0.3.296 PermissionMode', () => {
    expect(toSdkMode('ask')).toBe('default');
    expect(toSdkMode('accept-edits')).toBe('acceptEdits');
    expect(toSdkMode('plan')).toBe('plan');
    expect(toSdkMode('auto')).toBe('auto');
    expect(toSdkMode('dont-ask')).toBe('dontAsk');
    expect(toSdkMode('bypass')).toBe('bypassPermissions');
  });
  it('covers exactly the SDK PermissionMode union (no IDX mode left unmapped, no SDK mode unreachable)', () => {
    const sdk: PermissionMode[] = ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'dontAsk', 'auto'];
    expect(PERMISSION_MODE_IDS.map(toSdkMode).sort()).toEqual([...sdk].sort());
  });
  it('starts in the chosen mode and allows a later switch to bypass (allowDangerouslySkipPermissions)', () => {
    expect(buildQueryOptions({ ...base, mode: 'bypass' })).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    expect(buildQueryOptions({ ...base, mode: 'dont-ask' })).toMatchObject({ permissionMode: 'dontAsk', allowDangerouslySkipPermissions: true });
  });
  it('omits model for "default" and passes explicit models', () => {
    expect(buildQueryOptions({ ...base, model: 'default' }).model).toBeUndefined();
    expect(buildQueryOptions({ ...base, model: 'fixture-alt' }).model).toBe('fixture-alt');
  });
  it('sets sessionId for new sessions and resume/forkSession/sessionId for forks', () => {
    expect(buildQueryOptions({ ...base, sessionId: 's-new' }).sessionId).toBe('s-new');
    expect(buildQueryOptions({ ...base, resume: 's-1', fork: true, sessionId: 's-2' })).toMatchObject({ resume: 's-1', forkSession: true, sessionId: 's-2' });
  });
  it('rejects sessionId + resume without fork (SDK rule)', () => {
    expect(() => buildQueryOptions({ ...base, resume: 's-1', sessionId: 's-2' })).toThrow(/forkSession/);
  });
});
