import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { findClaudeSession, watchClaudeSessionId } from './claude-session.js'

/** A test can hold readFile open (hold.gate) to act while a read is in flight; hold.entered fires when one starts. Pass-through otherwise. */
const hold = vi.hoisted(() => ({ gate: null as Promise<void> | null, entered: null as (() => void) | null }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = (async (...args: Parameters<typeof real.readFile>) => {
    if (hold.gate) { hold.entered?.(); await hold.gate }
    return real.readFile(...args)
  }) as typeof real.readFile
  return { ...real, readFile }
})

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

const dir = () => mkTmp('idx-sessions-')
const write = (d: string, name: string, body: object) => writeFileSync(join(d, name), JSON.stringify(body))
const fast = { initialDelayMs: 0, intervalMs: 5, maxAttempts: 40, startSkewMs: 15_000 }

describe('findClaudeSession', () => {
  it('matches on cwd and a recent startedAt', async () => {
    const d = dir()
    write(d, '1.json', { sessionId: 'old', cwd: '/p', startedAt: 1 })
    write(d, '2.json', { sessionId: 'other-cwd', cwd: '/q', startedAt: 100_000 })
    write(d, '3.json', { sessionId: 'hit', cwd: '/p', startedAt: 100_000 })
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set() }))
      .toEqual({ file: '3.json', sessionId: 'hit' })
  })
  it('skips claimed files so two tabs in one cwd never swap ids', async () => {
    const d = dir()
    write(d, '3.json', { sessionId: 'hit', cwd: '/p', startedAt: 100_000 })
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set(['3.json']) })).toBeNull()
  })
  it('tolerates a missing dir and half-written json', async () => {
    const d = dir()
    writeFileSync(join(d, 'x.json'), '{"sessionId":')
    const claimed = new Set<string>()
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 0, startSkewMs: 0, claimed })).toBeNull()
    expect(claimed.size).toBe(0)
    expect(await findClaudeSession({ sessionsDir: join(d, 'nope'), cwd: '/p', startedAt: 0, startSkewMs: 0, claimed: new Set() })).toBeNull()
  })
  it('two finds at once claim the one hit once', async () => {
    const d = dir()
    write(d, '3.json', { sessionId: 'hit', cwd: '/p', startedAt: 100_000 })
    const claimed = new Set<string>()
    const o = { sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed }
    const [a, b] = await Promise.all([findClaudeSession(o), findClaudeSession(o)])
    const hits = [a, b].filter((x) => x !== null)
    expect(hits).toEqual([{ file: '3.json', sessionId: 'hit' }])
    expect([...claimed]).toEqual(['3.json'])
  })
  it('picks the closer startedAt, and the window is inclusive at the floor', async () => {
    const d = dir()
    write(d, 'near.json', { sessionId: 'near', cwd: '/p', startedAt: 100_000 })
    write(d, 'far.json', { sessionId: 'far', cwd: '/p', startedAt: 90_000 })
    expect(await findClaudeSession({ sessionsDir: d, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set() }))
      .toEqual({ file: 'near.json', sessionId: 'near' })
    const edge = dir()
    write(edge, 'floor.json', { sessionId: 'floor', cwd: '/p', startedAt: 85_000 })
    expect(await findClaudeSession({ sessionsDir: edge, cwd: '/p', startedAt: 100_000, startSkewMs: 15_000, claimed: new Set() }))
      .toEqual({ file: 'floor.json', sessionId: 'floor' })
  })
})

describe('watchClaudeSessionId', () => {
  it('resolves once the session file appears, and claims it', async () => {
    const d = dir(); const claimed = new Set<string>()
    const w = watchClaudeSessionId({ sessionsDir: d, cwd: '/p', startedAt: Date.now(), claimed, ...fast })
    setTimeout(() => write(d, '77.json', { sessionId: 'late', cwd: '/p', startedAt: Date.now() }), 30)
    expect(await w.result).toBe('late')
    expect(claimed.has('77.json')).toBe(true)
  })
  it('resolves null after maxAttempts', async () => {
    const w = watchClaudeSessionId({ sessionsDir: dir(), cwd: '/p', startedAt: 0, claimed: new Set(), ...fast, maxAttempts: 2 })
    expect(await w.result).toBeNull()
  })
  it('cancel resolves null', async () => {
    const w = watchClaudeSessionId({ sessionsDir: dir(), cwd: '/p', startedAt: 0, claimed: new Set(), ...fast, initialDelayMs: 10_000 })
    w.cancel()
    expect(await w.result).toBeNull()
  })
  it('cancel during the read drops the claim', async () => {
    const d = dir()
    write(d, '77.json', { sessionId: 'late', cwd: '/p', startedAt: Date.now() })
    const claimed = new Set<string>()
    // Hold the read open so cancel lands during it every time (a bare setTimeout(0) let a fast read win the race).
    let release!: () => void
    const inRead = new Promise<void>((r) => { hold.entered = r })
    hold.gate = new Promise<void>((r) => { release = r })
    try {
      const w = watchClaudeSessionId({ sessionsDir: d, cwd: '/p', startedAt: Date.now(), claimed, ...fast, initialDelayMs: 0, intervalMs: 5_000 })
      await inRead
      w.cancel()
      release()
      expect(await w.result).toBeNull()
      await new Promise((r) => setTimeout(r, 20))
      expect(claimed.has('77.json')).toBe(false)
    } finally { hold.gate = null; hold.entered = null; release?.() }
  })
})
