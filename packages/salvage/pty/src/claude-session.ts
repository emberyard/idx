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
  const floor = o.startedAt - o.startSkewMs
  let best: { file: string; sessionId: string; startedAt: number } | null = null
  for (const file of files) {
    if (o.claimed.has(file)) continue
    // Claim before the read. Two polls in one turn otherwise both pass the check and return the same file.
    o.claimed.add(file)
    try {
      const s = JSON.parse(await readFile(join(o.sessionsDir, file), 'utf8')) as { sessionId?: unknown; cwd?: unknown; startedAt?: unknown }
      const started = typeof s.startedAt === 'number' ? s.startedAt : NaN
      if (typeof s.sessionId !== 'string' || s.cwd !== o.cwd || !(started >= floor)) { o.claimed.delete(file); continue }
      const closer = best === null
        || Math.abs(started - o.startedAt) < Math.abs(best.startedAt - o.startedAt)
        || (Math.abs(started - o.startedAt) === Math.abs(best.startedAt - o.startedAt) && started >= o.startedAt && best.startedAt < o.startedAt)
      if (!closer) { o.claimed.delete(file); continue }
      if (best) o.claimed.delete(best.file)
      best = { file, sessionId: s.sessionId, startedAt: started }
    } catch {
      // half-written file: next tick will see it complete, so it must not stay claimed
      o.claimed.delete(file)
    }
  }
  return best ? { file: best.file, sessionId: best.sessionId } : null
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
    if (cancelled) { if (hit) o.claimed.delete(hit.file); return }
    if (hit) { settle(hit.sessionId); return }
    if (attempts >= o.maxAttempts) { settle(null); return }
    timer = setTimeout(() => void tick(), o.intervalMs)
  }
  timer = setTimeout(() => void tick(), o.initialDelayMs)
  return { result, cancel: () => { cancelled = true; clearTimeout(timer); settle(null) } }
}
