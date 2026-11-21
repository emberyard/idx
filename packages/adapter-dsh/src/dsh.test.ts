import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { DriverMessage, DriverPermission, SessionStatus } from '@idx/protocol/driver'
import { DSH_CLI } from '@idx/protocol/config'
import { createDshDriver, DSH_HARNESS, parseDshVersion } from './index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE = join(HERE, '../../../scripts/live/fake-dsh.mjs')
const FIXTURE = readFileSync(join(HERE, 'fixtures/dsh-0.2.2-rc.1-handshake.jsonl'), 'utf8').split('\n').filter((l) => l.startsWith('< ')).map((l) => JSON.parse(l.slice(2)) as { result: Record<string, unknown> })

const until = async (what: string, f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 10)) } }

function make(env: Record<string, string> = {}) {
  const d = createDshDriver('s1', {
    binaryPath: () => FAKE, quietHintMs: 60_000, handshakeTimeoutMs: 10_000, baseEnv: { PATH: process.env.PATH, ...env },
  })
  const ev = { messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined }>, permissions: [] as DriverPermission[] }
  d.events.on('message', (m) => ev.messages.push(m))
  d.events.on('status', (s) => ev.statuses.push(s))
  d.events.on('permission', (p) => ev.permissions.push(p))
  return { d, ev }
}
const reply = (ms: DriverMessage[]) => ms.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')

/** Raw lines to the fake, answers back: the fake must REJECT wrong shapes like the real server. */
function raw(lines: object[]): Promise<Array<Record<string, any>>> {
  return new Promise((resolve) => {
    const p = spawn(FAKE, ['acp'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const got: Array<Record<string, any>> = []
    let buf = ''
    p.stdout.on('data', (d) => { buf += String(d); for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { got.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) } if (got.length >= lines.length) { p.kill(); resolve(got) } })
    for (const l of lines) p.stdin.write(`${JSON.stringify(l)}\n`)
  })
}

describe('dsh config', () => {
  it('only claims what the capture showed', () => {
    expect(DSH_HARNESS.capabilities).toMatchObject({ images: false, resume: 'none', interrupt: true, midTurn: 'cancels' })
    expect(DSH_HARNESS.modes.via).toBe('none')
    expect(DSH_HARNESS.args({ mode: 'ask' })).toEqual(['acp'])
    expect(DSH_HARNESS.usage?.estimateCostUsd).toBeUndefined()
  })
  it('IDX-1269: offers only effort levels the captured reasoning_effort select listed', () => {
    const opts = (FIXTURE[1]!.result.configOptions as Array<{ id: string; options: Array<{ value: string }> }>).find((o) => o.id === DSH_CLI.effortConfigId)!
    expect(DSH_HARNESS.effort?.configId).toBe(DSH_CLI.effortConfigId)
    for (const l of DSH_HARNESS.effort!.levels) expect(opts.options.map((o) => o.value)).toContain(l)
  })
  it('reads context from usage_update and nothing else', () => {
    expect(DSH_HARNESS.usage?.fromUpdate?.({ sessionUpdate: 'usage_update', used: 5, size: 100 } as never)).toEqual({ contextTokens: 5, contextWindow: 100 })
    expect(DSH_HARNESS.usage?.fromUpdate?.({ sessionUpdate: 'plan' } as never)).toBeUndefined()
  })
  it('turns a missing-key error into the plain key hint', () => {
    expect(DSH_HARNESS.classifyError?.('DEEPSEEK_API_KEY is not set', 'dsh')).toMatchObject({ cause: 'not_signed_in', text: DSH_CLI.signInHint('dsh') })
    expect(DSH_HARNESS.classifyError?.('boom', 'dsh')).toEqual({ text: 'boom', cause: undefined })
    // IDX-1269: DeepSeek's documented limit errors (not seen live: dsh needs the user's own key) reach the limit card.
    expect(DSH_HARNESS.classifyError?.('402 - Insufficient Balance', 'dsh')?.cause).toBe('rate_limit')
    expect(DSH_HARNESS.classifyError?.('429 - Rate Limit Reached', 'dsh')?.cause).toBe('rate_limit')
  })
  it('parses the version the CLI printed', () => {
    expect(parseDshVersion('0.2.2-rc.1\n')).toBe('0.2.2-rc.1')
    expect(parseDshVersion('grok 1.0.67')).toBeUndefined()
  })
  it('says Preview and warns in one plain line', () => {
    expect(DSH_CLI.previewLabel).toBe('Preview')
    expect(DSH_CLI.previewWarning).toMatch(/may change/)
  })
})

describe('fake dsh', () => {
  it('answers initialize and session/new with the captured bytes', async () => {
    const [i, n] = await raw([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } },
      { jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: '/tmp', mcpServers: [] } },
    ])
    expect(i!.result).toEqual(FIXTURE[0]!.result)
    const { sessionId, ...rest } = n!.result
    expect(typeof sessionId).toBe('string')
    const { sessionId: _s, ...captured } = FIXTURE[1]!.result
    expect(rest).toEqual(captured)
  })
  it('rejects wrong shapes', async () => {
    const r = await raw([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: 'relative', mcpServers: [] } },
      { jsonrpc: '2.0', id: 3, method: 'session/new', params: { cwd: '/tmp' } },
      { jsonrpc: '2.0', id: 4, method: 'session/load', params: {} },
    ])
    expect(r.map((x) => x.error?.code)).toEqual([-32602, -32602, -32602, -32601])
  })
})

describe('DeepSeek Harness driver on the fake', () => {
  it('starts, lists the captured model, streams a reply and reports context', async () => {
    const { d, ev } = make()
    try {
      await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
      const models = await d.supportedModels()
      expect(models.map((m) => m.displayName)).toEqual(['deepseek-v4-flash'])
      await d.send({ text: 'hello' })
      await until('done', () => d.status === 'done')
      expect(reply(ev.messages)).toContain('dsh says: hello')
      const turn = ev.messages.find((m) => m.role === 'system')!
      expect(turn.parts.find((p) => p.type === 'context')).toMatchObject({ usedTokens: 1234, maxTokens: 1_000_000 })
    } finally { await d.stop?.() }
  })
  it('Ask shows a card, Bypass reaches the session layer', async () => {
    const { d, ev } = make()
    try {
      await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
      await d.send({ text: 'please edit it' })
      await until('card', () => ev.permissions.length === 1)
      d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
      await until('done', () => d.status === 'done')
      expect(reply(ev.messages)).toContain('Edited notes.txt.')
      await d.setMode('bypass')
      const sent = d.send({ text: 'edit again' })
      // Bypass is answered by the session layer (Bypass policy), so the driver surfaces the request instead of answering it itself.
      await until('second card', () => ev.permissions.length === 2)
      d.answerPermission(ev.permissions[1]!.id, { decision: 'allow' })
      await sent
      await until('done again', () => ev.messages.filter((m) => m.role === 'system').length >= 2)
    } finally { await d.stop?.() }
  })
  it('refuses to resume and says why', async () => {
    const { d } = make()
    await expect(d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'x' })).rejects.toThrow(/cannot be resumed/)
  })
  it('a missing key ends the turn with the key hint', async () => {
    const { d, ev } = make({ FAKE_DSH_NOKEY: '1' })
    try {
      await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
      await d.send({ text: 'hi' })
      await until('stopped', () => ev.statuses.some((s) => (s.detail ?? '').includes('DeepSeek API key')))
    } finally { await d.stop?.() }
  })
})
