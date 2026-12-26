import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { bypassVerdict, type BypassVerdict } from '@idx/protocol/bypass-policy';
import type { HeldCategory } from '@idx/protocol/config-bypass';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { REVIEW } from '@idx/protocol/config-review';
import { SELF_KILL } from '@idx/protocol/config-self-kill';
import { foldSelfKillNotices } from '@idx/protocol/self-kill';
import { createSdkMcpServer, tool, type HookCallback, type Options, type PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { ChatOptions, IdxPermissionMode, IdxServerSpec, LeanLaunch, PastChatTools } from '@idx/protocol/driver';
import { RECALL, RECALL_CLIS } from '@idx/protocol/config-recall';
import { z } from 'zod';
import { CLAUDE_PARITY, PERMISSIONS, PHONE_ACCESS, CLAUDE_SESSION_ENV, isClaudeSessionEnv } from '@idx/protocol/config';
import { askModeGuardHook } from './edit-guard.js';
import { FILE_TOOLS } from './files-changed.js';
import { isObj } from './mapper.js';
import { midRunStopHook, type MidRunTracker } from './midrun.js';
import { waitGuardHook, type WaitVerdict } from './wait-guard.js';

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
  /** IDX-920: the read-only past-chat tools (an in-process MCP server; the host answers). */
  pastChats?: PastChatTools | undefined;
  /** IDX-1271: the app's own server for this chat (stdio, with the chat's id and token). */
  idxServer?: IdxServerSpec | undefined;
  claudeExecutable: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv: Record<string, string>;
  /** IDX-68: inherited vars removed before `profileEnv` applies. */
  envUnset?: readonly string[] | undefined;
  /** ticket 1919: a worker's lighter launch (see `leanSettings`). */
  lean?: LeanLaunch | undefined;
  /** IDX-287: shared MCP servers file (`--mcp-config`). */
  mcpConfig?: string | undefined;
  clientApp?: string | undefined;
  model?: string | undefined;
  mode: IdxPermissionMode;
  /** IDX-63: `--thinking-display`; undefined = the CLI default (thinking arrives empty). */
  thinkingDisplay?: 'summarized' | 'omitted' | undefined;
  /** ticket 202: effort / fast mode / output style the chat starts with. */
  chatOptions?: ChatOptions | undefined;
  /** IDX-547: Working rules pack, appended to the system prompt. */
  rulesAppend?: string | undefined;
  /** IDX-1587: built-in tools taken away from this chat (SDK `disallowedTools`: removed from the model's context, cannot be used). */
  disallowedTools?: readonly string[] | undefined;
  sessionId?: string | undefined;
  resume?: string | undefined;
  fork?: boolean | undefined;
  /** IDX-77: SDK `resumeSessionAt` (a fork that keeps an earlier branch). */
  resumeAt?: string | undefined;
  canUseTool: NonNullable<Options['canUseTool']>;
  /** IDX-234: without it the SDK declines every MCP elicitation on its own. */
  onElicitation?: Options['onElicitation'] | undefined;
  /** Called synchronously before a file tool writes, so the host can snapshot the old content. */
  onFileWillChange?: ((path: string, toolUseId: string) => void) | undefined;
  /**
   * IDX-209 Automation guard. Undefined = no guard (older callers, tests). A function = checked at every Bash call, so
   * flipping the setting takes effect in a running chat; while it says false the agent is told not to script other Mac
   * apps (system prompt note, read at chat start) and an attempt is denied and reported.
   */
  macAutomationAllowed?: (() => boolean) | undefined;
  onAutomationAttempt?: ((command: string, blocked: boolean) => void) | undefined;
  /** IDX-739: Stop hook that asks the agent once to answer a message it read mid-run and never replied to. Absent = no hook. */
  midRun?: { tracker: MidRunTracker; onAsk?: ((quotes: readonly string[]) => void) | undefined } | undefined;
  /** IDX-739: hold back Bash commands that wait without a cap (long sleep, uncapped poll loop, self-matching pgrep -f). False = off; default on. */
  waitGuard?: boolean | undefined;
  onWaitHeld?: ((command: string, verdict: WaitVerdict) => void) | undefined;
  /** IDX-739: the host's Bypass settings (read at each tool call). Absent = the defaults (secrets held, nothing always-asked). */
  bypassPolicy?: (() => { askSecrets: boolean; alwaysAsk: readonly string[]; heldCategories?: readonly HeldCategory[] | undefined; shipHold?: ((tool: string, input: unknown) => string | null) | undefined; /** IDX-1726: the ship hold alone, used in Bypass (which never holds a kill that would hit IDX). */ shipHoldOnly?: ((tool: string, input: unknown) => string | null) | undefined; /** IDX-1726: the words when the call would hit one of IDX's own processes; Bypass runs it and warns. */ selfKillWarn?: ((tool: string, input: unknown) => { kind: string; reason: string } | null) | undefined }) | undefined;
  /** IDX-916: a risky call ran in Bypass without a card (its kind is not set to Hold and ask): the host tells the person. */
  onSelfKillUnsure?: ((e: { tool: string; input: unknown; toolUseId?: string | undefined }) => void) | undefined;
  onBypassRan?: ((e: { tool: string; input: unknown; toolUseId?: string | undefined; notices: NonNullable<BypassVerdict['notices']> }) => void) | undefined;
  /** IDX-342: ask the SDK for a model-written progress line on running sub-agents (task_progress.summary). Read at chat start. */
  agentProgressSummaries?: boolean | undefined;
  /** IDX-1566: `--chrome` (Claude in Chrome tools). Read at chat start and resume; absent or false = no flag. */
  chrome?: boolean | undefined;
  /** IDX-1888: told the chat's transcript file at each prompt, tool call and turn end (the goal's state is only there). */
  onTranscript?: ((path: string) => void) | undefined;
  /** IDX-401: `promptSuggestions` (a predicted next message after each turn). Read at chat start; Labs ▸ Next-step chips. */
  promptSuggestions?: boolean | undefined;
  /** IDX-1736: `--allow-account-switch` (resume after the person moved the chat to another account). The driver sets it only for a CLI that has the flag. */
  allowAccountSwitch?: boolean | undefined;
}

