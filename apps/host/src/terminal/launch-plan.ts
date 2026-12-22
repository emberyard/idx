import { AGY_MODE, GEMINI_MODE } from '@idx/adapter-gemini'
import { CLAUDE_TERMINAL_MODE, CODE_MODE, CODEX_CLI, CURSOR_CLI, GROK_CLI, KIMI_CLI, OPENCODE_CLI, TERMINAL_START } from '@idx/protocol/config'
import { buildClaudeLaunchCommand, buildExecLine, shellQuote } from '@idx/salvage-pty'
import type { TerminalOpenParams } from '@idx/protocol'
import type { HandoffTarget } from '../sessions/session-service.js'

export type { HandoffTarget }
export interface LaunchPlan { cwd: string; profileId: string | undefined; launchLine: string | undefined; captureClaude: boolean; /** IDX-1540: the Claude line sets Code Mode (a new tab remembers it in its launch). */ codeMode?: boolean }
export interface LaunchDeps {
  /** IDX-77: `terminalId` = the tab that will hold the chat (Return to chat / closing it unlocks the chat). */
  pauseChatForHandoff(sessionId: string, terminalId?: string): Promise<HandoffTarget>
  /**
   * IDX-68: an account's CLI sign-in. `assign` holds only non-secret vars (config folders, flags) and `unset` the
   * inherited ones that would outrank the account; both are also put on the command line, so a login shell's rc
   * files cannot change which account signs in. Secrets never go on a command line.
   */
  accountLogin?: ((accountId: string, logout?: boolean) => Promise<{ file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[]; cwd?: string | undefined }>) | undefined
  /** IDX-116: the hooks settings file for `claude --settings` (null/absent = claude runs without IDX hooks). */
  claudeSettings?: (() => string | null) | undefined
  /** IDX-287: the shared MCP servers file of an account (Share my setup), for `claude --mcp-config`. */
  claudeMcpConfig?: ((profileId: string | undefined) => Promise<string | undefined>) | undefined
  /** IDX-1566: the Claude in Chrome setting, read at each launch (Off or absent = no `--chrome`). */
  claudeChrome?: (() => boolean) | undefined
  /** IDX-1540: the Labs switch for Code Mode, read at each launch (Off = new starts do not set it). */
  codeMode?: ((projectId: string) => boolean) | undefined
}

const codeModeEnv = (on: boolean): { env?: Record<string, string> } => (on ? { env: { [CODE_MODE.envVar]: CODE_MODE.envValue } } : {})

/**
 * IDX-68: a CLI typed into a login shell would see whatever the user's rc files export (e.g. an ANTHROPIC_API_KEY that
 * outranks a subscription account). An account's terminal launch therefore runs the CLI under env(1): its removed vars
 * and its non-secret vars on the command line; secrets stay in the PTY env only. Lines that are not `exec command …`
 * (or no account change) pass through.
 */
export function withAccountEnv(line: string, unset: readonly string[], assign: Record<string, string>): string {
  // IDX-1667: a Claude line (`[NAME='v' ]command claude …`) is typed into the login shell, whose rc files run after the PTY env was set and
  // can re-export CLAUDE_CONFIG_DIR. The account's own vars go in front of the command (and removed ones are unset first), so the CLI
  // always signs in as the chat's account and writes its transcript under that account's folder.
  if (/^(?:[A-Z][A-Z0-9_]*='[^']*' )*command claude(?: |$)/.test(line)) {
    const sets = Object.entries(assign).filter(([k]) => /^[A-Z][A-Z0-9_]*$/.test(k)).map(([k, v]) => `${k}=${shellQuote(v)} `).join('')
    const drops = unset.filter((k) => /^[A-Z][A-Z0-9_]*$/.test(k))
    return `${drops.length > 0 ? `unset ${drops.join(' ')}; ` : ''}${sets}${line}`
  }
  const prefix = 'exec command '
  if (!line.startsWith(prefix) || line.startsWith(`${prefix}${shellQuote('/usr/bin/env')}`)) return line
  const flags = [...unset.flatMap((k) => ['-u', k]), ...Object.entries(assign).map(([k, v]) => `${k}=${v}`)]
  if (flags.length === 0) return line
  return `${prefix}${['/usr/bin/env', ...flags].map(shellQuote).join(' ')} ${line.slice(prefix.length)}`
}

