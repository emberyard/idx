import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findKimiWire, KIMI_WIRE_TAIL_BYTES, kimiContextWindow, readKimiTurnUsage } from './kimi-usage.js'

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
  it('stops at the next prompt, and a prompt a few ms later is still this turn', async () => {
    const h = home([
      rec(1000, { inputOther: 999, output: 999, inputCacheRead: 0, inputCacheCreation: 0 }),
      '{"type":"turn.prompt","time":5000}',
      rec(5100, { inputOther: 2000, output: 100, inputCacheRead: 15000, inputCacheCreation: 0 }),
      rec(5200, { inputOther: 300, output: 50, inputCacheRead: 17000, inputCacheCreation: 10 }),
      '{"type":"turn.prompt","time":9000}',
      rec(9100, { inputOther: 9, output: 9, inputCacheRead: 0, inputCacheCreation: 0 }),
    ])
    const u = await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 5000, home: h, model: 'moonshot-ai/kimi-k2.7-code', contextWindow: (m) => kimiContextWindow(m, h) })
    expect(u).toEqual({ inputTokens: 2000 + 300 + 10 + 32000, outputTokens: 150, cacheReadTokens: 32000, contextTokens: 17310, contextWindow: 262144 })
    const now = home(['{"type":"turn.prompt","time":5010}', rec(5100, { inputOther: 4, output: 1, inputCacheRead: 0, inputCacheCreation: 0 })])
    expect(await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 5000, home: now })).toMatchObject({ inputTokens: 4, outputTokens: 1 })
  })
  it('refuses a session id that would leave the kimi home', async () => {
    const h = home([rec(5100, { inputOther: 1, output: 1, inputCacheRead: 0, inputCacheCreation: 0 })])
    const decoy = mkdtempSync(join(tmpdir(), 'idx-kimi-escape-'))
    dirs.push(decoy)
    const wire = join(decoy, 'agents', 'main', 'wire.jsonl')
    mkdirSync(dirname(wire), { recursive: true })
    writeFileSync(wire, `${rec(5100, { inputOther: 8, output: 8, inputCacheRead: 0, inputCacheCreation: 0 })}\n`)
    expect(await findKimiWire(decoy, h)).toBeUndefined()
    expect(await findKimiWire('../../outside', h)).toBeUndefined()
    expect(await readKimiTurnUsage({ sessionId: decoy, startedAt: 5100, home: h })).toBeUndefined()
  })
  it('reads the model header, its overrides table, and underscores in the integer', async () => {
    const h = home([])
    const model = 'moonshot-ai/kimi-k2.7-code'
    writeFileSync(join(h, 'config.toml'), `# [models."${model}"]\nmax_context_size = 1\n\n[models."${model}"]\nmax_context_size = 5\n[models."${model}".overrides]\nmax_context_size = 131072\n`)
    expect(await kimiContextWindow(model, h)).toBe(131072)
    writeFileSync(join(h, 'config.toml'), `[models."${model}"]\nmax_context_size = 262_144\n`)
    expect(await kimiContextWindow(model, h)).toBe(262144)
    expect(await kimiContextWindow('a]\nmax_context_size = 9\n[models."b"', h)).toBeUndefined()
  })
  it('keeps a usage line that begins exactly on the tail cut, and drops a partial first line', async () => {
    const h = home([])
    const file = join(h, 'sessions', 'wd_proj_1234', 'session_abc', 'agents', 'main', 'wire.jsonl')
    const usage = `${rec(5100, { inputOther: 7, output: 3, inputCacheRead: 0, inputCacheCreation: 0 })}\n`
    const pad = 'p'.repeat(KIMI_WIRE_TAIL_BYTES - Buffer.byteLength(usage))
    const head = `${'h'.repeat(64)}\n`
    writeFileSync(file, head + usage + pad)
    expect(await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 5100, home: h })).toMatchObject({ inputTokens: 7, outputTokens: 3 })
    const suffix = 'xxxx\n'
    const mid = 'yyyy'
    const pad2 = 'p'.repeat(KIMI_WIRE_TAIL_BYTES - Buffer.byteLength(suffix + usage))
    writeFileSync(file, `${'h'.repeat(30)}\n${mid}${suffix}${usage}${pad2}`)
    expect(await readKimiTurnUsage({ sessionId: 'session_abc', startedAt: 5100, home: h })).toMatchObject({ inputTokens: 7, outputTokens: 3 })
  })
})