/** True when a Bash command scripts other Mac apps (osascript and friends). */
export const scriptsOtherApps = (command: string): boolean => PERMISSIONS.automationGuard.commandPattern.test(command);

/**
 * IDX-209: PreToolUse hook for Bash. macOS attributes every Apple Event a child sends to IDX (the responsible process),
 * so one `osascript` from an agent opens "IDX wants access to control System Events". While the guard is on, the command
 * never runs; the agent gets the reason and the attempt is reported for Diagnostics.
 */
export function automationGuardHook(allowed: () => boolean, report?: (command: string, blocked: boolean) => void): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    const inp = isObj(input.tool_input) ? input.tool_input : {};
    const command = typeof inp.command === 'string' ? inp.command : '';
    if (!scriptsOtherApps(command)) return { continue: true };
    const ok = allowed();
    try { report?.(command, !ok); } catch { /* reporting is a convenience */ }
    if (ok) return { continue: true };
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: PERMISSIONS.automationGuard.blockedReason } };
  };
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

/** The real path of an absolute path; a path that does not exist yet resolves through its nearest existing folder (as the host does). */
export function realOrSelf(p: string): string {
  let cur = p;
  const rest: string[] = [];
  for (let i = 0; i < 64; i++) {
    try { return [realpathSync(cur), ...rest.reverse()].join('/').replace('//', '/'); } catch { /* go up */ }
    const slash = cur.lastIndexOf('/');
    if (slash <= 0) return p;
    rest.push(cur.slice(slash + 1));
    cur = cur.slice(0, slash);
  }
  return p;
}

/**
 * IDX-739: the Bypass held list for Claude. In bypassPermissions the CLI never calls `canUseTool`, so IDX judges every call here
 * (an in-process SDK callback, nothing written to Claude's settings) with the shared classifier (`bypassVerdict`). Allowed calls
 * get no decision (the CLI runs them, as Bypass always did). A held call answers `ask`: measured 31 Oct 2026 (SDK 0.3.302, CLI
 * 2.1.295, permissionMode bypassPermissions): the callback fires with `permission_mode: 'bypassPermissions'`, an awaited 4 s hold
 * worked, and `ask` reached `canUseTool`, so the request becomes IDX's normal card (the SDK prints a warning that canUseTool is
 * shadowed in bypass; it was still called for the asked call). The host then shows "Held in Bypass: <reason>", or runs it when the
 * person told Bypass to stop asking for that kind in this project. IDX-916: by default no kind holds; a risky call runs and
 * `onRan` reports it (never awaited, never in the way). Other modes: no effect.
 */
