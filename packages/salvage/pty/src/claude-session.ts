import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface ClaudeSessionMatch {
  sessionsDir: string
  cwd: string
  startedAt: number
  startSkewMs: number
  claimed: Set<string>
}

/**
 * ~/.claude/sessions/<pid>.json → { sessionId, cwd, startedAt(ms) } (Claude Code 2.1.x).
 * TODO: Claude Code 2.1.295 also accepts `--session-id <uuid>`, so IDX-launched terminals could pre-assign
 * the id; polling is kept because it also catches a `claude` the user starts by hand in the shell.
 */
export async function findClaudeSession(o: ClaudeSessionMatch): Promise<{ file: string; sessionId: string } | null> {
  let files: string[]
  try { files = (await readdir(o.sessionsDir)).filter((f) => f.endsWith('.json')).sort() } catch { return null }
  for (const file of files) {
    if (o.claimed.has(file)) continue
    try {
      const s = JSON.parse(await readFile(join(o.sessionsDir, file), 'utf8')) as { sessionId?: unknown; cwd?: unknown; startedAt?: unknown }
      if (typeof s.sessionId === 'string' && s.cwd === o.cwd && typeof s.startedAt === 'number' && s.startedAt > o.startedAt - o.startSkewMs) {
        return { file, sessionId: s.sessionId }
      }
    } catch {
      // half-written file: next tick will see it complete
    }
  }
  return null
}

export interface WatchClaudeSessionOptions extends ClaudeSessionMatch {
  initialDelayMs: number
  intervalMs: number
  maxAttempts: number
}

export interface SessionWatch { result: Promise<string | null>; cancel(): void }

export function watchClaudeSessionId(o: WatchClaudeSessionOptions): SessionWatch {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  let attempts = 0
  let settle: (v: string | null) => void = () => {}
  const result = new Promise<string | null>((r) => { settle = r })
  const tick = async (): Promise<void> => {
    if (cancelled) return
    attempts++
    const hit = await findClaudeSession(o)
    if (cancelled) return
    if (hit) { o.claimed.add(hit.file); settle(hit.sessionId); return }
    if (attempts >= o.maxAttempts) { settle(null); return }
    timer = setTimeout(() => void tick(), o.intervalMs)
  }
  timer = setTimeout(() => void tick(), o.initialDelayMs)
  return { result, cancel: () => { cancelled = true; clearTimeout(timer); settle(null) } }
}
