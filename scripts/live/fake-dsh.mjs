#!/usr/bin/env node
// IDX-971: a fake `dsh` (DeepSeek Harness 0.2.2-rc.1) for the live check and the driver test. NO model, NO key, NO network.
// `--version` prints the bare version; `acp` serves ACP over stdio and answers the BYTES captured from the real thing
// (packages/adapter-dsh/src/fixtures/dsh-0.2.2-rc.1-handshake.jsonl: initialize and session/new). Anything the real server would
// refuse is refused here too: a call without its required fields is -32602, an unknown method -32601, an image block is rejected
// (the real initialize says promptCapabilities.image is false), a second prompt while one runs is rejected (one prompt at a time).
// The reply, the tool step and the permission request are shaped from the harness's docs (packages/acp/acp/README.md), not captured: U.
// Env: FAKE_DSH_NOKEY=1 -> a prompt fails like a missing key (wording U). FAKE_DSH_LOG=<file> appends each received line.
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const HERE = dirname(fileURLToPath(import.meta.url))
const VERSION = '0.2.2-rc.1'
const args = process.argv.slice(2)
if (args[0] === '--version' || args[0] === '-V') { console.log(VERSION); process.exit(0) }
if (args[0] !== 'acp' && !(args[0] === '--profile' && args[1] === 'acp')) { console.error(`fake dsh: unsupported arguments ${args.join(' ')}`); process.exit(2) }

const fixture = readFileSync(join(HERE, '../../packages/adapter-dsh/src/fixtures/dsh-0.2.2-rc.1-handshake.jsonl'), 'utf8').split('\n').filter((l) => l.startsWith('< ')).map((l) => JSON.parse(l.slice(2)))
const INIT = fixture[0].result
const NEW = fixture[1].result
const MODEL_OPT = NEW.configOptions.find((o) => o.category === 'model')
const EFFORT_OPT = NEW.configOptions.find((o) => o.category === 'thought_level')
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const ok = (id, result) => out({ jsonrpc: '2.0', id, result })
const err = (id, code, message) => out({ jsonrpc: '2.0', id, error: { code, message } })
const sessions = new Map()
let nextId = 9000
const waiting = new Map()
const update = (sessionId, u) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } })
const text = (sessionId, t) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } })

async function prompt(id, p, s) {
  const blocks = p.prompt
  if (!Array.isArray(blocks) || blocks.length === 0) return err(id, -32602, 'prompt must be a non-empty array')
  for (const b of blocks) {
    if (b?.type === 'image') return err(id, -32602, 'image prompts are not supported by this route')
    if (b?.type !== 'text' || typeof b.text !== 'string') return err(id, -32602, 'unsupported content block')
  }
  if (s.busy) return err(id, -32602, 'a prompt is already running for this session')
  s.busy = id
  const said = blocks.map((b) => b.text).join('\n')
  if (process.env.FAKE_DSH_NOKEY === '1') { s.busy = null; return err(id, -32000, 'DEEPSEEK_API_KEY is not set') }
  if (/\bslow\b/.test(said)) { await new Promise((r) => { s.release = r; setTimeout(r, 15000) }); if (s.cancelled) { s.cancelled = false; s.busy = null; return ok(id, { stopReason: 'cancelled' }) } }
  if (/\bedit\b/.test(said)) {
    update(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit notes.txt', kind: 'edit', status: 'pending', locations: [{ path: join(s.cwd, 'notes.txt') }] })
    const rid = nextId++
    const answer = new Promise((r) => waiting.set(rid, r))
    out({ jsonrpc: '2.0', id: rid, method: 'session/request_permission', params: { sessionId: p.sessionId, toolCall: { toolCallId: 't1', title: 'Edit notes.txt', kind: 'edit' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } })
    const res = await answer
    const allowed = res?.outcome?.outcome === 'selected' && res.outcome.optionId === 'allow'
    update(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: allowed ? 'completed' : 'failed' })
    text(p.sessionId, allowed ? 'Edited notes.txt.' : 'Not edited.')
  } else {
    text(p.sessionId, `dsh says: ${said.slice(0, 80)} (model ${s.model[1]}, effort ${s.effort})`)
  }
  update(p.sessionId, { sessionUpdate: 'usage_update', used: 1234, size: 1000000 })
  s.busy = null
  ok(id, { stopReason: 'end_turn' })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (process.env.FAKE_DSH_LOG) appendFileSync(process.env.FAKE_DSH_LOG, `${line}\n`)
  let m
  try { m = JSON.parse(line) } catch { return err(null, -32700, 'parse error') }
  if (m.method === undefined) { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m.result) } return }
  const p = m.params ?? {}
  const s = typeof p.sessionId === 'string' ? sessions.get(p.sessionId) : undefined
  switch (m.method) {
    case 'initialize':
      if (typeof p.protocolVersion !== 'number' || typeof p.clientCapabilities !== 'object') return err(m.id, -32602, 'invalid initialize params')
      return ok(m.id, INIT)
    case 'session/new': {
      if (!isAbsolute(p.cwd ?? '') || !Array.isArray(p.mcpServers)) return err(m.id, -32602, 'cwd (absolute) and mcpServers are required')
      const sessionId = `fake-dsh-${nextId++}`
      sessions.set(sessionId, { cwd: p.cwd, model: JSON.parse(MODEL_OPT.currentValue), effort: EFFORT_OPT.currentValue, busy: null })
      return ok(m.id, { ...NEW, sessionId })
    }
    case 'session/set_config_option': {
      if (!s) return err(m.id, -32602, 'unknown session')
      if (p.configId === 'model') {
        const v = MODEL_OPT.options.flatMap((g) => g.options).find((o) => o.value === p.value)
        if (!v) return err(m.id, -32602, `not a listed model: ${String(p.value)}`)
        s.model = JSON.parse(v.value)
      } else if (p.configId === 'reasoning_effort') {
        if (!EFFORT_OPT.options.some((o) => o.value === p.value)) return err(m.id, -32602, `not a listed effort: ${String(p.value)}`)
        s.effort = p.value
      } else return err(m.id, -32602, `unknown config option ${String(p.configId)}`)
      return ok(m.id, { configOptions: NEW.configOptions.map((o) => (o.id === p.configId ? { ...o, currentValue: p.value } : o)) })
    }
    case 'session/prompt':
      if (!s) return err(m.id, -32602, 'unknown session')
      return void prompt(m.id, p, s)
    case 'session/cancel':
      if (s?.busy) { s.cancelled = true; s.release?.() }
      return
    case 'session/close': sessions.delete(p.sessionId); return ok(m.id, {})
    default: return m.id === undefined ? undefined : err(m.id, -32601, `method not found: ${m.method}`)
  }
})
