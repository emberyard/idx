import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { GeminiAcpDriver } from './acp-driver.js'

// IDX-713: start faults (same modes as Grok's, IDX-551) against the fake `gemini` (scripts/live/fake-gemini-acp.mjs, its parent/child pair).
const SRC = fileURLToPath(new URL('../../../scripts/live/fake-gemini-acp.mjs', import.meta.url))
const dirs: string[] = []
const drivers: GeminiAcpDriver[] = []
afterEach(async () => {
  for (const d of drivers.splice(0)) await d.stop().catch(() => undefined)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function make(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-gemini-fault-')); dirs.push(dir)
  const bin = join(dir, 'bin'); mkdirSync(bin)
  const file = join(bin, 'gemini')
  writeFileSync(file, `#!${process.execPath}\n${readFileSync(SRC, 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(file, 0o755)
  const logFile = join(dir, 'log.jsonl'); writeFileSync(logFile, '')
  const d = new GeminiAcpDriver('s1', { geminiPath: () => file, baseEnv: { ...process.env, FAKE_GEMINI_LOG: logFile, FAKE_CLI_MB: '5', ...env } })
  drivers.push(d)
  const failures: Array<{ message: string }> = []
  d.events.on('failure', (f) => failures.push(f))
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
  return { dir, d, failures, log }
}
const withWait = async <T>(f: () => Promise<T>, ms = 1500): Promise<T> => {
  const prev = process.env.IDX_START_NO_OUTPUT_MS
  process.env.IDX_START_NO_OUTPUT_MS = String(ms)
  try { return await f() } finally { if (prev === undefined) delete process.env.IDX_START_NO_OUTPUT_MS; else process.env.IDX_START_NO_OUTPUT_MS = prev }
}
const startWith = async (mode: string, waitMs = 1500) => {
  const t = make({ FAKE_GEMINI_START: mode })
  const t0 = Date.now()
  const error = await withWait(() => t.d.start({ cwd: tmpdir(), mode: 'ask', profileEnv: {} }).then(() => { throw new Error('the start should have failed') }, (e: Error) => e.message), waitMs)
  return { ...t, error, ms: Date.now() - t0 }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

describe('IDX-713: Gemini start faults', () => {
  it('a hung CLI: stopped after the wait with a plain sentence, and no process is left', async () => {
    // The wait runs from the spawn, and on a loaded Mac the fake's own Node boot can use a 1.5 s window before it writes its first
    // log line (no pid to check, so the "no process left" proof read nothing). 4 s is longer than any boot seen under load.
    const t = await startWith('hang', 4000)
    expect(t.error).toBe('Gemini did not answer within 4 seconds, so IDX stopped it.')
    expect(t.ms).toBeLessThan(9000)
    expect(t.failures.at(-1)?.message).toBe(t.error)
    const pids = t.log().filter((l) => l.event === 'parent' || l.event === 'start_fault').flatMap((l) => [l.pid, l.childPid]).filter((p): p is number => typeof p === 'number')
    expect(pids.length).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 800))
    expect(pids.filter(alive)).toEqual([])
  }, 20_000) // the wait is 4 s here, so the default 5 s test limit is too short by design
  it('garbage on stdout: names what it printed and shows the last lines', async () => {
    const t = await startWith('garbage')
    expect(t.error.split('\n')[0]).toBe('Gemini printed something IDX could not read: "Welcome to Gemini CLI v9.9 (fake)"')
    expect(t.error).toContain('segmentation fault (core dumped)')
  })
  it('garbage then exit 0: the same reason', async () => {
    const t = await startWith('garbage-exit')
    expect(t.error).toMatch(/^Gemini printed something IDX could not read/)
  })
  it('exit 0 with no output: says it closed right away without printing anything', async () => {
    const t = await startWith('silent')
    expect(t.error).toBe('Gemini closed right away without printing anything.')
  })
  it('the same driver starts normally once the fault is gone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-gemini-mode-')); dirs.push(dir)
    const modeFile = join(dir, 'mode'); writeFileSync(modeFile, 'hang')
    const d2 = make({ FAKE_GEMINI_START_FILE: modeFile })
    await withWait(() => expect(d2.d.start({ cwd: tmpdir(), mode: 'ask', profileEnv: {} })).rejects.toThrow(/did not answer within 2 seconds/))
    writeFileSync(modeFile, '')
    await d2.d.start({ cwd: tmpdir(), mode: 'ask', profileEnv: {} })
    expect(d2.d.status).toBe('idle')
  })
})
