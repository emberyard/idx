import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * IDX-69: terminal tabs and their recent scrollback survive a relaunch. One JSON file per terminal id in the data
 * folder (owner-only), written atomically (tmp + rename) so a crash mid-write never leaves a torn record.
 */

/** What the terminal ran when it was opened. Same shape as the protocol's TerminalLaunch; kept loose here. */
export type SavedLaunch = { type: string } & Record<string, unknown>

export interface SavedTerminal {
  v: 1
  id: string
  projectId: string
  /** The shell's last-known working directory (follows `cd`), else the folder it was opened in. */
  cwd: string
  /** Present when the tab was launched with a command (e.g. a chat handoff); never re-run automatically. */
  launch?: SavedLaunch | undefined
  savedAt: number
  /** Recent raw output, ANSI kept, bounded by lines (ScrollbackBuffer) and bytes (maxBytes). */
  scrollback: string
}

export interface PersistLimits {
  /** Per-terminal scrollback cap, in UTF-16 code units (≈ bytes for ASCII output). */
  maxChars: number
  maxAgeMs: number
  maxEntries: number
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/

/** Keeps the newest `maxChars`, cut at a line start so a restore never begins mid-escape-sequence when avoidable. */
export function trimScrollback(s: string, maxChars: number): string {
  if (s.length <= maxChars) return s
  const cut = s.length - maxChars
  const nl = s.indexOf('\n', cut)
  return nl === -1 || nl === s.length - 1 ? s.slice(cut) : s.slice(nl + 1)
}

export class TerminalStore {
  readonly #dir: string
  readonly #limits: PersistLimits
  readonly #mode: number

  constructor(dir: string, limits: PersistLimits, fileMode = 0o600) {
    this.#dir = dir
    this.#limits = limits
    this.#mode = fileMode
  }

