import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { AcpClosedError, AcpConnection, AcpRequestError, type AcpProcess } from './connection.js'

/** A child process stand-in: the test plays the agent on `out` (agent -> client) and reads the client's frames from `in`. */
function fakeProc() {
  const ee = new EventEmitter()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const sent: Array<Record<string, unknown>> = []
  stdin.on('data', (b: Buffer) => { for (const l of String(b).split('\n').filter(Boolean)) sent.push(JSON.parse(l) as Record<string, unknown>) })
  const proc: AcpProcess = {
    stdin, stdout, stderr: null, exitCode: null,
    kill: () => { ee.emit('exit', null, 'SIGTERM'); return true },
    on: ((ev: string, cb: (...a: never[]) => void) => ee.on(ev, cb as never)) as AcpProcess['on'],
  }
  const agent = (o: Record<string, unknown>) => stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  return { proc, agent, sent, raw: (t: string) => stdout.write(t), exit: (code: number) => ee.emit('exit', code, null) }
}
const tick = () => new Promise((r) => setTimeout(r, 10))

describe('AcpConnection (shared ACP client)', () => {
  it('matches responses to requests by id and resolves the result', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined }, 'x acp')
    const p = c.request<{ ok: boolean }>('initialize', { protocolVersion: 1 })
    await tick()
    expect(f.sent[0]).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } })
    f.agent({ id: 1, result: { ok: true } })
    await expect(p).resolves.toEqual({ ok: true })
  })

  it('turns an agent error into AcpRequestError with the code (Cursor signed out: -32000 "Authentication required")', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined })
    const p = c.request('session/new', {})
    await tick()
    f.agent({ id: 1, error: { code: -32000, message: 'Authentication required', data: { message: 'Run login first' } } })
    await expect(p).rejects.toMatchObject({ name: 'AcpRequestError', code: -32000, message: 'Authentication required' })
    expect(AcpRequestError).toBeDefined()
  })

  it('appends data.details when the agent sends a generic message (Gemini)', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined })
    const p = c.request('session/new', {})
    await tick()
    f.agent({ id: 1, error: { code: -32603, message: 'Internal error', data: { details: 'API key missing' } } })
    await expect(p).rejects.toThrow('Internal error: API key missing')
  })

  it('hands notifications and agent requests to the handlers and writes the answer back', async () => {
    const f = fakeProc()
    const notes: string[] = []
    new AcpConnection(f.proc, {
      request: async (m, p) => (m === 'session/request_permission' ? { outcome: { outcome: 'selected', optionId: String((p as { pick: string }).pick) } } : null),
      notification: (m) => { notes.push(m) },
      exit: () => undefined,
    })
    f.agent({ method: 'session/update', params: {} })
    f.agent({ id: 7, method: 'session/request_permission', params: { pick: 'allow-once' } })
    await tick()
    expect(notes).toEqual(['session/update'])
    expect(f.sent.find((m) => m.id === 7)).toMatchObject({ result: { outcome: { outcome: 'selected', optionId: 'allow-once' } } })
  })

  it('counts only JSON-RPC 2.0 lines as frames', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined })
    f.raw('{"id":1,"result":true}\n')
    f.raw('{"jsonrpc":"1.0","method":"nope"}\n')
    f.agent({ method: 'ok' })
    await tick()
    expect(c.framesSeen).toBe(1)
    expect(c.junkLines).toHaveLength(2)
  })

  it('ignores log noise on stdout', async () => {
    const f = fakeProc()
    const notes: string[] = []
    new AcpConnection(f.proc, { request: async () => null, notification: (m) => { notes.push(m) }, exit: () => undefined })
    f.raw('starting up...\n')
    f.agent({ method: 'a' })
    await tick()
    expect(notes).toEqual(['a'])
  })

  it('rejects pending requests when the process exits, naming the agent, and reports the exit once', async () => {
    const f = fakeProc()
    const exits: Array<number | null> = []
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: (x) => { exits.push(x.code) } }, 'cursor-agent acp')
    const p = c.request('session/prompt', {})
    await tick()
    f.exit(3)
    await expect(p).rejects.toBeInstanceOf(AcpClosedError)
    await expect(p).rejects.toThrow('cursor-agent acp exited (code 3)')
    await expect(c.request('x', {})).rejects.toThrow('cursor-agent acp is not running (x)')
    expect(exits).toEqual([3])
    expect(c.closed).toBe(true)
  })

  it('a request that is never answered fails at its deadline', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined }, 'y acp')
    await expect(c.request('initialize', {}, 30)).rejects.toThrow('y acp did not answer initialize within 30 ms')
  })

  it('stderr and stdout errors do not escape', () => {
    const f = fakeProc()
    const stderr = new PassThrough()
    const proc: AcpProcess = { ...f.proc, stderr }
    new AcpConnection(proc, { request: async () => null, notification: () => undefined, exit: () => undefined })
    expect(() => stderr.emit('error', new Error('EIO'))).not.toThrow()
    expect(() => f.proc.stdout.emit('error', new Error('EIO'))).not.toThrow()
  })

  it('a throwing exit handler still rejects pending requests and settles exited', async () => {
    const f = fakeProc()
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => { throw new Error('host blew up') } }, 'x acp')
    const p = c.request('session/prompt', {})
    await tick()
    expect(() => f.exit(1)).not.toThrow()
    await expect(p).rejects.toBeInstanceOf(AcpClosedError)
    await expect(c.exited).resolves.toBeUndefined()
  })

  it('a stdin write that throws fails the request at once and is not a timeout', async () => {
    const f = fakeProc()
    f.proc.stdin.write = (() => { throw new Error('EPIPE') }) as typeof f.proc.stdin.write
    const c = new AcpConnection(f.proc, { request: async () => null, notification: () => undefined, exit: () => undefined }, 'x acp')
    const started = Date.now()
    const err = await c.request('initialize', {}, 5_000).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(AcpClosedError)
    expect((err as AcpClosedError).timedOut).toBe(false)
    expect((err as Error).message).toContain('could not send initialize')
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})
