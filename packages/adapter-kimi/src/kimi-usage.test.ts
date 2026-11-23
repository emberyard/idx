import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findKimiWire, kimiContextWindow, readKimiTurnUsage } from './kimi-usage.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function home(lines: string[], sid = 'session_abc') {
  const h = mkdtempSync(join(tmpdir(), 'idx-kimi-home-'))
  dirs.push(h)
  const dir = join(h, 'sessions', 'wd_proj_1234', sid, 'agents', 'main')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'wire.jsonl'), lines.join('\n') + '\n')
  writeFileSync(join(h, 'config.toml'), '[models."moonshot-ai/kimi-k2.7-code"]\nprovider = "moonshot-ai"\nmax_context_size = 262144\ncapabilities = ["thinking"]\n\n[models."other"]\nmax_context_size = 5\n')
  return h
}
// The record shape is the real one from a kimi 0.20.1 session log (usage.record, scope turn).
const rec = (time: number, u: object) => JSON.stringify({ type: 'usage.record', model: 'moonshot-ai/kimi-k2.7-code', usage: u, usageScope: 'turn', time })

describe('readKimiTurnUsage', () => {
  it('sums the calls of this turn only and reports the last call as the context size', async () => {
    const h = home([
      rec(1000, { inputOther: 999, output: 999, inputCacheRead: 0, inputCacheCreation: 0 }), // an earlier turn
      '{"type":"turn.prompt","time":5000}',
      rec(5100, { inputOther: 2000, output: 100, inputCacheRead: 15000, inputCacheCreation: 0 }),
      rec(5200, { inputOther: 300, output: 50, inputCacheRead: 17000, inputCacheCreation: 10 }),
    ])
    const u = await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 5000, home: h, model: 'moonshot-ai/kimi-k2.7-code', contextWindow: (m) => kimiContextWindow(m, h) })
    expect(u).toEqual({ inputTokens: 2000 + 300 + 10 + 32000, outputTokens: 150, cacheReadTokens: 32000, contextTokens: 17310, contextWindow: 262144 })
  })
  it('is undefined when the session, the log or the lines are missing', async () => {
    const h = home(['{"type":"metadata"}'])
    expect(await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 0, home: h })).toBeUndefined()
    expect(await readKimiTurnUsage({ sessionId: 'session_nope', startedAt: 0, home: h })).toBeUndefined()
    expect(await findKimiWire('session_abc', join(h, 'missing'))).toBeUndefined()
  })
  it('a model that is not in config.toml has no window', async () => {
    const h = home([])
    expect(await kimiContextWindow('moonshot-ai/unknown', h)).toBeUndefined()
    expect(await kimiContextWindow('other', h)).toBe(5)
  })
})

describe('IDX-1269: the usage line arrives after the turn ends', () => {
  it('reads again until the line is there, and gives up quietly', async () => {
    const { readKimiTurnUsageSoon } = await import('./kimi-config.js')
    let calls = 0
    const late = await readKimiTurnUsageSoon(async () => (++calls >= 3 ? { contextTokens: 5 } : undefined), [0, 1, 1, 1])
    expect(late).toEqual({ contextTokens: 5 })
    expect(calls).toBe(3)
    expect(await readKimiTurnUsageSoon(async () => { throw new Error('no log') }, [0, 1])).toBeUndefined()
  })
})

describe('IDX-1366 findKimiWire keeps the session id inside the sessions folder', () => {
  it('refuses `..`, absolute, encoded, NUL and overlong ids that would reach a wire log elsewhere', async () => {
    const h = mkdtempSync(join(tmpdir(), 'IDX-1366-kimi-'))
    dirs.push(h)
    mkdirSync(join(h, 'sessions', 'wd_proj_1'), { recursive: true })
    const planted = join(h, 'escape', 'agents', 'main')
    mkdirSync(planted, { recursive: true })
    writeFileSync(join(planted, 'wire.jsonl'), rec(10, { inputOther: 1, output: 1 }) + '\n')
    for (const bad of ['../../escape', join(h, 'escape'), '..%2F..%2Fescape', 'a\0b', 'x'.repeat(300), '.', '..']) {
      expect(await findKimiWire(bad, h), JSON.stringify(bad)).toBeUndefined()
    }
    expect(await readKimiTurnUsage({ sessionId: '../../escape', startedAt: 0, home: h })).toBeUndefined()
  })
  it('still finds a real session', async () => {
    const h = home([rec(10, { inputOther: 1, output: 1 })], 'session_abc')
    expect(await findKimiWire('session_abc', h)).toBe(join(h, 'sessions', 'wd_proj_1234', 'session_abc', 'agents', 'main', 'wire.jsonl'))
  })
})
