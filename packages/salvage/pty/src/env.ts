import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The locale a PTY gets when none is set (IDX-115). */
export const DEFAULT_UTF8_LANG = 'en_US.UTF-8'

/** Ported from Yantra env-loader.ts: project .env → PTY env. */
export function loadEnvFile(dir: string): Record<string, string> {
  const file = join(dir, '.env')
  if (!existsSync(file)) return {}
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return {} }
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('export ')) line = line.slice('export '.length).trim()
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

export interface PtyEnvInput {
  base: NodeJS.ProcessEnv
  projectEnv: Record<string, string>
  profileEnv: Record<string, string>
  /** IDX-68: inherited variables the account removes (base and project .env), before its own apply. */
  unset?: readonly string[] | undefined
  projectPath: string
  terminalId: string
}

/** Precedence: base < project .env < profile < IDX vars. */
export function buildPtyEnv(i: PtyEnvInput): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(i.base)) if (v !== undefined) env[k] = v
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, i.projectEnv)
  for (const k of i.unset ?? []) delete env[k]
  Object.assign(env, i.profileEnv)
  // node-pty drops these only when it is handed process.env. A copied env skips that, so a project .env or a
  // tmux-launched app would put them back (ELECTRON_RUN_AS_NODE, a stale size, or an outer tmux session).
  for (const k of ['ELECTRON_RUN_AS_NODE', 'COLUMNS', 'LINES', 'TMUX', 'TMUX_PANE', 'STY', 'WINDOW', 'WINDOWID', 'TERMCAP']) delete env[k]
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  // A Dock-launched app has no locale: without one, zsh and TUIs (Claude Code) treat input as non-UTF-8 and mangle
  // anything beyond ASCII. Only filled in when nothing set it (IDX-115).
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = DEFAULT_UTF8_LANG
  env.IDX = '1'
  env.IDX_TERMINAL_ID = i.terminalId
  env.IDX_PROJECT_PATH = i.projectPath
  return env
}

export function resolveCwd(cwd: string, home: string, exists: (p: string) => boolean = existsSync): { cwd: string; missing: boolean } {
  return exists(cwd) ? { cwd, missing: false } : { cwd: home, missing: true }
}