/** `exec command /usr/bin/env -u A K=V file args…` (env(1): -u removes, K=V sets, then runs the command). */
export function accountLoginLine(l: { file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[] }): string {
  return buildExecLine('/usr/bin/env', [...l.unset.flatMap((k) => ['-u', k]), ...Object.entries(l.assign).map(([k, v]) => `${k}=${v}`), l.file, ...l.args])
}

/**
 * ticket 476: the arguments of a Grok or Cursor terminal chat. Resuming a stored conversation: `--resume <id>` (IDX-468) with the chat's
 * mode. A fresh one: Grok `--session-id <id>` plus `-m <model>` and `--reasoning-effort <level>` when the chat chose them (ticket 499; `grok --help` 1.0.67) (IDX picked the id); Cursor `--model <included model>` and no id (Cursor picks it; the host
 * reads it from the chats folder's names afterwards). Cursor's fresh modes come from TERMINAL_START (Plan, and Bypass only when chosen);
 * nothing here ever adds --always-approve or --force on its own.
 */
export function grokOrCursorArgs(t: Pick<HandoffTarget, 'kind' | 'providerSessionId' | 'fresh' | 'permissionMode' | 'cursorModel' | 'model' | 'effort'>): string[] {
  const grok = t.kind === 'grok'
  const mode = t.permissionMode
  if (t.fresh) {
    if (grok) return [TERMINAL_START.grokSessionFlag, t.providerSessionId, ...(t.model ? [GROK_CLI.terminalFlags.model, t.model] : []), ...(t.effort ? [GROK_CLI.terminalFlags.effort, t.effort] : []), ...(mode ? GROK_CLI.terminalModes[mode] : [])]
    return [...(t.cursorModel ? [TERMINAL_START.cursorModelFlag, t.cursorModel] : []), ...(mode ? TERMINAL_START.cursorModes[mode] : [])]
  }
  // A Cursor chat that started in the terminal keeps starting on its included model and in its own flags (Plan; Bypass only if chosen).
  const model = !grok && t.cursorModel ? [TERMINAL_START.cursorModelFlag, t.cursorModel] : []
  // IDX-916: a Bypass Cursor chat resumed in the terminal keeps --force (CURSOR_CLI.modes.bypass has no flag: the chat view answers itself).
  const modeArgs = mode ? [...(grok ? GROK_CLI.terminalModes[mode] : t.cursorModel || mode === 'bypass' ? TERMINAL_START.cursorModes[mode] : CURSOR_CLI.modes[mode].args ?? [])] : []
  return [grok ? GROK_CLI.resumeFlag : CURSOR_CLI.resumeFlag, t.providerSessionId, ...model, ...modeArgs]
}

const chromeFlag = (deps: Pick<LaunchDeps, 'claudeChrome'>): { chrome?: true } => (deps.claudeChrome?.() === true ? { chrome: true } : {})

const mcp = (path: string | undefined): { mcpConfig?: string } => (path === undefined ? {} : { mcpConfig: path })

