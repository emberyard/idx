import type { CanUseTool, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import { PERMISSION_MODE_IDS } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { mergeEnv, buildQueryOptions, toSdkMode, systemPromptFor } from '../src/options.js';
import { PERMISSIONS } from '@idx/protocol/config';

const canUseTool: CanUseTool = async (_t, input) => ({ behavior: 'allow', updatedInput: input });
const base = {
  cwd: '/tmp/proj', claudeExecutable: '/Users/me/.local/bin/claude',
  baseEnv: { PATH: '/usr/bin', HOME: '/Users/me' }, profileEnv: {}, mode: 'ask' as const, canUseTool,
};

describe('buildQueryOptions', () => {
  it('IDX-920: past-chat tools ride as an in-process server and are pre-allowed; none means no server', async () => {
    const calls: string[] = [];
    const o = buildQueryOptions({ ...base, pastChats: { search: async () => { calls.push('s'); return { text: '{"results":[]}' }; }, read: async () => ({ text: 'x', isError: true }) } });
    expect(Object.keys(o.mcpServers ?? {})).toEqual(['past-chats']);
    expect((o.mcpServers as Record<string, { type: string }>)['past-chats']!.type).toBe('sdk');
    expect(o.allowedTools).toEqual(['mcp__past-chats__search_chats', 'mcp__past-chats__read_chat']);
    expect(buildQueryOptions(base).mcpServers).toBeUndefined();
    expect(buildQueryOptions(base).allowedTools).toBeUndefined();
  });
  it('IDX-1271: the app\'s own server rides beside past chats as a stdio program with the chat\'s id and token; only its reads are pre-allowed', () => {
    const idxServer = { name: 'idx', command: '/App/IDX', args: ['/b.js', '--data-dir', '/d'], env: { ELECTRON_RUN_AS_NODE: '1', IDX_CHAT_ID: 'c1', IDX_CHAT_TOKEN: 'ab' }, readTools: ['idx_swarm'] };
    const o = buildQueryOptions({ ...base, idxServer, pastChats: { search: async () => ({ text: '' }), read: async () => ({ text: '' }) } });
    expect(Object.keys(o.mcpServers ?? {})).toEqual(['past-chats', 'idx']);
    expect((o.mcpServers as Record<string, unknown>).idx).toEqual({ type: 'stdio', command: '/App/IDX', args: ['/b.js', '--data-dir', '/d'], env: idxServer.env });
    expect(o.allowedTools).toEqual(['mcp__past-chats__search_chats', 'mcp__past-chats__read_chat', 'mcp__idx__idx_swarm']);
    expect(buildQueryOptions({ ...base, idxServer }).allowedTools).toEqual(['mcp__idx__idx_swarm']);
  });
  it('IDX-342: agentProgressSummaries is the SDK option, set only when asked (either way)', () => {
    expect('agentProgressSummaries' in buildQueryOptions(base)).toBe(false);
    expect(buildQueryOptions({ ...base, agentProgressSummaries: true }).agentProgressSummaries).toBe(true);
    expect(buildQueryOptions({ ...base, agentProgressSummaries: false }).agentProgressSummaries).toBe(false);
  });
  it('IDX-1587: disallowedTools is the SDK option, set only when tools are named (a master chat loses edit and shell)', () => {
    expect('disallowedTools' in buildQueryOptions(base)).toBe(false);
    expect('disallowedTools' in buildQueryOptions({ ...base, disallowedTools: [] })).toBe(false);
    const o = buildQueryOptions({ ...base, disallowedTools: ['Edit', 'Write', 'Bash'] });
    expect(o.disallowedTools).toEqual(['Edit', 'Write', 'Bash']);
  });
  it('IDX-1566: --chrome is added only when the setting is on', () => {
    expect(buildQueryOptions(base).extraArgs).not.toHaveProperty('chrome');
    expect(buildQueryOptions({ ...base, chrome: false }).extraArgs).not.toHaveProperty('chrome');
    expect(buildQueryOptions({ ...base, chrome: true }).extraArgs).toMatchObject({ chrome: null });
  });
  it('IDX-287: a shared MCP servers file rides as --mcp-config; none means no flag', () => {
    expect(buildQueryOptions({ ...base, mcpConfig: '/d/accounts/a/claude/idx-mcp.json' }).extraArgs).toMatchObject({ 'mcp-config': '/d/accounts/a/claude/idx-mcp.json' });
    expect(buildQueryOptions(base).extraArgs).not.toHaveProperty('mcp-config');
  });
  it('IDX-1736: askWhenAutoModeCannotCheck is on in Auto mode, and Bypass keeps exactly its permission options', () => {
    const auto = buildQueryOptions({ ...base, mode: 'auto' });
    expect(auto.permissionMode).toBe('auto');
    expect(auto.askWhenAutoModeCannotCheck).toBe(true);
    expect(auto.canUseTool).toBe(canUseTool); // the SDK needs the callback for the option to do anything
    // Bypass: same mode, same skip switch, same callback and the same held-list hook as before; the option is inert there (no Auto check runs).
    const bypass = buildQueryOptions({ ...base, mode: 'bypass' });
    expect(bypass).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    expect(bypass.canUseTool).toBe(canUseTool);
    expect(bypass.hooks?.PreToolUse?.map((m) => m.matcher ?? null)).toEqual(buildQueryOptions({ ...base, mode: 'auto' }).hooks?.PreToolUse?.map((m) => m.matcher ?? null));
    expect(bypass.extraArgs).toEqual(auto.extraArgs);
  });
  it('IDX-1736: settings and MCP servers keep going on the command line (today\'s delivery, any CLI version)', () => {
    const o = buildQueryOptions(base);
    expect(o.settingsDelivery).toBe('argv');
    expect(o.mcpServersDelivery).toBe('argv');
  });
  it('IDX-1736: --allow-account-switch only on a resume the driver allowed, never on a new chat', () => {
    expect(buildQueryOptions({ ...base, resume: 'p1' }).extraArgs).not.toHaveProperty('allow-account-switch');
    expect(buildQueryOptions({ ...base, resume: 'p1', allowAccountSwitch: true }).extraArgs).toMatchObject({ 'allow-account-switch': null });
    expect(buildQueryOptions({ ...base, sessionId: 's1', allowAccountSwitch: true }).extraArgs).not.toHaveProperty('allow-account-switch');
  });
  it('applies the spec §6 fixed options', () => {
    const o = buildQueryOptions(base);
    expect(o).toMatchObject({
      cwd: '/tmp/proj', pathToClaudeCodeExecutable: '/Users/me/.local/bin/claude',
      systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
      includePartialMessages: true, includeHookEvents: true, enableFileCheckpointing: true, extraArgs: { 'replay-user-messages': null },
      permissionMode: 'default',
    });
    expect(o.canUseTool).toBe(canUseTool);
    expect(o.model).toBeUndefined();
    expect(o.resume).toBeUndefined();
  });
  it('spreads the inherited env and layers the profile on top (SDK env replaces, never merges)', () => {
    const o = buildQueryOptions({ ...base, profileEnv: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2' }, clientApp: 'idx/0.1.0' });
    expect(o.env).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2', CLAUDE_AGENT_SDK_CLIENT_APP: 'idx/0.1.0', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: '1' });
  });
  it('profile values override inherited ones', () => {
    const o = buildQueryOptions({ ...base, baseEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/a' }, profileEnv: { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b' } });
    expect(o.env).toEqual({ CLAUDE_SECURESTORAGE_CONFIG_DIR: '/b', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: '1' });
  });
  it('IDX-63: a profile env var (API_KEY_21ST) reaches the Claude process env, which its MCP servers inherit', () => {
    const o = buildQueryOptions({ ...base, baseEnv: { PATH: '/usr/bin' }, profileEnv: { API_KEY_21ST: 'k-123' } });
    expect(o.env?.API_KEY_21ST).toBe('k-123');
    expect(o.env?.PATH).toBe('/usr/bin');
  });
  it('ticket 202: effort is the SDK option; fast mode and output style ride the inline flag settings; nothing is set unasked', () => {
    const o = buildQueryOptions({ ...base, chatOptions: { effort: 'xhigh', fastMode: true, outputStyle: 'Explanatory' } });
    expect(o.effort).toBe('xhigh');
    expect(o.settings).toMatchObject({ fastMode: true, outputStyle: 'Explanatory' });
    const plain = buildQueryOptions(base);
    expect(plain.effort).toBeUndefined();
    expect(plain.settings).not.toHaveProperty('fastMode');
    expect(plain.settings).not.toHaveProperty('outputStyle');
  });
  it('IDX-63: asks the CLI for thinking summaries only when told to', () => {
    expect(buildQueryOptions({ ...base, thinkingDisplay: 'summarized' }).extraArgs).toEqual({ 'replay-user-messages': null, 'thinking-display': 'summarized' });
    expect(buildQueryOptions(base).extraArgs).toEqual({ 'replay-user-messages': null });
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

  it('IDX-77 resumeAt: a fork that keeps an earlier branch passes resumeSessionAt (never without resume)', () => {
    expect(buildQueryOptions({ ...base, resume: 's-1', fork: true, sessionId: 's-2', resumeAt: 'u-9' })).toMatchObject({ resume: 's-1', forkSession: true, resumeSessionAt: 'u-9' });
    expect(buildQueryOptions({ ...base, resumeAt: 'u-9' }).resumeSessionAt).toBeUndefined();
  });
  it('registers a PreToolUse hook for file tools that reports the path before the write happens', async () => {
    const seen: Array<[string, string]> = [];
    const o = buildQueryOptions({ ...base, onFileWillChange: (path, toolUseId) => { seen.push([path, toolUseId]); } });
    const matcher = o.hooks?.PreToolUse?.[0];
    expect(matcher?.matcher?.split('|').sort()).toEqual(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
    const hook = matcher!.hooks[1]!; // [0] is the ask-mode guard
    const signal = new AbortController().signal;
    const common = { session_id: 'x', transcript_path: '/t', cwd: '/tmp/proj' };
    expect(await hook({ ...common, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/tmp/proj/a.ts' }, tool_use_id: 'tu1' }, 'tu1', { signal }))
      .toEqual({ continue: true });
    await hook({ ...common, hook_event_name: 'PreToolUse', tool_name: 'NotebookEdit', tool_input: { notebook_path: 'nb.ipynb' }, tool_use_id: 'tu2' }, 'tu2', { signal });
    await hook({ ...common, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: {}, tool_use_id: 'tu3' }, 'tu3', { signal });
    expect(seen).toEqual([['/tmp/proj/a.ts', 'tu1'], ['/tmp/proj/nb.ipynb', 'tu2']]);
  });
  it('a throwing listener never blocks the tool', async () => {
    const o = buildQueryOptions({ ...base, onFileWillChange: () => { throw new Error('disk full'); } });
    const hook = o.hooks!.PreToolUse![0]!.hooks[1]!;
    const input = { session_id: 'x', transcript_path: '/t', cwd: '/tmp/proj', hook_event_name: 'PreToolUse' as const, tool_name: 'Write', tool_input: { file_path: '/a' }, tool_use_id: 't' };
    expect(await hook(input, 't', { signal: new AbortController().signal })).toEqual({ continue: true });
  });
  it('always registers the ask-mode guard on the file tools, first, even without a listener', () => {
    const m = buildQueryOptions(base).hooks?.PreToolUse?.[0];
    expect(m?.matcher?.split('|').sort()).toEqual(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
    expect(m?.hooks).toHaveLength(1);
  });
  it('the env never carries another Claude Code session and always keeps transcripts; user config stays', () => {
    const env = mergeEnv({
      PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'parent', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_PID: '42',
      CLAUDE_CODE_MESSAGING_SOCKET: '/s', CLAUDE_CODE_BRIDGE_SESSION_ID: 'b', CLAUDE_CODE_WORKFLOW_LAUNCH_SHA: 'w',
      CLAUDE_SECURESTORAGE_CONFIG_DIR: '/sec', CLAUDE_CONFIG_DIR: '/cfg', ANTHROPIC_MODEL: 'm', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'p',
    }, {});
    expect(Object.keys(env).filter((k) => /^CLAUDECODE$|SESSION_ID|CHILD|PID|MESSAGING|BRIDGE|WORKFLOW/.test(k))).toEqual([]);
    expect(env).toMatchObject({ CLAUDE_SECURESTORAGE_CONFIG_DIR: '/sec', CLAUDE_CONFIG_DIR: '/cfg', ANTHROPIC_MODEL: 'm', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'p', CLAUDE_CODE_FORCE_SESSION_PERSISTENCE: '1' });
  });
});

describe('IDX-547 Working rules ride the system prompt', () => {
  const RULES = 'IDX working rules:\n\n## Parallel thinking\n- go wide';
  it('no rules and no guard: the plain claude_code preset, nothing appended', () => {
    expect(buildQueryOptions(base).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    expect(buildQueryOptions({ ...base, rulesAppend: '   ' }).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });
  it('the pack is the appended system prompt, verbatim', () => {
    expect(buildQueryOptions({ ...base, rulesAppend: RULES }).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: RULES });
  });
  it('with the Automation guard note both are appended, guard first, and neither is lost', () => {
    const sp = systemPromptFor({ macAutomationAllowed: () => false, rulesAppend: RULES });
    expect(sp).toEqual({ type: 'preset', preset: 'claude_code', append: `${PERMISSIONS.automationGuard.promptNote}\n\n${RULES}` });
    expect(systemPromptFor({ macAutomationAllowed: () => false })).toEqual({ type: 'preset', preset: 'claude_code', append: PERMISSIONS.automationGuard.promptNote });
  });
});
