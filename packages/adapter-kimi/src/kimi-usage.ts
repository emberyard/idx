import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import type { HarnessUsage } from '@idx/acp'

/** How much of the end of a session log is read for one turn (a long turn writes hundreds of lines; the usage lines are small). */
export const KIMI_WIRE_TAIL_BYTES = 1_500_000

/** One path segment. `path.join` treats an absolute segment, or `..`, as an escape from the sessions folder. */
const safeSegment = (id: string): boolean => id.length > 0 && id.length <= 256 && id !== '.' && id !== '..' && !isAbsolute(id) && !id.includes('/') && !id.includes('\\') && !id.includes('\0')

/** Kimi's data folder: `KIMI_CODE_HOME` when set (kimi's own `custom-theme` help names it), else `~/.kimi-code`. */
export const kimiHome = (env: Readonly<Record<string, string | undefined>> = process.env): string => env.KIMI_CODE_HOME?.trim() || join(homedir(), '.kimi-code')

/** `<home>/sessions/wd_<folder>_<hash>/<session id>/agents/main/wire.jsonl`, found by the session id (the folder name hashes the project path). */
export async function findKimiWire(sessionId: string, home: string): Promise<string | undefined> {
  if (!safeSegment(sessionId)) return undefined
  const root = join(home, 'sessions')
  const dirs = await readdir(root).catch(() => [] as string[])
  for (const d of dirs) {
    if (!safeSegment(d)) continue
    const f = join(root, d, sessionId, 'agents', 'main', 'wire.jsonl')
    const rel = relative(root, f)
    if (rel.startsWith('..') || isAbsolute(rel)) continue
    if (await stat(f).then(() => true, () => false)) return f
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
  const prompts: number[] = []
  const rows: Array<{ time: number; usage: WireUsage }> = []
  for (const line of text.split('\n')) {
    if (line.startsWith('{"type":"turn.prompt"')) {
      try {
        const p = JSON.parse(line) as { time?: unknown }
        if (typeof p.time === 'number') prompts.push(p.time)
      } catch { /* skip */ }
      continue
    }
    if (!line.startsWith('{"type":"usage.record"')) continue
    let r: { time?: number; usage?: WireUsage }
    try { r = JSON.parse(line) as typeof r } catch { continue }
    if (typeof r.time === 'number' && r.usage) rows.push({ time: r.time, usage: r.usage })
  }
  // The next `turn.prompt` closes this turn. A prompt a few ms after startedAt is THIS turn, not the end of it.
  const inSlack = prompts.filter((t) => t >= i.startedAt - 1000 && t <= i.startedAt + 1000)
  const open = inSlack.length > 0 ? inSlack[inSlack.length - 1] : undefined
  const later = prompts.filter((t) => t >= i.startedAt - 1000)
  const end = (open !== undefined ? later.find((t) => t > open) : undefined) ?? later.find((t) => t > i.startedAt + 1000) ?? Infinity
  let input = 0, output = 0, cacheRead = 0, calls = 0, last = 0
  for (const r of rows) {
    if (r.time < i.startedAt - 1000 || r.time >= end) continue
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
    const start = Math.max(0, size - KIMI_WIRE_TAIL_BYTES)
    const from = start > 0 ? start - 1 : 0
    const buf = Buffer.alloc(size - from)
    const { bytesRead } = await fh.read(buf, 0, buf.length, from)
    const s = buf.subarray(0, bytesRead).toString('utf8')
    if (from === 0) return s
    const firstNl = s.indexOf('\n')
    // The byte before the window was already a newline: the first line is complete and must be kept.
    if (firstNl === 0) return s.slice(1)
    return firstNl === -1 ? '' : s.slice(firstNl + 1)
  } finally { await fh.close() }
}

/** A model's context window from Kimi's `config.toml` (`[models."provider/model"]` then `max_context_size = N`); undefined when not listed. */
export async function kimiContextWindow(model: string | undefined, home: string = kimiHome()): Promise<number | undefined> {
  if (!model || /[\r\n[\]]/.test(model)) return undefined
  const toml = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '')
  const head = `[models."${model}"]`
  const over = `[models."${model}".overrides]`
  const lines = toml.split(/\n/)
  const at = lines.findIndex((l) => l.trim() === head)
  if (at < 0) return undefined
  const body: string[] = []
  for (let i = at + 1; i < lines.length; i++) {
    const t = lines[i]!.trim()
    if (t.startsWith('[') && t.endsWith(']')) {
      if (t === over) continue
      break
    }
    body.push(lines[i]!)
  }
  const found = [...body.join('\n').matchAll(/^\s*max_context_size\s*=\s*(\d(?:_?\d)*)/gm)]
  const raw = found.at(-1)?.[1]
  if (!raw) return undefined
  const n = Number(raw.replace(/_/g, ''))
  return Number.isSafeInteger(n) ? n : undefined
}
