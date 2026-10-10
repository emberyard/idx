const SAFE_ID = /^[A-Za-z0-9-]+$/

export interface ClaudeLaunchOptions {
  resumeId?: string | undefined
  remoteControl?: boolean | undefined
}

/**
 * `command claude`, NOT bare `claude`: Rahul's ~/.zshrc aliases `claude` with an env
 * assignment that zsh would expand last, silently overriding profile env (Yantra manager.ts).
 * Profile env is applied to the PTY env, not inlined here.
 */
export function buildClaudeLaunchCommand(o: ClaudeLaunchOptions = {}): string {
  const parts = ['command', 'claude']
  if (o.resumeId !== undefined) {
    if (!SAFE_ID.test(o.resumeId)) throw new Error(`unsafe session id: ${o.resumeId}`)
    parts.push('--resume', o.resumeId)
  }
  if (o.remoteControl === true) parts.push('--remote-control')
  return parts.join(' ')
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/** `exec` replaces the login shell, so the PTY exits with the CLI's exit code. */
export function buildExecLine(file: string, args: readonly string[]): string {
  return ['exec', 'command', shellQuote(file), ...args.map(shellQuote)].join(' ')
}
