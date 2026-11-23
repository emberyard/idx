import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { AcpProcess, AcpSpawn } from './acp-connection.js'
import { GeminiSession } from './gemini-session.js'

// IDX-1366 review P-8 (reviewer's tests, adopted): the start lock frees after a failed start, and waits at most the start timeout.
function fakeGemini(silent = false) {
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
      if (silent) { /* never answers */ } else if (msg.method === 'initialize') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentInfo: { version: '0' } } })}\n`)
      else if (msg.method === 'session/new') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sid', modes: { currentModeId: 'default' } } })}\n`)
      i = buf.indexOf('\n')
    }
  })
  return proc
}

describe('IDX-1366 GeminiSession start lock after a failed or stuck start', () => {
  it('a start that never handshakes fails by timeout and the next start runs', async () => {
    const procs: ReturnType<typeof fakeGemini>[] = []
    let n = 0
    const spawn: AcpSpawn = () => { const p = fakeGemini(n++ === 0); procs.push(p); return p as unknown as AcpProcess }
    const s = new GeminiSession('IDX-1366-lock-s', {
      acp: { geminiPath: () => '/fake/gemini', spawn, handshakeTimeoutMs: 300 },
      terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty')) }, which: async () => null },
      choose: async () => 'acp' as const,
    })
    const t0 = Date.now()
    const r = await Promise.allSettled([
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
    ])
    expect(r.map((x) => x.status)).toEqual(['rejected', 'fulfilled'])
    expect(procs.length).toBe(2) // the timed-out process, then the one the second start runs
    expect(Date.now() - t0).toBeLessThan(5000)
    await s.stop()
  })
  it('a stuck choose() holds the lock at most the start timeout; the next start then runs', async () => {
    let calls = 0
    const s = new GeminiSession('IDX-1366-lock-s2', {
      acp: { geminiPath: () => '/fake/gemini', spawn: (() => fakeGemini() as unknown as AcpProcess) as AcpSpawn, handshakeTimeoutMs: 300 },
      terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty')) }, which: async () => null },
      choose: () => (calls++ === 0 ? new Promise(() => {}) : Promise.resolve('acp' as const)),
    })
    void s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    const second = await Promise.race([s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }).then(() => 'done'), new Promise((r) => setTimeout(() => r('still waiting after 1.5s'), 1500))])
    expect(second).toBe('done')
    await s.stop()
  })
})
