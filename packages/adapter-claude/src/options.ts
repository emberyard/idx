import type { Options, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { IdxPermissionMode } from '@idx/protocol/driver';

export const toSdkMode = (mode: IdxPermissionMode): PermissionMode => (mode === 'ask' ? 'default' : mode);

export function mergeEnv(
  base: Record<string, string | undefined>,
  profile: Record<string, string>,
  clientApp?: string | undefined,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, ...profile };
  if (clientApp !== undefined) env.CLAUDE_AGENT_SDK_CLIENT_APP = clientApp;
  return env;
}

export interface BuildOptionsInput {
  cwd: string;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv: Record<string, string>;
  clientApp?: string | undefined;
  model?: string | undefined;
  mode: IdxPermissionMode;
  sessionId?: string | undefined;
  resume?: string | undefined;
  fork?: boolean | undefined;
  canUseTool: NonNullable<Options['canUseTool']>;
}

export function buildQueryOptions(i: BuildOptionsInput): Options {
  if (i.resume !== undefined && i.sessionId !== undefined && i.fork !== true) {
    throw new Error('sessionId cannot be combined with resume unless forkSession is set');
  }
  const options: Options = {
    cwd: i.cwd,
    pathToClaudeCodeExecutable: i.claudeExecutable,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['user', 'project', 'local'],
    includePartialMessages: true,
    enableFileCheckpointing: true,
    extraArgs: { 'replay-user-messages': null },
    permissionMode: toSdkMode(i.mode),
    canUseTool: i.canUseTool,
    env: mergeEnv(i.baseEnv, i.profileEnv, i.clientApp),
  };
  if (i.model !== undefined && i.model !== 'default') options.model = i.model;
  if (i.resume !== undefined) options.resume = i.resume;
  if (i.fork === true) options.forkSession = true;
  if (i.sessionId !== undefined) options.sessionId = i.sessionId;
  return options;
}
