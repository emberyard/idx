import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { keepAliveCode } from '../../../scripts/live/fake-lifeline.mjs'
import { NotSignedInError } from './grok-driver.js'
import { probeGrokCatalog } from './grok-probe.js'

const FAKE = resolve(__dirname, '../../../scripts/live/fake-grok.mjs')
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

function run(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'grok-probe-'))
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { event: string; pid: number })
  const probe = () => probeGrokCatalog({ grokPath: () => FAKE, cwd: dir, baseEnv: { PATH: process.env.PATH, FAKE_GROK_LOG: logFile, GROK_TELEMETRY_ENABLED: '1', ...env }, timeoutMs: 8000 })
  return { probe, log }
}

describe('probeGrokCatalog (IDX-532)', () => {
  it('lists the models with their effort levels, sends no prompt, and kills the process it started', async () => {
    const t = run()
    const r = await t.probe()
    expect(r.models.map((m) => m.value)).toEqual(['fake-grok-a', 'fake-grok-b'])
    expect(r.models.some((m) => (m.effortLevels?.length ?? 0) > 0)).toBe(true)
    const log = t.log()
    expect(log.map((l) => l.event)).toContain('session')
    expect(log.some((l) => l.event === 'prompt' || l.event === 'authenticate' || l.event === 'set_model' || l.event === 'set_config_option')).toBe(false)
    const spawn = log.find((l) => l.event === 'spawn')!
    await new Promise((r2) => setTimeout(r2, 300))
    expect(alive(spawn.pid)).toBe(false)
  })

  it('privacy switches stay off during a probe', async () => {
    const t = run()
    await t.probe()
    expect((t.log().find((l) => l.event === 'spawn') as unknown as { env: Record<string, string> }).env.GROK_TELEMETRY_ENABLED).toBe('0')
  })

  it('signed out: rejects with NotSignedInError and never authenticates', async () => {
    const t = run({ FAKE_GROK_AUTH: 'none' })
    await expect(t.probe()).rejects.toBeInstanceOf(NotSignedInError)
    expect(t.log().some((l) => l.event === 'authenticate' || l.event === 'session')).toBe(false)
  })

  it('a CLI that never answers is abandoned at the timeout and killed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'grok-probe-'))
    const script = join(dir, 'hang.mjs')
    writeFileSync(script, `#!/usr/bin/env node\n${keepAliveCode()}\n`, { mode: 0o755 }) // ticket 1377: ends with its parent even if the probe's kill misses
    await expect(probeGrokCatalog({ grokPath: () => script, cwd: dir, baseEnv: { PATH: process.env.PATH }, timeoutMs: 300 })).rejects.toThrow(/did not answer/)
  })
})