export async function planLaunch(p: TerminalOpenParams, deps: LaunchDeps, terminalId: string | undefined = p.terminalId): Promise<LaunchPlan> {
  const launch = p.launch ?? { type: 'shell' as const }
  const settingsPath = deps.claudeSettings?.() ?? undefined
  switch (launch.type) {
    case 'shell':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: undefined, captureClaude: false }
    case 'claude': {
      // IDX-1540: a conversation that began in Code Mode keeps it on resume whatever the switch says; a new one gets it only with the switch on.
      const codeMode = launch.codeMode === true || (launch.resumeId === undefined && deps.codeMode?.(p.projectId) === true)
      return {
        cwd: p.cwd, profileId: p.profileId,
        launchLine: buildClaudeLaunchCommand({ resumeId: launch.resumeId, remoteControl: launch.remoteControl, settingsPath, ...codeModeEnv(codeMode), ...chromeFlag(deps), ...mcp(await deps.claudeMcpConfig?.(p.profileId)) }),
        captureClaude: launch.resumeId === undefined,
        codeMode,
      }
    }
    case 'claude-handoff': {
      // One-writer rule (spec §6): the chat driver is paused before the terminal resumes the session.
      const t = await deps.pauseChatForHandoff(launch.sessionId, terminalId)
      // IDX-468: Grok and Cursor chats resume in their own CLI (`grok --resume <id>`, `cursor-agent --resume <chat id>`) on the same session.
      if (t.kind === 'grok' || t.kind === 'cursor') {
        const grok = t.kind === 'grok'
        const args = grokOrCursorArgs(t)
        const bin = t.cliPath ?? (grok ? GROK_CLI.binaryName : CURSOR_CLI.binaryNames[0]!)
        // The same switches the chat's own process runs with (telemetry off, lean by default) go in front, like an account's env.
        const env = Object.entries(t.env ?? {}).map(([k, v]) => `${k}=${v}`)
        const line = env.length > 0 ? buildExecLine('/usr/bin/env', [...env, bin, ...args]) : buildExecLine(bin, args)
        return { cwd: t.cwd, profileId: t.profileId ?? p.profileId, launchLine: line, captureClaude: false }
      }
      // IDX-1167: a Codex chat resumes in Codex's own terminal (`codex resume <thread id>`); the chat's app-server was stopped first (one writer).
      if (t.kind === 'codex') {
        return { cwd: t.cwd, profileId: t.profileId ?? p.profileId, launchLine: buildExecLine(t.cliPath ?? CODEX_CLI.binaryNames[0]!, [...CODEX_CLI.resumeArgs(t.providerSessionId)]), captureClaude: false }
      }
      if (t.kind === 'opencode' || t.kind === 'kimi') {
        const spec = t.kind === 'opencode' ? OPENCODE_CLI : KIMI_CLI
        const native = t.permissionMode ? spec.modes[t.permissionMode].native : undefined
        const modeArgs = t.kind === 'opencode' && native ? ['--agent', native] : t.kind === 'kimi' && t.permissionMode === 'plan' ? [KIMI_CLI.planFlag] : t.kind === 'kimi' && t.permissionMode === 'auto' ? [KIMI_CLI.autoFlag] : []
        const bin = t.cliPath ?? spec.binaryNames[0]!
        return { cwd: t.cwd, profileId: t.profileId ?? p.profileId, launchLine: buildExecLine(bin, [spec.resumeFlag, t.providerSessionId, ...modeArgs]), captureClaude: false }
      }
      if (t.kind === 'gemini') {
        // `gemini:<uuid>` → gemini --resume; an Antigravity chat (`agy:<uuid>`) → agy --conversation.
        const m = /^(gemini|agy):(.+)$/.exec(t.providerSessionId)
        const [bin, flag] = m?.[1] === 'agy' ? ['agy', '--conversation'] : ['gemini', '--resume']
        // IDX-77: the resolved binary of the chat when known (same install = same session store).
        // ticket 169: the chat's mode as the CLI's own flags (Gemini --approval-mode; agy --mode / --dangerously-skip-permissions).
        const modeArgs = t.permissionMode ? (m?.[1] === 'agy' ? AGY_MODE : GEMINI_MODE)[t.permissionMode].args : []
        return { cwd: t.cwd, profileId: t.profileId ?? p.profileId, launchLine: buildExecLine(t.cliPath ?? bin, [flag, m?.[2] ?? t.providerSessionId, ...modeArgs]), captureClaude: false }
      }
      return {
        cwd: t.cwd, profileId: t.profileId ?? p.profileId,
        // IDX-115: a chat with nothing said yet starts its conversation under the id IDX picked.
        launchLine: buildClaudeLaunchCommand({ ...(t.fresh ? { sessionId: t.providerSessionId } : { resumeId: t.providerSessionId }), remoteControl: launch.remoteControl, settingsPath, ...(t.permissionMode ? { permissionMode: CLAUDE_TERMINAL_MODE[t.permissionMode] } : {}), ...(t.model ? { model: t.model } : {}), ...(t.fresh && t.effort ? { effort: t.effort } : {}), ...(t.allowAccountSwitch ? { allowAccountSwitch: true } : {}), ...codeModeEnv(t.codeMode === true), ...chromeFlag(deps), ...mcp(await deps.claudeMcpConfig?.(t.profileId ?? p.profileId)) }),
        captureClaude: false,
      }
    }
    case 'command':
      return { cwd: p.cwd, profileId: p.profileId, launchLine: buildExecLine(launch.file, launch.args), captureClaude: false }
    case 'account-login': {
      if (!deps.accountLogin) throw new Error('Account sign-in is not available in this host')
      const l = await deps.accountLogin(launch.accountId, launch.logout === true)
      // IDX-274: the CLI's own sign-in runs in the account's folder (or home), not in a project folder.
      return { cwd: l.cwd ?? p.cwd, profileId: launch.accountId, launchLine: accountLoginLine(l), captureClaude: false }
    }
  }
}
