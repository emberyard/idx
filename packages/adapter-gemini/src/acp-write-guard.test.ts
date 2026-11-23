import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { AcpProcess } from './acp-connection.js'
import { GeminiAcpDriver } from './acp-driver.js'

// IDX-1366 (ports #1047): Gemini's ACP file writes land only in the chat's folder or Gemini's own scratch folder.
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = (prefix: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-${prefix}-`))); dirs.push(d); return d }

function scripted() {
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdin = new PassThrough()
  const answers = new Map<string, { result?: unknown; error?: { code: number; message: string } | undefined }>()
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
      const msg = JSON.parse(line) as { id?: number | string; method?: string; result?: unknown; error?: { code: number; message: string } }
      if (msg.method === 'initialize') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { agentInfo: { version: '0' } } })}\n`)
      else if (msg.method === 'session/new') stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sid', modes: { currentModeId: 'default' } } })}\n`)
      else if (msg.method === undefined && typeof msg.id === 'string') answers.set(msg.id, { result: msg.result, error: msg.error })
      i = buf.indexOf('\n')
    }
  })
  return { proc: proc as unknown as AcpProcess, stdout, answers }
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 10)) }
  throw new Error('timed out')
}

describe('IDX-1366 fs/write_text_file stays inside the chat\'s folders', () => {
  it('writes in the project, its subfolders, through an inside link and in Gemini\'s plans folder; refuses every way out', async () => {
    const cwd = tmp('proj')
    const outside = tmp('out')
    const home = tmp('home')
    mkdirSync(join(cwd, 'sub'))
    symlinkSync(outside, join(cwd, 'sub', 'escape'))
    writeFileSync(join(cwd, 'AGENTS.md'), 'x')
    symlinkSync(join(cwd, 'AGENTS.md'), join(cwd, 'CLAUDE.md')) // a file link that stays inside: a normal setup
    symlinkSync(join(outside, 'planted.txt'), join(cwd, 'dangling')) // dangling: a write would create the file outside
    symlinkSync('/etc/hosts', join(cwd, 'hosts-link'))
    const writes: string[] = []
    const { proc, stdout, answers } = scripted()
    const d = new GeminiAcpDriver('s', {
      geminiPath: () => '/fake/gemini', spawn: () => proc, handshakeTimeoutMs: 2000,
      writeTextFile: async (p) => { writes.push(p) },
    })
    await d.start({ cwd, mode: 'ask', profileEnv: { GEMINI_CLI_HOME: home } })
    const ask = (id: string, path: string) => { stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'fs/write_text_file', params: { path, content: 'hi' } })}\n`) }
    const okPaths = [
      join(cwd, 'hello.txt'),
      join(cwd, 'nested', 'deeper', 'a.txt'),
      join(cwd, 'CLAUDE.md'),
      join(cwd, 'sub', '..', 'b.txt'),
      join(cwd, '%2E%2E%2Fsecret'), // an encoded separator is just a file name here
      join(home, '.gemini', 'tmp', 'slug', 'plans', 'feature.md'), // plan mode writes its plan here (IDX-269)
    ]
    okPaths.forEach((p, i) => ask(`ok${i}`, p))
    await until(() => writes.length === okPaths.length)
    expect(writes).toEqual(okPaths)
    const bad = [
      resolve(cwd, '../../.ssh/authorized_keys'),
      `${cwd}/../${outside.split('/').pop()}/x.txt`,
      join(outside, 'secret.txt'),
      join(cwd, 'sub', 'escape', 'secret.txt'),
      join(cwd, 'dangling'),
      join(cwd, 'hosts-link'),
      join(home, '.gemini', 'settings.json'),
      join(home, '.zshrc'),
      'relative.txt',
      `${cwd}/nul\0.txt`,
    ]
    bad.forEach((p, i) => ask(`bad${i}`, p))
    await until(() => bad.every((_, i) => answers.has(`bad${i}`)))
    expect(writes).toEqual(okPaths)
    for (let i = 0; i < bad.length; i++) expect(answers.get(`bad${i}`)?.error?.code, bad[i]).toBe(-32602)
    await d.stop()
  })
})