export function bypassHoldHook(cwd: string, policy?: BuildOptionsInput['bypassPolicy'], home: string = homedir(), resolvePath: (p: string) => string = realOrSelf, onRan?: BuildOptionsInput['onBypassRan'], onUnsure?: BuildOptionsInput['onSelfKillUnsure']): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    // IDX-1411: the ship hold applies in EVERY mode. Outside Bypass a settings allow rule approves the call before `canUseTool` is asked
    // (Agent SDK "How permissions are evaluated": hooks run first, allow rules resolve at step 5, and hooks also run for allow-rule calls),
    // so the host's own check on the permission request never sees it.
    if (input.permission_mode !== 'bypassPermissions') {
      let held: string | null = null;
      try { held = policy?.().shipHold?.(input.tool_name, input.tool_input) ?? null; } catch { held = REVIEW.shipHoldReason; /* a failing lookup holds: it must never let a push run */ }
      if (held === null) return { continue: true };
      return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: held } };
    }
    // IDX-916: the defaults (no kind held: Bypass never asks) also when the host's settings cannot be read.
    let p: NonNullable<ReturnType<NonNullable<BuildOptionsInput['bypassPolicy']>>> = { askSecrets: true, alwaysAsk: [], heldCategories: BYPASS_HELD.defaultHeld };
    try { if (policy) p = policy(); } catch { /* the defaults */ }
    // IDX-1166 (wave 5, 6.5 #2): while a fix from failed checks runs, the agent's own `git push` / `gh pr create|edit|merge|ready` waits for the owner, Bypass included.
    let shipHeld: string | null = null;
    try { shipHeld = (p.shipHoldOnly ?? p.shipHold)?.(input.tool_name, input.tool_input) ?? null; } catch { /* a failing lookup holds nothing */ }
    if (shipHeld !== null) return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: BYPASS_HELD.copy.heldLine(shipHeld) } };
    const v = bypassVerdict(input.tool_name, input.tool_input, { cwd: input.cwd || cwd, home, resolvePath, askSecrets: p.askSecrets, alwaysAsk: p.alwaysAsk, heldCategories: p.heldCategories });
    if (!v.held) {
      // IDX-1726: a kill that would hit IDX itself runs in Bypass and the person is warned (the host's notice path writes the audit row).
      // IDX-1729: one notice for one command (the held-list kill notice folds into it); "could not tell" keeps a quiet audit row like the other CLIs.
      let selfWarn: { kind: string; reason: string } | null = null;
      try { selfWarn = p.selfKillWarn?.(input.tool_name, input.tool_input) ?? null; } catch { selfWarn = { kind: 'unreadable', reason: SELF_KILL.copy.unreadable }; }
      const definite = selfWarn !== null && selfWarn.kind !== 'unreadable';
      if (selfWarn !== null && !definite && onUnsure) { try { onUnsure({ tool: input.tool_name, input: input.tool_input, toolUseId: input.tool_use_id }); } catch { /* a record never stops the call */ } }
      const self = definite ? { category: 'system' as const, key: SELF_KILL.ruleId, reason: selfWarn!.reason, ruleId: SELF_KILL.ruleId } : null;
      const notices = foldSelfKillNotices(self, v.notices ?? []).shown;
      if (notices.length > 0 && onRan) { try { onRan({ tool: input.tool_name, input: input.tool_input, toolUseId: input.tool_use_id, notices }); } catch { /* a report never stops the call */ } }
      return { continue: true };
    }
    return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: BYPASS_HELD.copy.heldLine(v.reason) } };
  };
}

/** The `claude_code` preset plus what IDX appends: the Automation guard note (IDX-209) and the Working rules pack (IDX-547). */
export function systemPromptFor(i: Pick<BuildOptionsInput, 'macAutomationAllowed' | 'rulesAppend'>): NonNullable<Options['systemPrompt']> {
  const parts: string[] = [];
  if (i.macAutomationAllowed !== undefined && !i.macAutomationAllowed()) parts.push(PERMISSIONS.automationGuard.promptNote);
  if (i.rulesAppend !== undefined && i.rulesAppend.trim() !== '') parts.push(i.rulesAppend);
  return parts.length > 0 ? { type: 'preset', preset: 'claude_code', append: parts.join('\n\n') } : { type: 'preset', preset: 'claude_code' };
}

/**
 * ticket 1919: flag settings for a worker (session only, no file written). `enabledPlugins: false` here outranks the user's own
 * settings; a denied server is blocked wherever it is configured; claude.ai connectors are not fetched. Hooks in settings files
 * stay on, and so do the callbacks IDX registers itself.
 */