  get dir(): string { return this.#dir }

  #path(id: string): string | null { return SAFE_ID.test(id) ? join(this.#dir, `${id}.json`) : null }

  save(rec: Omit<SavedTerminal, 'v'>): void {
    const p = this.#path(rec.id)
    if (!p) return
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 })
    const body: SavedTerminal = { v: 1, ...rec, scrollback: trimScrollback(rec.scrollback, this.#limits.maxChars) }
    const tmp = `${p}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(body), { mode: this.#mode })
    renameSync(tmp, p)
  }

  load(id: string, now = Date.now()): SavedTerminal | null {
    const p = this.#path(id)
    if (!p) return null
    try {
      const r = JSON.parse(readFileSync(p, 'utf8')) as Partial<SavedTerminal>
      if (r.v !== 1 || r.id !== id || typeof r.cwd !== 'string' || typeof r.savedAt !== 'number' || typeof r.scrollback !== 'string') return null
      if (now - r.savedAt > this.#limits.maxAgeMs) { this.delete(id); return null }
      return r as SavedTerminal
    } catch {
      return null
    }
  }

  delete(id: string): void {
    const p = this.#path(id)
    if (p) rmSync(p, { force: true })
  }

  /** Startup sweep: drops records past maxAge, then all but the newest maxEntries, and stray temp files. Returns ids removed. */
  prune(now = Date.now()): string[] {
    let names: string[]
    try { names = readdirSync(this.#dir) } catch { return [] }
    const removed: string[] = []
    const live: Array<{ id: string; at: number }> = []
    for (const n of names) {
      const full = join(this.#dir, n)
      if (n.endsWith('.tmp')) { rmSync(full, { force: true }); continue }
      if (!n.endsWith('.json')) continue
      const id = n.slice(0, -5)
      let at: number
      try { at = statSync(full).mtimeMs } catch { continue }
      if (now - at > this.#limits.maxAgeMs) { rmSync(full, { force: true }); removed.push(id) } else live.push({ id, at })
    }
    live.sort((a, b) => b.at - a.at)
    for (const { id } of live.slice(this.#limits.maxEntries)) { this.delete(id); removed.push(id) }
    return removed
  }
}

// ---------- restore rendering ----------

const ESC = '\x1b'
/**
 * Everything a restore must not replay: cursor movement, erase, scroll regions, mode switches (alternate screen,
 * bracketed paste, mouse), OSC (titles, hyperlinks, clipboard!), DCS/APC/PM/SOS strings and lone ESC sequences.
 * Only SGR (colours / styles) survives, so old output renders as plain coloured lines above the new shell.
 */
// eslint-disable-next-line no-control-regex
const SEQ = /\x1b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|\u009d[\s\S]*?(?:\x07|\u009c|\x1b\\|$)|[\u0090\u0098\u009e\u009f][\s\S]*?(?:\u009c|\x1b\\|$)|\x1b\][\s\S]*?(?:\x07|\x1b\\|$)|\x1b[PX^_][\s\S]*?(?:\x1b\\|$)|\x1b[ -/]*[0-~]?/g
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x07\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f-\u009f]/g

/** Old output as safe, dimmed text: only SGR kept, re-dimmed after each one (a `22m`/`0m` would undo the dim). */
export function renderRestored(raw: string): string {
  const body = raw.replace(SEQ, (m) => (/^\x1b\[[0-9;:]*m$/.test(m) ? `${m}${ESC}[2m` : '')).replace(CTRL, '')
  // Lines whose CR-overwrites (progress bars) would garble: keep only the text after the last bare CR of each line.
  const lines = body.split('\n').map((l) => {
    const t = l.replace(/\r+$/, '') // zsh echoes a typed command line as `…\r\r\n`
    const i = t.lastIndexOf('\r')
    return i === -1 ? t : t.slice(i + 1)
  })
  const blank = (l: string) => l.replace(/\x1b\[[0-9;:]*m/g, '').trim() === ''
  while (lines.length > 0 && blank(lines.at(-1)!)) lines.pop()
  while (lines.length > 0 && blank(lines[0]!)) lines.shift()
  if (lines.length === 0) return ''
  return `${ESC}[0m${ESC}[2m${lines.join('\r\n')}${ESC}[0m\r\n`
}

/** The calm divider between restored output and the fresh shell. */
export function restoreDivider(savedAt: number, now = Date.now()): string {
  const d = new Date(savedAt)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const when = sameDay ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`
  return `${ESC}[0m${ESC}[2m── Restored from ${when} · new shell below ──${ESC}[0m\r\n`
}

// ---------- secrets ----------

/**
 * Heuristic (documented in the spec, §7 Terminal restore): the terminal is at a password prompt when the text after the
 * last newline (ANSI stripped) ends like a credential prompt: "Password:", "[sudo] password for x:", "user@host's
 * password:", "Enter passphrase for key '…':", "PIN:", "token:", "secret:", "Enter code:", "2FA:". The keyword
 * must not be part of a path (`~/passwords>` is a shell prompt) and the line must end in `:` or `?`. While it is, scrollback is not persisted.
 * The host also asks the tty itself (echo off + canonical mode = getpass), which catches custom `read -s` prompts.
 */
// The keyword must not be part of a path (`~/passwords:`), and only `:` / `?` end a prompt (`>` ends shell prompts).
const PROMPT = /(?<![/~\w-])(pass(word|phrase|code)?|passwd|contrase[nñ]a|pin|token|secret|otp|2fa|code|api[ _-]?key)\b[^\n]{0,80}[:?]\s*$/i
export function looksLikePasswordPrompt(tail: string): boolean {
  const last = tail.slice(tail.lastIndexOf('\n') + 1).replace(SEQ, '').replace(/\r/g, '')
  return last.length > 0 && last.length < 200 && PROMPT.test(last)
}

/** `stty -a` output → getpass-style state: echo off while the line discipline is still canonical (vim/TUIs are -icanon). */
export function sttyIsSecretInput(stty: string): boolean {
  const words = stty.split(/\s+/)
  return words.includes('-echo') && words.includes('icanon')
}
