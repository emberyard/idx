import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { AcpProcess, AcpSpawn } from './acp-connection.js'
import { GeminiSession } from './gemini-session.js'

// IDX-1366 (ports #1047): two overlapping starts of one chat run one Gemini process, not two with the first orphaned.
function fakeGemini() {
  const stdout = new PassThrough()
  const stdin = new PassThrough()
  let buf = ''
  const proc = Object.assign(new EventEmitter(), {
    stdin, stdout, stderr: new PassThrough(), exitCode: null as number | null, killed: [] as string[],
    kill(sig?: string) { proc.killed.push(sig ?? 'SIGTERM'); process.nextTick(() => proc.emit('exit', null, sig ?? 'SIGTERM')); return true },
  })
  stdin.on('data', (d: Buffer) => {
    buf += d.toString()
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const msg = JSON.parse(buf.slice(0, i)) as { id?: number; method?: string }
      buf = buf.slice(i + 1)
      if (msg.method === 'initialize') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentInfo: { version: '0' } } })}\n`)
      else if (msg.method === 'session/new') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sid', modes: { currentModeId: 'default' } } })}\n`)
      i = buf.indexOf('\n')
    }
  })
  return proc
}

describe('IDX-1366 GeminiSession: one start at a time', () => {
  it('two overlapping starts spawn one process and both finish', async () => {
    // The host can start a chat twice at once (a send racing the reopen); both land on the same driver before either has spawned.
    const procs: ReturnType<typeof fakeGemini>[] = []
    const spawn: AcpSpawn = () => { const p = fakeGemini(); procs.push(p); return p as unknown as AcpProcess }
    const s = new GeminiSession('IDX-1366-s', {
      acp: { geminiPath: () => '/fake/gemini', spawn, handshakeTimeoutMs: 2000 },
      terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty in this test')) }, which: async () => null },
      choose: async () => 'acp' as const,
    })
    const results = await Promise.allSettled([
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(procs.length).toBe(1)
    expect(s.providerSessionId).toBeDefined()
    await s.stop()
  })
})
