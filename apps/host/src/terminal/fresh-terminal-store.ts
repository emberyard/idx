import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CURSOR_CLI, GROK_CLI, TERMINAL_START } from '@idx/protocol/config'

/**
 * ticket 476: read-only looks at the NAMES of the folders Grok and Cursor keep their conversations in, so a chat that started as the
 * CLI's own terminal UI can be reopened with `--resume`. Contents are never opened, nothing is written, no credentials are touched.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const names = (dir: string): string[] => {
  try { return readdirSync(dir); } catch { return []; }
}

/** `$GROK_HOME` or `~/.grok`, then `sessions/<encoded cwd>/<id>`: true when any cwd folder holds that id. */
export function grokSessionExists(id: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const root = join(env[GROK_CLI.homeEnv] || join(homedir(), GROK_CLI.homeDir), TERMINAL_START.grokSessionsDir)
  return names(root).some((cwdDir) => names(join(root, cwdDir)).includes(id))
}

/** The chat ids Cursor holds for a project folder: `<config>/chats/<md5 of cwd>/<id>`. */
export function cursorChatIds(cwd: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const root = join(env[TERMINAL_START.cursorHomeEnv] || join(homedir(), TERMINAL_START.cursorHomeDir), TERMINAL_START.cursorChatsDir)
  return names(join(root, createHash('md5').update(cwd).digest('hex'))).filter((n) => UUID.test(n))
}

/**
 * Watches for the one chat id Cursor creates after `before`. Resolves with it, or undefined when none or more than one appeared by
 * the deadline (two new ids means another Cursor started in the same folder: guessing could resume the wrong conversation).
 */
export async function waitForNewCursorChat(cwd: string, before: readonly string[], opts: { stillWanted: () => boolean; env?: NodeJS.ProcessEnv; pollMs?: number; giveUpMs?: number; sleep?: (ms: number) => Promise<void> }): Promise<string | undefined> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const pollMs = opts.pollMs ?? TERMINAL_START.idPollMs
  const known = new Set(before)
  const giveUp = opts.giveUpMs ?? TERMINAL_START.idGiveUpMs
  // Sleep before the first look (the caller marks the chat as held only after this call starts), and stop at the deadline.
  let waited = 0
  while (waited < giveUp) {
    const step = Math.min(pollMs, giveUp - waited)
    await sleep(step)
    waited += step
    if (!opts.stillWanted()) return undefined
    const fresh = cursorChatIds(cwd, opts.env).filter((n) => !known.has(n))
    if (fresh.length === 1) return fresh[0]
    if (fresh.length > 1) return undefined
  }
  return undefined
}

export const cursorBinaryName = (): string => CURSOR_CLI.binaryNames[0]!
