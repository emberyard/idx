import { isAbsolute, resolve } from 'node:path';
import type { HookCallback, Options, PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { IdxPermissionMode } from '@idx/protocol/driver';
import { CLAUDE_PARITY, PHONE_ACCESS, CLAUDE_SESSION_ENV, isClaudeSessionEnv } from '@idx/protocol/config';
import { askModeGuardHook } from './edit-guard.js';
import { FILE_TOOLS } from './files-changed.js';
import { isObj } from './mapper.js';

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
  unset: readonly string[] = [],
): Record<string, string | undefined> {
  // IDX-68: an account first removes inherited vars that would outrank its own sign-in (base only; its own vars win).
  const kept: Record<string, string | undefined> = { ...base };
  for (const k of unset) delete kept[k];
  // Profile vars (e.g. API_KEY_21ST, which the user's `claude` alias injects) override the host env. The CLI passes its
  // env on to the MCP servers it spawns and expands `${VAR}` in their config from it, so they see these vars too.
  const env: Record<string, string | undefined> = { ...kept, ...profile };
  // Never a child of some other Claude Code session (IDX started from inside one), and its transcript always persists.
  for (const name of Object.keys(env)) if (isClaudeSessionEnv(name)) delete env[name];
  env[CLAUDE_SESSION_ENV.forcePersistence] = '1';
  if (clientApp !== undefined) env.CLAUDE_AGENT_SDK_CLIENT_APP = clientApp;
  env[CLAUDE_PARITY.envEmitSessionState] = '1';
  return env;
}

export interface BuildOptionsInput {
  cwd: string;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv: Record<string, string>;
  /** IDX-68: inherited vars removed before `profileEnv` applies. */
  envUnset?: readonly string[] | undefined;
  clientApp?: string | undefined;
  model?: string | undefined;
  mode: IdxPermissionMode;
  /** IDX-63: `--thinking-display`; undefined = the CLI default (thinking arrives empty). */
  thinkingDisplay?: 'summarized' | 'omitted' | undefined;
  sessionId?: string | undefined;
  resume?: string | undefined;
  fork?: boolean | undefined;
  /** IDX-77: SDK `resumeSessionAt` (a fork that keeps an earlier branch). */
  resumeAt?: string | undefined;
  canUseTool: NonNullable<Options['canUseTool']>;
  /** Called synchronously before a file tool writes, so the host can snapshot the old content. */
  onFileWillChange?: ((path: string, toolUseId: string) => void) | undefined;
}

/**
 * PreToolUse hook for the file tools. The CLI waits for the hook, so a synchronous listener runs
 * strictly before the write. It never decides anything: it always continues, even if the listener throws.
 */
export function fileWillChangeHook(cwd: string, listener: (path: string, toolUseId: string) => void): HookCallback {
  return async (input, toolUseId) => {
    if (input.hook_event_name === 'PreToolUse') {
      const inp = isObj(input.tool_input) ? input.tool_input : {};
      const raw = typeof inp.file_path === 'string' ? inp.file_path : typeof inp.notebook_path === 'string' ? inp.notebook_path : undefined;
      if (raw !== undefined) {
        try {
          listener(isAbsolute(raw) ? raw : resolve(input.cwd || cwd, raw), input.tool_use_id ?? toolUseId ?? '');
        } catch {
          // a failed snapshot only costs the diff view; the tool must still run
        }
      }
    }
    return { continue: true };
  };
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
    // Flag layer: outranks the user's global remoteControlAtStartup (see PHONE_ACCESS.startupOverride).
    settings: { ...PHONE_ACCESS.startupOverride },
    includePartialMessages: true,
    // IDX-62: hook_* messages for every hook (not only SessionStart), so a hook that blocks a tool shows as a row.
    includeHookEvents: true,
    enableFileCheckpointing: true,
    extraArgs: {
      'replay-user-messages': null,
      ...(i.thinkingDisplay === undefined ? {} : { [CLAUDE_PARITY.thinkingDisplayArg]: i.thinkingDisplay }),
    },
    permissionMode: toSdkMode(i.mode),
    // SDK: "Must be set to `true` when using permissionMode: 'bypassPermissions'". It only makes bypass
    // selectable (CLI: "Enable bypassing all permission checks as an option, without it being enabled by
    // default"), so a live setMode('bypass') works; the session still starts in `permissionMode`.
    allowDangerouslySkipPermissions: true,
    canUseTool: i.canUseTool,
    env: mergeEnv(i.baseEnv, i.profileEnv, i.clientApp, i.envUnset),
  };
  // Ask-mode guard first (edit-guard.ts): "Ask first" asks before every edit, even when another hook says allow.
  const fileHooks: HookCallback[] = [askModeGuardHook(i.cwd)];
  if (i.onFileWillChange !== undefined) fileHooks.push(fileWillChangeHook(i.cwd, i.onFileWillChange));
  options.hooks = { PreToolUse: [{ matcher: [...FILE_TOOLS].join('|'), hooks: fileHooks }] };
  if (i.model !== undefined && i.model !== 'default') options.model = i.model;
  if (i.resume !== undefined) options.resume = i.resume;
  if (i.fork === true) options.forkSession = true;
  if (i.resumeAt !== undefined && i.resume !== undefined) options.resumeSessionAt = i.resumeAt;
  if (i.sessionId !== undefined) options.sessionId = i.sessionId;
  return options;
}
