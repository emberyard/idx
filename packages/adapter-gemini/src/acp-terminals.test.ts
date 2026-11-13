import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { GEMINI_TERMINAL } from '@idx/protocol/config'
import { AcpRequestError } from './acp-connection.js'
import { AcpTerminals, type AcpTerminal } from './acp-terminals.js'

/** IDX-238: the client side of ACP terminal/*: real `sh` processes, no CLI. */
const make = (over: { env?: Record<string, string> } = {}) => {
  const ended: AcpTerminal[] = []
  const t = new AcpTerminals({ cwd: () => '/tmp', env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', ...over.env }), onExit: (x) => ended.push(x) })
  return { t, ended }
}
const code = (fn: () => unknown): number | undefined => { try { fn() } catch (e) { return (e as AcpRequestError).code } return undefined }

describe('AcpTerminals (IDX-238)', () => {
  it('create runs a shell line, output keeps it, wait_for_exit gives the status, release forgets it', async () => {
    const { t, ended } = make()
    const { terminalId } = t.create({ sessionId: 's', command: 'echo hi; echo oops 1>&2; exit 3' })
    expect(await t.waitForExit(terminalId)).toEqual({ exitCode: 3, signal: null })
    const out = t.output(terminalId)
    expect(out.output).toContain('hi')
    expect(out.output).toContain('oops')
    expect(out).toMatchObject({ truncated: false, exitStatus: { exitCode: 3, signal: null } })
    expect(ended.map((x) => x.id)).toEqual([terminalId])
    expect(t.release(terminalId)).toEqual({})
    expect(code(() => t.output(terminalId))).toBe(-32602)
  })

  it('a program with args runs without a shell (no word splitting of the args)', async () => {
    const { t } = make()
    const { terminalId } = t.create({ command: 'printf', args: ['%s|', 'a b', '$HOME'] })
    await t.waitForExit(terminalId)
    expect(t.output(terminalId).output).toBe('a b|$HOME|')
  })

  it('keeps the newest bytes under outputByteLimit and says truncated', async () => {
    const { t } = make()
    const { terminalId } = t.create({ command: 'printf', args: ['0123456789abcdef'], outputByteLimit: 8 })
    await t.waitForExit(terminalId)
    expect(t.output(terminalId)).toMatchObject({ output: '89abcdef', truncated: true })
    const zero = t.create({ command: 'echo nope', outputByteLimit: 0 }).terminalId
    await t.waitForExit(zero)
    expect(t.output(zero)).toMatchObject({ output: '', truncated: true })
  })

  it('env pairs and cwd are applied; the account environment is not passed', async () => {
    const { t } = make({ env: { BASE: 'b' } })
    const { terminalId } = t.create({ command: 'echo "$BASE $EXTRA $(pwd)"', env: [{ name: 'EXTRA', value: 'e' }], cwd: '/' })
    await t.waitForExit(terminalId)
    expect(t.output(terminalId).output.trim()).toBe('b e /')
  })

  it('kill ends a running command (Stopped, not failed) and the process group goes', async () => {
    const { t, ended } = make()
    const { terminalId } = t.create({ command: 'sleep 30' })
    expect(t.running().map((x) => x.id)).toEqual([terminalId])
    expect(t.kill(terminalId)).toEqual({})
    const x = await t.waitForExit(terminalId)
    expect(x.signal).toBe('SIGTERM')
    expect(ended[0]).toMatchObject({ id: terminalId, killed: true })
    expect(t.output(terminalId).exitStatus?.signal).toBe('SIGTERM')
  })

  it('releaseAll ends everything still running', async () => {
    const { t, ended } = make()
    t.create({ command: 'sleep 30' })
    t.create({ command: 'sleep 30' })
    t.releaseAll()
    await new Promise((r) => setTimeout(r, 300))
    expect(ended).toHaveLength(2)
    expect(t.size).toBe(0)
  })

  it('refuses wrong shapes with -32602 and too many commands with -32000', () => {
    const { t } = make()
    expect(code(() => t.create({}))).toBe(-32602)
    expect(code(() => t.create({ command: '' }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', args: 'x' }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', args: [1] }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', env: [{ name: 'A=B', value: 'x' }] }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', env: { A: 'b' } }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', cwd: 'relative/dir' }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', outputByteLimit: -1 }))).toBe(-32602)
    expect(code(() => t.create({ command: 'ls', outputByteLimit: 1.5 }))).toBe(-32602)
    expect(code(() => t.kill('nope'))).toBe(-32602)
    for (let i = 0; i < GEMINI_TERMINAL.maxPerChat; i++) t.create({ command: 'sleep 30' })
    expect(code(() => t.create({ command: 'sleep 30' }))).toBe(-32000)
    t.releaseAll()
  })

  it('release while running still gives onExit the output, then forgets the row', () => {
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const proc = Object.assign(new EventEmitter(), { stdout, stderr, kill() { return true } })
    let got = ''
    const t = new AcpTerminals({
      cwd: () => '/tmp', env: () => ({}),
      spawn: () => proc as unknown as ChildProcess,
      onExit: (term) => { got = t.text(term) },
    })
    const { terminalId } = t.create({ command: 'echo', args: ['hello-release'] })
    expect(() => stdout.emit('error', new Error('boom'))).not.toThrow()
    expect(() => stderr.emit('error', new Error('boom'))).not.toThrow()
    stdout.write('hello-release\n')
    t.release(terminalId)
    expect(t.get(terminalId)?.id).toBe(terminalId)
    proc.emit('exit', 0, null)
    expect(got).toBe('hello-release\n')
    expect(code(() => t.output(terminalId))).toBe(-32602)
  })

  it('a program that does not exist ends with its error text, not a hang', async () => {
    const { t } = make()
    const { terminalId } = t.create({ command: 'definitely-not-a-program-xyz', args: ['a'] })
    expect(await t.waitForExit(terminalId)).toEqual({ exitCode: null, signal: null })
    expect(t.output(terminalId).output).toMatch(/ENOENT/)
  })
})
