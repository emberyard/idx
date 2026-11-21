import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { AcpProcess, AcpSpawn } from '@idx/acp'
import type { DriverMessage } from '@idx/protocol/driver'
import { AGY_HARNESS, createAgyAcpDriver } from './agy-acp.js'

/** Speaks the shape captured from `agy acp` 1.4.12 (ACP server 1.5.12) on 20 Nov 2026. */
function fakeAgy(): { spawn: AcpSpawn; sent: Array<{ method?: string; params?: Record<string, unknown> }> } {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const sent: Array<{ method?: string; params?: Record<string, unknown> }> = []
  const out = (o: unknown) => stdout.write(`${JSON.stringify(o)}\n`)
  let buf = ''
  stdin.on('data', (d: Buffer) => {
    buf += String(d)
    let i = buf.indexOf('\n')
    while (i >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      const m = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> }
      sent.push(m)
      if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.12' } } })
      else if (m.method === 'session/new' || m.method === 'session/load') {
        out({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'sess-agy', modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'accept-edits' }, { id: 'auto' }, { id: 'plan' }] }, models: { currentModelId: 'gemini-3.8-flash-high', availableModels: [{ modelId: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' }] } } })
      } else if (m.method === 'session/prompt') {
        out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-agy', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } })
        out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-agy', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'read', kind: 'read', status: 'completed' } } })
        out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2, thoughtTokens: 1, cachedReadTokens: 0 } } })
      } else if (m.method === 'session/set_mode' || m.method === 'session/set_config_option' || m.method === 'session/cancel') out({ jsonrpc: '2.0', id: m.id, result: {} })
      else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} })
      i = buf.indexOf('\n')
    }
  })
  const proc = Object.assign(Object.create(null) as object, {
    stdin, stdout, stderr: null, exitCode: null as number | null,
    kill: () => { stdout.end(); return true },
    on: () => undefined,
  }) as AcpProcess
  return { sent, spawn: () => proc }
}

describe('Antigravity ACP chat', () => {
  it('starts with agy acp, streams a reply and a tool step, and resumes the agy: id', async () => {
    const fake = fakeAgy()
    const d = createAgyAcpDriver('s1', { agyPath: () => '/bin/agy', spawn: fake.spawn })
    const messages: DriverMessage[] = []
    d.events.on('message', (m) => messages.push(m))
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {}, chatOptions: { effort: 'high' } })
    expect(fake.sent[0]?.method).toBe('initialize')
    expect(fake.sent.map((s) => s.method)).toContain('session/new')
    expect(fake.sent.find((s) => s.method === 'session/set_config_option')?.params).toMatchObject({ configId: 'thought_level', value: 'high' })
    expect(d.providerSessionId).toBe('agy:sess-agy')
    await d.send({ text: 'hi' })
    expect(messages.some((m) => m.parts.some((p) => p.type === 'text' && 'text' in p && p.text === 'ok'))).toBe(true)
    expect(messages.some((m) => m.parts.some((p) => p.type === 'tool_use'))).toBe(true)
    await d.interrupt().catch(() => undefined)
    await d.stop()
    const again = fakeAgy()
    const r = createAgyAcpDriver('s1', { agyPath: () => '/bin/agy', spawn: again.spawn })
    await r.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'agy:sess-agy' })
    expect(again.sent.find((s) => s.method === 'session/load')?.params).toMatchObject({ sessionId: 'sess-agy' })
    await r.stop()
  }, 12_000)
})

describe('IDX-1269: Antigravity limit stops', () => {
  it('a quota or 429 failure gets the quota cause (the limit card), in agy\'s own words', () => {
    expect(AGY_HARNESS.classifyError?.('429 RESOURCE_EXHAUSTED: You have exhausted your capacity on this model', 'agy')).toEqual({ text: '429 RESOURCE_EXHAUSTED: You have exhausted your capacity on this model', cause: 'quota' })
    expect(AGY_HARNESS.classifyError?.('boom', 'agy')?.cause).toBeUndefined()
  })
})