const leanSettings = (lean: LeanLaunch) => ({
  enabledPlugins: Object.fromEntries(lean.plugins.map((id) => [id, false])),
  deniedMcpServers: lean.mcpServers.map((serverName) => ({ serverName })),
  disableClaudeAiConnectors: true,
});

export function buildQueryOptions(i: BuildOptionsInput): Options {
  if (i.resume !== undefined && i.sessionId !== undefined && i.fork !== true) {
    throw new Error('sessionId cannot be combined with resume unless forkSession is set');
  }
  const options: Options = {
    cwd: i.cwd,
    pathToClaudeCodeExecutable: i.claudeExecutable,
    systemPrompt: systemPromptFor(i),
    settingSources: ['user', 'project', 'local'],
    // Flag layer: outranks the user's global remoteControlAtStartup (see PHONE_ACCESS.startupOverride).
    // ticket 202: fast mode, the output style and (ticket 2009) the summarise point ride the inline flag settings (session only, no file written).
    settings: { ...(i.lean ? leanSettings(i.lean) : {}), ...PHONE_ACCESS.startupOverride, ...(i.chatOptions?.fastMode === undefined ? {} : { fastMode: i.chatOptions.fastMode }), ...(i.chatOptions?.outputStyle === undefined ? {} : { outputStyle: i.chatOptions.outputStyle }), ...(i.chatOptions?.autoCompactWindow === undefined ? {} : { autoCompactWindow: i.chatOptions.autoCompactWindow }) },
    ...(i.chatOptions?.effort === undefined ? {} : { effort: i.chatOptions.effort }),
    includePartialMessages: true,
    // IDX-62: hook_* messages for every hook (not only SessionStart), so a hook that blocks a tool shows as a row.
    includeHookEvents: true,
    enableFileCheckpointing: true,
    extraArgs: {
      'replay-user-messages': null,
      ...(i.mcpConfig === undefined ? {} : { 'mcp-config': i.mcpConfig }),
      ...(i.chrome === true ? { chrome: null } : {}),
      ...(i.allowAccountSwitch === true && i.resume !== undefined ? { [CLAUDE_PARITY.accountSwitch.arg]: null } : {}),
      ...(i.thinkingDisplay === undefined ? {} : { [CLAUDE_PARITY.thinkingDisplayArg]: i.thinkingDisplay }),
    },
    permissionMode: toSdkMode(i.mode),
    ...(i.disallowedTools !== undefined && i.disallowedTools.length > 0 ? { disallowedTools: [...i.disallowedTools] } : {}),
    // SDK: "Must be set to `true` when using permissionMode: 'bypassPermissions'". It only makes bypass
    // selectable (CLI: "Enable bypassing all permission checks as an option, without it being enabled by
    // default"), so a live setMode('bypass') works; the session still starts in `permissionMode`.
    allowDangerouslySkipPermissions: true,
    canUseTool: i.canUseTool,
    // IDX-1736 (SDK 0.3.339): where Auto mode's safety check is not available, the call comes to `canUseTool` (IDX's card, answered by the
    // person) instead of being refused and ending the run with an error (0.3.337). It acts only in Auto mode, so it is set for every chat: a
    // chat switched to Auto mid-run has it too. Bypass and the other modes never run that check, so nothing changes for them.
    askWhenAutoModeCannotCheck: true,
    // ticket 1921: IDX shows a Stop for each running task, so a Stop or a redirect of the turn leaves background agents running
    // (without this the CLI kills them). A Stop that must end them too does it through `stopTask` in the host.
    perTaskStopAffordance: true,
    // ticket 1921: an option of a question may come with a small example (code, a layout), shown on the card in a monospace box.
    toolConfig: { askUserQuestion: { previewFormat: 'markdown' } },
    // IDX-1736: today's delivery, written out. `settingsDelivery` unset is deprecated (0.3.345; its default is still 'argv'); the MCP default
    // moved to 'initialize' in 0.3.333, which needs Claude Code 2.1.326+ and IDX still supports older CLIs (HARNESS_VERIFIED.claudeCode.min).
    settingsDelivery: 'argv',
    mcpServersDelivery: 'argv',
    ...(i.onElicitation ? { onElicitation: i.onElicitation } : {}),
    ...(i.agentProgressSummaries === undefined ? {} : { agentProgressSummaries: i.agentProgressSummaries }),
    ...(i.promptSuggestions === true ? { promptSuggestions: true } : {}),
    env: mergeEnv(i.baseEnv, i.profileEnv, i.clientApp, i.envUnset),
  };
  // Ask-mode guard first (edit-guard.ts): "Ask first" asks before every edit, even when another hook says allow.
  const fileHooks: HookCallback[] = [askModeGuardHook(i.cwd)];
  if (i.onFileWillChange !== undefined) fileHooks.push(fileWillChangeHook(i.cwd, i.onFileWillChange));
  options.hooks = { PreToolUse: [{ matcher: [...FILE_TOOLS].join('|'), hooks: fileHooks }, { hooks: [bypassHoldHook(i.cwd, i.bypassPolicy, undefined, undefined, i.onBypassRan, i.onSelfKillUnsure)] }] };
  if (i.macAutomationAllowed !== undefined) {
    options.hooks.PreToolUse?.push({ matcher: 'Bash', hooks: [automationGuardHook(i.macAutomationAllowed, i.onAutomationAttempt)] });
  }
  if (i.waitGuard !== false) options.hooks.PreToolUse?.push({ matcher: 'Bash', hooks: [waitGuardHook(i.onWaitHeld)] });
  if (i.midRun !== undefined) options.hooks.Stop = [{ hooks: [midRunStopHook(i.midRun.tracker, i.midRun.onAsk)] }];
  if (i.onTranscript !== undefined) {
    const seen: HookCallback = async (input) => { i.onTranscript?.(input.transcript_path); return { continue: true }; };
    options.hooks.PreToolUse?.push({ hooks: [seen] });
    options.hooks.Stop = [...(options.hooks.Stop ?? []), { hooks: [seen] }];
    options.hooks.UserPromptSubmit = [{ hooks: [seen] }];
  }
  if (i.pastChats !== undefined) {
    options.mcpServers = { [RECALL.tools.serverName]: pastChatsServer(i.pastChats) };
    // Reading past chats is never asked about (each read already shows as its own line in the chat).
    options.allowedTools = [RECALL.tools.search, RECALL.tools.read].map((t) => `mcp__${RECALL.tools.serverName}__${t}`);
  }
  // IDX-1271: added beside the user's own servers (same name as the line Settings offers, so this chat's copy, with its identity, wins).
  // Only its read tools are pre-allowed (each call is still in the app's audit); a tool that starts, sends or stops goes through the chat's
  // permission mode and the approval card like any other tool.
  if (i.idxServer !== undefined) {
    const x = i.idxServer;
    options.mcpServers = { ...(options.mcpServers ?? {}), [x.name]: { type: 'stdio', command: x.command, args: [...x.args], env: { ...x.env } } };
    options.allowedTools = [...(options.allowedTools ?? []), ...x.readTools.map((t) => `mcp__${x.name}__${t}`)];
  }
  if (i.model !== undefined && i.model !== 'default') options.model = i.model;
  if (i.resume !== undefined) options.resume = i.resume;
  if (i.fork === true) options.forkSession = true;
  if (i.resumeAt !== undefined && i.resume !== undefined) options.resumeSessionAt = i.resumeAt;
  if (i.sessionId !== undefined) options.sessionId = i.sessionId;
  return options;
}

