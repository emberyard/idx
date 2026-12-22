const SAFE_ID = /^[A-Za-z0-9-]+$/

export interface ClaudeLaunchOptions {
  resumeId?: string | undefined
  /** IDX-115: start a new conversation under this id (`--session-id`); ignored with `resumeId`. */
  sessionId?: string | undefined
  remoteControl?: boolean | undefined
  /** IDX-116: `--settings <file>` (IDX's hooks; merged with the user's settings by Claude Code). */
  settingsPath?: string | undefined
  /** ticket 1865: `--allow-account-switch` (the person moved the chat; only for a CLI that has the flag, and only with `resumeId`). */
  allowAccountSwitch?: boolean | undefined
  /** ticket 169: `--permission-mode <value>` (claude --help: acceptEdits, auto, bypassPermissions, manual, dontAsk, plan). */
  permissionMode?: string | undefined
  /** IDX-330: `--model <alias or id>` (a fresh chat only; a resumed conversation keeps its own). */
  model?: string | undefined
  /** IDX-330: `--effort <level>` (low, medium, high, xhigh, max). */
  effort?: string | undefined
  /** IDX-287: `--mcp-config <file>` (the user's MCP servers shared into an added account). */
  mcpConfig?: string | undefined
  /** IDX-1566: `--chrome` (Claude in Chrome). Absent or false = the flag is not added. */
  chrome?: boolean | undefined
  /** Variables for this one launch, as `NAME=value` in front of the command. Names are plain identifiers; values are quoted. */
  env?: Readonly<Record<string, string>> | undefined
}

/**
 * `command claude`, NOT bare `claude`: Rahul's ~/.zshrc aliases `claude` with an env
 * assignment that zsh would expand last, silently overriding profile env (Yantra manager.ts).
 * Profile env is applied to the PTY env, not inlined here.
 */
export function buildClaudeLaunchCommand(o: ClaudeLaunchOptions = {}): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(o.env ?? {})) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(k)) throw new Error(`unsafe variable name: ${k}`)
    parts.push(`${k}=${shellQuote(v)}`)
  }
  parts.push('command', 'claude')
  if (o.settingsPath !== undefined) parts.push('--settings', shellQuote(o.settingsPath))
  if (o.resumeId !== undefined) {
    if (!SAFE_ID.test(o.resumeId)) throw new Error(`unsafe session id: ${o.resumeId}`)
    parts.push('--resume', o.resumeId)
    if (o.allowAccountSwitch === true) parts.push('--allow-account-switch')
  } else if (o.sessionId !== undefined) {
    if (!SAFE_ID.test(o.sessionId)) throw new Error(`unsafe session id: ${o.sessionId}`)
    parts.push('--session-id', o.sessionId)
  }
  if (o.permissionMode !== undefined) {
    if (!SAFE_ID.test(o.permissionMode)) throw new Error(`unsafe permission mode: ${o.permissionMode}`)
    parts.push('--permission-mode', o.permissionMode)
  }
  if (o.model !== undefined) parts.push('--model', shellQuote(o.model))
  if (o.effort !== undefined) {
    if (!SAFE_ID.test(o.effort)) throw new Error(`unsafe effort: ${o.effort}`)
    parts.push('--effort', o.effort)
  }
  if (o.mcpConfig !== undefined) parts.push('--mcp-config', shellQuote(o.mcpConfig))
  if (o.chrome === true) parts.push('--chrome')
  if (o.remoteControl === true) parts.push('--remote-control')
  return parts.join(' ')
}

export function shellQuote(s: string): string {
  // Single quotes stop the shell parser. They do not stop the tty: a Ctrl-C or CR inside the quotes is still a key.
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, '')
  return `'${clean.replace(/'/g, `'\\''`)}'`
}

/** `exec` replaces the login shell, so the PTY exits with the CLI's exit code. */
export function buildExecLine(file: string, args: readonly string[]): string {
  return ['exec', 'command', shellQuote(file), ...args.map(shellQuote)].join(' ')
}
