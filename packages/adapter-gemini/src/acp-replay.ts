import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { PassThrough, Writable } from 'node:stream'
import type { AcpProcess, AcpSpawn } from './acp-connection.js'

/**
 * Test support: replays a recorded `gemini --acp` exchange (fixtures/*.jsonl, one `{proc, dir, msg}` per line).
 * Each client message must match the next recorded `out` (method, or a response); the recorded `in` messages
 * that follow are then sent back with request ids rewritten to the ids the client actually used.
 */
export interface FixtureLine { proc: string; dir: 'in' | 'out'; msg: Record<string, unknown> }

export function loadFixture(url: URL): FixtureLine[] {
  return readFileSync(url, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as FixtureLine)
    .filter((l) => l.dir === 'in' || l.dir === 'out')
}

/**
 * The 0.63.0 recording was made by a client that sent its prompt while `session/load` was still replaying, so the replay sits
 * after that prompt in the file. The CLI streams the replay on its own right after the load; this puts the recorded replay (up to
 * and including its available_commands_update) back in front of the prompt, where a client that waits for it receives it.
 */
export function replayBeforePrompt(lines: FixtureLine[], proc: string): FixtureLine[] {
  const out = [...lines]
  const load = out.findIndex((l) => l.proc === proc && l.dir === 'out' && l.msg.method === 'session/load')
  const prompt = out.findIndex((l, i) => i > load && l.proc === proc && l.dir === 'out' && l.msg.method === 'session/prompt')
  if (load < 0 || prompt < 0) return out
  const isUpdate = (l: FixtureLine) => l.proc === proc && l.dir === 'in' && l.msg.method === 'session/update'
  let end = prompt + 1
  while (end < out.length && isUpdate(out[end]!)) {
    const kind = (out[end]!.msg.params as { update?: { sessionUpdate?: string } }).update?.sessionUpdate
    end++
    if (kind === 'available_commands_update') break
  }
  const moved = out.splice(prompt + 1, end - prompt - 1)
  out.splice(prompt, 0, ...moved)
  return out
}

export interface Replay {
  spawn: AcpSpawn
  /** Mismatches between what the client sent and the recording. */
  readonly errors: string[]
  /** Every client→agent message, as sent. */
  readonly sent: Array<Record<string, unknown>>
  readonly spawns: Array<{ file: string; args: readonly string[]; cwd: string; env: Record<string, string> }>
  /** Recorded lines not yet consumed for a process. */
  remaining(proc: string): FixtureLine[]
}

export function replay(lines: FixtureLine[], procOrder: string[]): Replay {
  const errors: string[] = []
  const sent: Array<Record<string, unknown>> = []
  const spawns: Replay['spawns'] = []
  const queues = new Map<string, FixtureLine[]>()
  for (const l of lines) queues.set(l.proc, [...(queues.get(l.proc) ?? []), l])

  const spawn: AcpSpawn = (file, args, o) => {
    spawns.push({ file, args, cwd: o.cwd, env: o.env })
    const proc = procOrder[spawns.length - 1] ?? `#${spawns.length}`
    const q = queues.get(proc) ?? []
    const idMap = new Map<unknown, unknown>()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const ee = new EventEmitter()
    let exitCode: number | null = null
    let buf = ''
    const emitIns = () => {
      const out: string[] = []
      while (q[0]?.dir === 'in') {
        const m = { ...q.shift()!.msg }
        if (m.method === undefined && idMap.has(m.id)) m.id = idMap.get(m.id)
        out.push(JSON.stringify(m))
      }
      if (out.length > 0) setImmediate(() => { for (const l of out) stdout.write(`${l}\n`) })
    }
    const onMsg = (m: Record<string, unknown>) => {
      sent.push(m)
      const next = q[0]
      if (!next || next.dir !== 'out') { errors.push(`[${proc}] unexpected ${JSON.stringify(m).slice(0, 160)}`); return }
      const want = next.msg
      const isResp = m.method === undefined
      if (isResp ? want.method !== undefined || want.id !== m.id : want.method !== m.method) {
        errors.push(`[${proc}] expected ${String(want.method ?? `response ${String(want.id)}`)} got ${String(m.method ?? `response ${String(m.id)}`)}`)
        return
      }
      q.shift()
      if (!isResp && want.id !== undefined) idMap.set(want.id, m.id)
      emitIns()
    }
    const stdin = new Writable({
      write(chunk, _enc, cb) {
        buf += String(chunk)
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) onMsg(JSON.parse(line) as Record<string, unknown>) }
        cb()
      },
    })
    const p: AcpProcess = {
      stdin, stdout, stderr,
      get exitCode() { return exitCode },
      kill: (signal) => {
        if (exitCode !== null) return false
        exitCode = 0
        setImmediate(() => { stdout.end(); ee.emit('exit', null, signal ?? 'SIGTERM') })
        return true
      },
      on: ((ev: string, cb: (...a: unknown[]) => void) => { ee.on(ev, cb); return p }) as unknown as AcpProcess['on'],
    }
    return p
  }
  return { spawn, errors, sent, spawns, remaining: (proc) => queues.get(proc) ?? [] }
}
