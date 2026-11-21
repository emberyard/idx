import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { AcpProcess } from '@idx/acp'
import { CodexClosedError, CodexConnection } from '../src/codex-rpc.js'

function fakeProc() {
  const ee = new EventEmitter()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const proc: AcpProcess = {
    stdin, stdout, stderr: null, exitCode: null,
    kill: () => { ee.emit('exit', null, 'SIGTERM'); return true },
    on: ((ev: string, cb: (...a: never[]) => void) => ee.on(ev, cb as never)) as AcpProcess['on'],
  }
  return { proc, exit: (code: number) => ee.emit('exit', code, null) }
}
const handlers = { request: async () => null, notification: () => undefined, malformed: () => undefined, exit: () => undefined }
const tick = () => new Promise((r) => setTimeout(r, 10))

describe('CodexConnection', () => {
  it('stderr and stdout errors do not escape', () => {
    const f = fakeProc()
    const stderr = new PassThrough()
    const proc: AcpProcess = { ...f.proc, stderr }
    new CodexConnection(proc, handlers)
    expect(() => stderr.emit('error', new Error('EIO'))).not.toThrow()
    expect(() => f.proc.stdout.emit('error', new Error('EIO'))).not.toThrow()
  })

  it('a throwing exit handler still rejects pending requests and settles exited', async () => {
    const f = fakeProc()
    const c = new CodexConnection(f.proc, { ...handlers, exit: () => { throw new Error('host blew up') } })
    const p = c.request('thread/start', {})
    await tick()
    expect(() => f.exit(1)).not.toThrow()
    await expect(p).rejects.toBeInstanceOf(CodexClosedError)
    await expect(c.exited).resolves.toBeUndefined()
  })

  it('a stdin write that throws fails the request at once and is not a timeout', async () => {
    const f = fakeProc()
    f.proc.stdin.write = (() => { throw new Error('EPIPE') }) as typeof f.proc.stdin.write
    const c = new CodexConnection(f.proc, handlers)
    const started = Date.now()
    const err = await c.request('thread/start', {}, 5_000).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(CodexClosedError)
    expect((err as CodexClosedError).timedOut).toBe(false)
    expect((err as Error).message).toContain('could not send thread/start')
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})
