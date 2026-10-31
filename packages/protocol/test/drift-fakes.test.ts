// IDX-730: the shape comparison behind `pnpm drift:fakes` (scripts/drift-fakes-lib.mjs), and the allow list's own rules.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script module, no types
import { applyAllow, badAllowEntries, collect, compareBuckets, messageKey, serverMessages } from '../../../scripts/drift-fakes-lib.mjs'

const build = (items: Array<[string, unknown]>, dyn: string[] = []) => {
  const b = new Map()
  for (const [k, v] of items) collect(b, k, v, dyn)
  return b
}
const ids = (f: Array<{ id: string }>) => f.map((x) => x.id)

describe('compareBuckets', () => {
  const cap = build([['session/new#result', { sessionId: 's', modes: { currentModeId: 'a', list: [{ id: 'x', kind: 'read' }] } }]])

  it('is clean when the fake has the same shape', () => {
    const fake = build([['session/new#result', { sessionId: 'other', modes: { currentModeId: 'b', list: [{ id: 'y', kind: 'read' }] } }]])
    expect(compareBuckets(cap, fake)).toEqual([])
  })
  it('names a field the fake invented, a field it never sends, and a type change', () => {
    const fake = build([['session/new#result', { sessionId: 3, extra: true, modes: { list: [{ id: 'y', kind: 'read' }] } }]])
    expect(ids(compareBuckets(cap, fake))).toEqual([
      'field-extra|session/new#result|extra',
      'field-missing|session/new#result|modes.currentModeId',
      'type-mismatch|session/new#result|sessionId',
    ])
  })
  it('compares enum values both ways, and whole message kinds', () => {
    const fake = build([['session/new#result', { sessionId: 's', modes: { currentModeId: 'a', list: [{ id: 'x', kind: 'edit' }] } }], ['other', {}]])
    const got = ids(compareBuckets(cap, fake))
    expect(got).toHaveLength(3)
    expect(got).toEqual(expect.arrayContaining(['fake-invents|other|', 'enum-invented|session/new#result|modes.list[].kind=edit', 'enum-missing|session/new#result|modes.list[].kind=read']))
    expect(ids(compareBuckets(cap, new Map()))).toEqual(['fake-never-sends|session/new#result|'])
  })
  it('ignores vendor telemetry only the capture has, but not what the fake invents inside _meta', () => {
    const c = build([['m#result', { ok: 1, _meta: { eventId: 'e' } }], ['_x.ai/noise', { a: 1 }]])
    expect(compareBuckets(c, build([['m#result', { ok: 1 }]]))).toEqual([])
    expect(ids(compareBuckets(c, build([['m#result', { ok: 1, _meta: { eventId: 'e', mine: 1 } }]])))).toEqual(['field-extra|m#result|_meta.mine'])
  })
  it('lines up dynamic keys (a model id) and honours scope and kinds', () => {
    const c = build([['result', { modelUsage: { 'a-model': { cost: 1 } }, other: 1 }]], ['modelUsage'])
    const f = build([['result', { modelUsage: { 'b-model': { cost: 2 } }, nope: 1 }]], ['modelUsage'])
    expect(compareBuckets(c, f, { scope: ['modelUsage'] })).toEqual([])
    expect(compareBuckets(c, f, { kinds: ['elsewhere'] })).toEqual([])
  })
})

describe('allow list', () => {
  const findings = [{ id: 'field-extra|k|a', text: 'a' }, { id: 'field-extra|k|b', text: 'b' }]
  it('covers by glob, reports what is left and what is stale', () => {
    const r = applyAllow(findings, [{ id: 'field-extra|k|a', reason: 'because' }, { id: 'enum-*|k|*', reason: 'never matches' }])
    expect(ids(r.failing)).toEqual(['field-extra|k|b'])
    expect(r.allowed[0].reason).toBe('because')
    expect(r.stale.map((s: { id: string }) => s.id)).toEqual(['enum-*|k|*'])
  })
  it('wants a real reason on every entry', () => {
    expect(badAllowEntries([{ id: 'x', reason: '' }, { id: 'y', reason: 'a real explanation' }])).toHaveLength(1)
  })
  it('the shipped list is well formed', () => {
    const j = JSON.parse(readFileSync(new URL('../../../scripts/drift-fakes.allow.json', import.meta.url), 'utf8'))
    expect(badAllowEntries(j.entries)).toEqual([])
    for (const e of j.entries) expect(e.id).toMatch(/^(grok|gemini|cursor|cursor-signed-out|cursor-new|claude)\|/)
  })
})

describe('capture parsing', () => {
  it('reads {dir,msg} logs per process and raw JSON-RPC lines', () => {
    const log = [
      '{"fixture":"header"}',
      '{"proc":"A","dir":"out","msg":{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}}',
      '{"proc":"A","dir":"in","msg":{"jsonrpc":"2.0","id":1,"result":{"v":1}}}',
      '{"proc":"B","dir":"in","msg":{"jsonrpc":"2.0","id":1,"result":{"v":2}}}',
    ].join('\n')
    const keys = serverMessages(log).map(({ msg, methodOfId }: { msg: unknown; methodOfId: (i: number) => string }) => messageKey(msg, methodOfId)?.key ?? null)
    expect(keys).toEqual(['initialize#result', null])
    const raw = serverMessages('{"jsonrpc":"2.0","id":2,"result":{}}', { rawMethodOfId: { 2: 'session/new' } })
    expect(messageKey(raw[0].msg, raw[0].methodOfId)?.key).toBe('session/new#result')
  })
})
