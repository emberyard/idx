import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { AcpConnection, type AcpProcess } from './acp-connection.js'

function fake() {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdin = new PassThrough()
  const proc = Object.assign(new EventEmitter(), {
    stdin, stdout, stderr, exitCode: null,
    kill() { return true },
  })
  return { proc: proc as unknown as AcpProcess, stdout, stderr, stdin, emitter: proc }
}

describe('AcpConnection', () => {
  it('a stdout or stderr error is not an uncaught exception', () => {
    const { proc, stdout, stderr, emitter } = fake()
    const conn = new AcpConnection(proc, { request: async () => null, notification() { /* unused */ }, exit() { /* unused */ } })
    expect(() => stdout.emit('error', new Error('boom'))).not.toThrow()
    expect(() => stderr.emit('error', new Error('boom'))).not.toThrow()
    emitter.emit('exit', 0, null)
    expect(conn.closed).toBe(true)
  })

  it('a JSON log line does not resolve a pending request', async () => {
    const { proc, stdout, emitter } = fake()
    const conn = new AcpConnection(proc, { request: async () => null, notification() { /* unused */ }, exit() { /* unused */ } })
    const pending = conn.request<{ ok: boolean }>('ping', {})
    stdout.write('{"id":1,"level":"info"}\n')
    let settled = false
    void pending.then(() => { settled = true }, () => { settled = true })
    await new Promise((r) => setTimeout(r, 30))
    expect(settled).toBe(false)
    stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } })}\n`)
    await expect(pending).resolves.toEqual({ ok: true })
    expect(conn.junkLines.some((l) => l.includes('"level":"info"'))).toBe(true)
    emitter.emit('exit', 0, null)
  })
})
