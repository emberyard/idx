import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { probeCursorCatalog } from './cursor-probe.js'

const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-cursor-acp.mjs', import.meta.url))
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

function run(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cursor-probe-'))
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { event: string; pid: number })
  const probe = () => probeCursorCatalog({ cursorPath: () => FAKE, cwd: dir, baseEnv: { ...process.env, FAKE_CURSOR_HOME: join(dir, 'home'), FAKE_CURSOR_LOG: logFile, ...env }, timeoutMs: 8000 })
  return { probe, log }
}

describe('probeCursorCatalog (IDX-532)', () => {
  it('2026.10.22 shape: lists the models and the agent / plan / ask modes, sends no prompt, kills its process', async () => {
    const t = run({ FAKE_CURSOR_SHAPE: 'new' })
    const r = await t.probe()
    expect(r.models.length).toBeGreaterThan(10)
    expect(r.models.some((m) => m.value.startsWith('composer-2.5'))).toBe(true)
    expect(r.modes).toEqual(['agent', 'plan', 'ask'])
    const log = t.log()
    expect(log.some((l) => ['prompt', 'set_mode', 'set_model', 'set_config_option', 'permission_answer'].includes(l.event))).toBe(false)
    const start = log.find((l) => l.event === 'start')!
    await new Promise((r2) => setTimeout(r2, 300))
    expect(alive(start.pid)).toBe(false)
  })

  it('2026.01.23 shape lists its models too', async () => {
    const r = await run().probe()
    expect(r.models.length).toBeGreaterThan(0)
  })

  it('signed out: fails in plain words, nothing is listed', async () => {
    await expect(run({ FAKE_CURSOR_STATE: 'signed_out' }).probe()).rejects.toThrow(/sign|log ?in|authenticat/i)
  })
})
