import type { Options, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { IdxPermissionMode } from '@idx/protocol/driver';

/** IDX mode → SDK 0.3.296 `PermissionMode` (sdk.d.ts: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'). */
const SDK_MODE: Record<IdxPermissionMode, PermissionMode> = {
  ask: 'default',
  'accept-edits': 'acceptEdits',
  plan: 'plan',
  auto: 'auto',
  'dont-ask': 'dontAsk',
  bypass: 'bypassPermissions',
};
export const toSdkMode = (mode: IdxPermissionMode): PermissionMode => SDK_MODE[mode];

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
    // SDK: "Must be set to `true` when using permissionMode: 'bypassPermissions'". It only makes bypass
    // selectable (CLI: "Enable bypassing all permission checks as an option, without it being enabled by
    // default"), so a live setMode('bypass') works; the session still starts in `permissionMode`.
    allowDangerouslySkipPermissions: true,
    canUseTool: i.canUseTool,
    env: mergeEnv(i.baseEnv, i.profileEnv, i.clientApp),
  };
  if (i.model !== undefined && i.model !== 'default') options.model = i.model;
  if (i.resume !== undefined) options.resume = i.resume;
  if (i.fork === true) options.forkSession = true;
  if (i.sessionId !== undefined) options.sessionId = i.sessionId;
  return options;
}
