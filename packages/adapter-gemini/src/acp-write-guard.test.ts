import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { AcpProcess } from './acp-connection.js'
import { GeminiAcpDriver } from './acp-driver.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = (prefix: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), prefix))); dirs.push(d); return d }

function scripted() {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdin = new PassThrough()
  let buf = ''
  const proc = Object.assign(new EventEmitter(), {
    stdin, stdout, stderr, exitCode: null as number | null,
    kill(sig?: string) { process.nextTick(() => proc.emit('exit', null, sig ?? 'SIGTERM')); return true },
  })
  stdin.on('data', (d: Buffer) => {
    buf += d.toString()
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      const msg = JSON.parse(line) as { id?: number; method?: string }
      if (msg.method === 'initialize') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentInfo: { version: '0' } } })}\n`)
      else if (msg.method === 'session/new') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sid', modes: { currentModeId: 'default' } } })}\n`)
      i = buf.indexOf('\n')
    }
  })
  return { proc: proc as unknown as AcpProcess, stdout }
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 10)) }
  throw new Error('timed out')
}

describe('fs/write_text_file stays inside the project', () => {
  it('writes a project file and refuses a path or symlink that leaves it', async () => {
    const cwd = tmp('idx-gem-write-')
    const outside = tmp('idx-gem-out-')
    mkdirSync(join(cwd, 'sub'))
    symlinkSync(outside, join(cwd, 'sub', 'escape'))
    const writes: string[] = []
    const { proc, stdout } = scripted()
    const d = new GeminiAcpDriver('s', {
      geminiPath: () => '/fake/gemini', spawn: () => proc, handshakeTimeoutMs: 2000,
      writeTextFile: async (p) => { writes.push(p) },
    })
    await d.start({ cwd, mode: 'ask', profileEnv: {} })
    const ask = (path: string) => { stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: path, method: 'fs/write_text_file', params: { path, content: 'hi' } })}\n`) }
    ask(join(cwd, 'hello.txt'))
    ask(join(cwd, 'nested', 'a.txt'))
    await until(() => writes.length === 2)
    expect(writes).toEqual([join(cwd, 'hello.txt'), join(cwd, 'nested', 'a.txt')])
    ask(resolve(cwd, '../../.ssh/authorized_keys'))
    ask(join(outside, 'secret.txt'))
    ask(join(cwd, 'sub', 'escape', 'secret.txt'))
    await new Promise((r) => setTimeout(r, 50))
    expect(writes).toEqual([join(cwd, 'hello.txt'), join(cwd, 'nested', 'a.txt')])
    await d.stop()
  })
})
