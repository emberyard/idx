import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { HarnessUsage } from '@idx/acp'
import { isSafeId, isSafeSegment, joinInside } from '@idx/protocol/safe-path'

/** How much of the end of a session log is read for one turn (a long turn writes hundreds of lines; the usage lines are small). */
const TAIL_BYTES = 1_500_000

/** Kimi's data folder: `KIMI_CODE_HOME` when set (kimi's own `custom-theme` help names it), else `~/.kimi-code`. */
export const kimiHome = (env: Readonly<Record<string, string | undefined>> = process.env): string => env.KIMI_CODE_HOME?.trim() || join(homedir(), '.kimi-code')

/** `<home>/sessions/wd_<folder>_<hash>/<session id>/agents/main/wire.jsonl`, found by the session id (the folder name hashes the project path). */
export async function findKimiWire(sessionId: string, home: string): Promise<string | undefined> {
  // IDX-1366: the id becomes a folder name; `..`, a separator or an absolute id would reach a log outside the sessions folder.
  if (!isSafeId(sessionId)) return undefined
  const root = join(home, 'sessions')
  const dirs = await readdir(root).catch(() => [] as string[])
  for (const d of dirs) {
    const f = isSafeSegment(d) ? joinInside(root, d, sessionId, 'agents', 'main', 'wire.jsonl') : null
    if (f !== null && await stat(f).then(() => true, () => false)) return f
  }
  return undefined
}

interface WireUsage { inputOther?: number; output?: number; inputCacheRead?: number; inputCacheCreation?: number }

/**
 * Tokens of the turn that started at `startedAt` (ms), from the `usage.record` lines Kimi 0.20.1 writes to the session's wire log
 * (`{"type":"usage.record","model":...,"usage":{"inputOther","output","inputCacheRead","inputCacheCreation"},"usageScope":"turn","time":<ms>}`,
 * one per model call). ACP itself carries no usage. Read-only; undefined when the log, the lines or the session are missing.
 */
export async function readKimiTurnUsage(i: { sessionId: string; startedAt: number; home?: string | undefined; model?: string | undefined; contextWindow?: ((model: string | undefined) => Promise<number | undefined>) | undefined }): Promise<HarnessUsage | undefined> {
  const file = await findKimiWire(i.sessionId, i.home ?? kimiHome())
  if (!file) return undefined
  const text = await readTail(file)
  let input = 0, output = 0, cacheRead = 0, calls = 0, last = 0
  for (const line of text.split('\n')) {
    if (!line.startsWith('{"type":"usage.record"')) continue
    let r: { time?: number; usage?: WireUsage }
    try { r = JSON.parse(line) as typeof r } catch { continue }
    if (typeof r.time !== 'number' || r.time < i.startedAt - 1000 || !r.usage) continue
    const u = r.usage
    const fresh = (u.inputOther ?? 0) + (u.inputCacheCreation ?? 0)
    input += fresh; output += u.output ?? 0; cacheRead += u.inputCacheRead ?? 0; calls += 1
    last = fresh + (u.inputCacheRead ?? 0)
  }
  if (calls === 0) return undefined
  const windowTokens = await i.contextWindow?.(i.model)
  return {
    inputTokens: input + cacheRead, outputTokens: output, cacheReadTokens: cacheRead, contextTokens: last,
    ...(windowTokens !== undefined ? { contextWindow: windowTokens } : {}),
  }
}

async function readTail(file: string): Promise<string> {
  const fh = await open(file, 'r')
  try {
    const size = (await fh.stat()).size
    const start = Math.max(0, size - TAIL_BYTES)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    const s = buf.toString('utf8')
    return start > 0 ? s.slice(s.indexOf('\n') + 1) : s
  } finally { await fh.close() }
}

/** A model's context window from Kimi's `config.toml` (`[models."provider/model"]` then `max_context_size = N`); undefined when not listed. */
export async function kimiContextWindow(model: string | undefined, home: string = kimiHome()): Promise<number | undefined> {
  if (!model) return undefined
  const toml = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '')
  const head = `[models."${model}"]`
  const at = toml.indexOf(head)
  if (at < 0) return undefined
  const rest = toml.slice(at + head.length)
  const next = rest.search(/^\[/m)
  const m = /^\s*max_context_size\s*=\s*(\d+)/m.exec(next < 0 ? rest : rest.slice(0, next))
  return m ? Number(m[1]) : undefined
}