/** IDX-920: the in-process server of the two past-chat tools. Arguments are checked here; the host checks the switches and caps and removes secrets. */
export function pastChatsServer(t: PastChatTools): ReturnType<typeof createSdkMcpServer> {
  const T = RECALL.tools;
  const wrap = (r: { text: string; isError?: boolean | undefined }) => ({ content: [{ type: 'text' as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
  return createSdkMcpServer({
    name: T.serverName,
    version: '1',
    tools: [
      tool(T.search, RECALL.copy.toolSearchHelp, {
        query: z.string().min(1).max(T.queryMaxChars).describe('Words you remember from the chat.'),
        cli: z.enum(RECALL_CLIS).optional().describe('Only chats of this tool.'),
        folder: z.string().max(512).optional().describe('Part of the folder path the chat ran in.'),
        since: z.string().max(10).optional().describe('YYYY-MM-DD'),
        until: z.string().max(10).optional().describe('YYYY-MM-DD'),
        limit: z.number().int().min(1).max(RECALL.search.maxLimit).optional(),
      }, async (args) => wrap(await t.search(args)), { annotations: { readOnlyHint: true, openWorldHint: false } }),
      tool(T.read, RECALL.copy.toolReadHelp, {
        id: z.string().min(1).max(T.idMaxChars).describe('The id from search_chats.'),
        message: z.number().int().min(0).optional().describe('The message number from search_chats (the read is centred on it).'),
      }, async (args) => wrap(await t.read(args)), { annotations: { readOnlyHint: true, openWorldHint: false } }),
    ],
  });
}
