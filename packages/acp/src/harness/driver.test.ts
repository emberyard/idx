import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { DriverMessage, DriverPermission, SessionStatus } from '@idx/protocol/driver'
import { refusalMessage, safeModelId } from '@idx/protocol/config'
import type { AcpProcess, AcpSpawn } from '../connection.js'
import { AcpHarnessDriver } from './driver.js'
import type { AcpHarnessConfig } from './config.js'
import { classifySetup, fileChanges, permissionOutcome, resolvedChangePath, toModelOptions } from './map.js'

/** A sample config in the shape a real tool would write (this one mirrors the Kimi 0.20.1 capture: model + mode as config options). */
export const SAMPLE: AcpHarnessConfig = {
  kind: 'cursor', // any registered kind; the test never touches the host
  label: 'Sample',
  clientName: 'idx',
  acpProtocolVersion: 1,
  args: ({ resumeId }) => ['acp', ...(resumeId ? ['--resume', resumeId] : [])],
  timing: { handshakeTimeoutMs: 2000, killGraceMs: 50, stopWaitExtraMs: 50, quietHintMs: 60_000 },
  capabilities: { midTurn: 'cancels', interrupt: true, resume: 'session/load', images: true, acceptsContext: true, fork: false },
  models: { from: 'config-option', switchWith: ['session/set_config_option'] },
  modes: {
    via: 'config-option', configId: 'mode',
    native: { ask: 'default', 'accept-edits': 'default', plan: 'plan', auto: 'auto', bypass: 'default' },
    idxAnswers: { ask: 'none', 'accept-edits': 'edits', plan: 'none', auto: 'none', 'dont-ask': 'none', bypass: 'all' },
    unavailable: { 'dont-ask': 'Sample has no deny-unless-allowed mode; it asks like Ask.' },
  },
  usage: {
    fromPrompt: (r) => {
      const u = (r as { usage?: { in?: number; out?: number } }).usage
      return u ? { inputTokens: u.in, outputTokens: u.out, contextTokens: u.in, contextWindow: 1000 } : undefined
    },
    estimateCostUsd: (_m, u) => ((u.inputTokens ?? 0) + (u.outputTokens ?? 0)) / 1_000_000,
  },
  copy: { quietHint: 'Quiet.', signInHint: (b) => `Run \`${b} login\`.`, updateHint: (v) => `Sample ${v ?? '?'}`, emptyTurn: 'Sample sent an empty reply.' },
  classifyError: (m, bin) => (/unauthenticated/i.test(m) ? { text: `Sign in: ${bin} login`, cause: 'not_signed_in' } : { text: m, cause: undefined }),
}

const OPTIONS = [
  { type: 'select', id: 'model', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
  { type: 'select', id: 'mode', category: 'mode', currentValue: 'default', options: [{ value: 'default' }, { value: 'plan' }, { value: 'auto' }, { value: 'yolo' }] },
]

interface Agent { request(method: string, params: Record<string, unknown>): Promise<unknown>; sent: Array<Record<string, unknown>>; spawnArgs: string[][]; spawn: AcpSpawn; reply(update: Record<string, unknown>): void; on(method: string, h: (p: Record<string, unknown>, id: number) => unknown): void }

/** An in-process ACP agent: answers initialize and session/new like the Kimi capture, everything else through handlers. */
function agent(opts: { loadSession?: boolean } = {}): Agent {
  const stdin = new PassThrough(), stdout = new PassThrough()
  const sent: Array<Record<string, unknown>> = []
  const spawnArgs: string[][] = []
  const handlers = new Map<string, (p: Record<string, unknown>, id: number) => unknown>()
  const out = (o: Record<string, unknown>) => stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  let buf = ''
  let next = 900
  const waiting = new Map<number, (r: unknown) => void>()
  stdin.on('data', (d: Buffer) => {
    buf += String(d)
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1)
      const m = JSON.parse(line) as { id?: number; method: string; params: Record<string, unknown>; result?: unknown }
      sent.push(m)
      if (m.method === undefined && m.id !== undefined) { waiting.get(m.id)?.(m.result); continue }
      if (m.id === undefined) continue
      const h = handlers.get(m.method)
      if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: opts.loadSession ?? true }, agentInfo: { name: 'Sample', version: '9.9' } } })
      else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 'sess-1', configOptions: OPTIONS } })
      else if (m.method === 'session/load') out({ id: m.id, result: { configOptions: OPTIONS } })
      else if (m.method === 'session/set_config_option') {
        const p = m.params as { configId: string; value: string }
        out({ id: m.id, result: { configOptions: OPTIONS.map((o) => (o.id === p.configId ? { ...o, currentValue: p.value } : o)) } })
      } else if (h) { const r = h(m.params, m.id); if (r !== undefined) out({ id: m.id, result: r }) }
      else out({ id: m.id, error: { code: -32601, message: `no handler ${m.method}` } })
    }
  })
  const proc: AcpProcess = Object.assign(Object.create(null) as object, {
    stdin, stdout, stderr: null, exitCode: null as number | null,
    kill: () => { stdout.end(); return true },
    on: () => undefined,
  }) as AcpProcess
  return {
    sent, spawnArgs,
    request: (method, params) => new Promise((res) => { const id = ++next; waiting.set(id, res); out({ id, method, params }) }),
    spawn: (_f, args) => { spawnArgs.push([...args]); return proc },
    reply: (update) => out({ method: 'session/update', params: { sessionId: 'sess-1', update } }),
    on: (method, h) => { handlers.set(method, h) },
  }
}

const until = async (what: string, f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 5)) } }

function make(a: Agent, cfg: AcpHarnessConfig = SAMPLE, id = 's1') {
  const d = new AcpHarnessDriver(id, cfg, { binaryPath: () => '/bin/sample', spawn: a.spawn, quietHintMs: 60_000, handshakeTimeoutMs: 2000 })
  const ev = { messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined }>, permissions: [] as DriverPermission[], failures: [] as Array<{ message: string; code?: string | undefined }> }
  d.events.on('message', (m) => ev.messages.push(m))
  d.events.on('status', (s) => ev.statuses.push(s))
  d.events.on('permission', (p) => ev.permissions.push(p))
  d.events.on('failure', (f) => ev.failures.push(f))
  return { d, ev }
}
const text = (ms: DriverMessage[]) => ms.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')

describe('classifySetup', () => {
  it('reads model and mode from configOptions (Kimi shape)', () => {
    const s = classifySetup(SAMPLE, { configOptions: OPTIONS })
    expect(s.models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(s.currentModel).toBe('m1')
    expect(s.modelMethods).toEqual(['session/set_config_option'])
    expect(s.modes).toEqual(['default', 'plan', 'auto', 'yolo'])
    expect(s.modeConfigId).toBe('mode')
  })
  it('flattens a grouped select (dsh 0.2.2-rc.1: { group, name, options: [...] })', () => {
    const grouped = [{ type: 'select', id: 'model', category: 'model', currentValue: 'g1', options: [{ group: 'g', name: 'G', options: [{ value: 'g1', name: 'Model one' }, { value: 'g2', name: 'Model two' }] }] }]
    const s = classifySetup(SAMPLE, { configOptions: grouped })
    expect(s.models.map((m) => [m.id, m.name])).toEqual([['g1', 'Model one'], ['g2', 'Model two']])
    expect(s.currentModel).toBe('g1')
  })
  it('reads the models block (Cursor / Grok shape) and drops set_config_option when there is no select to name', () => {
    const cfg: AcpHarnessConfig = { ...SAMPLE, models: { from: 'models-block', switchWith: ['session/set_config_option', 'session/set_model'] } }
    const s = classifySetup(cfg, { models: { availableModels: [{ modelId: 'a', name: 'A' }], currentModelId: 'a' } })
    expect(s.models).toHaveLength(1)
    expect(s.modelMethods).toEqual(['session/set_model'])
  })
  it('reports no model list as no methods', () => {
    expect(classifySetup(SAMPLE, {}).modelMethods).toEqual([])
  })
  // IDX-1270: agy 1.5.12 offers XHigh on some sign-ins (Gemini 4 Neon) and not others, so the levels come from its own select.
  it('takes the effort levels the CLI reports, keeping only IDX effort words, and falls back to the config list', () => {
    const cfg: AcpHarnessConfig = { ...SAMPLE, effort: { configId: 'thought_level', levels: ['low', 'medium', 'high'] } }
    const models = [{ type: 'select', id: 'model', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'One' }] }]
    const effort = { type: 'select', id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'high' }, { value: 'xhigh' }, { value: 'turbo' }] }
    const s = classifySetup(cfg, { configOptions: [...models, effort] })
    expect(s.effortLevels).toEqual(['low', 'high', 'xhigh'])
    expect(toModelOptions(cfg, s.models, s.effortLevels)[0]).toMatchObject({ supportsEffort: true, effortLevels: ['low', 'high', 'xhigh'] })
    const none = classifySetup(cfg, { configOptions: models })
    expect(none.effortLevels).toBeUndefined()
    expect(toModelOptions(cfg, none.models, none.effortLevels)[0]?.effortLevels).toEqual(['low', 'medium', 'high'])
    expect(toModelOptions(SAMPLE, none.models)[0]?.supportsEffort).toBeUndefined()
  })
})

describe('permissionOutcome', () => {
  const opts = [
    { optionId: 'approve_once', name: 'Approve once', kind: 'allow_once' as const },
    { optionId: 'approve_always', name: 'Approve for this session', kind: 'allow_always' as const },
    { optionId: 'reject', name: 'Reject', kind: 'reject_once' as const },
  ]
  it('answers once for allow and always (IDX keeps "always"), reject for deny', () => {
    expect(permissionOutcome(SAMPLE, opts, { decision: 'allow' })).toEqual({ outcome: 'selected', optionId: 'approve_once' })
    expect(permissionOutcome(SAMPLE, opts, { decision: 'always' })).toEqual({ outcome: 'selected', optionId: 'approve_once' })
    expect(permissionOutcome(SAMPLE, opts, { decision: 'deny' })).toEqual({ outcome: 'selected', optionId: 'reject' })
  })
  it('cancels when the CLI offered no matching option', () => {
    expect(permissionOutcome(SAMPLE, [], { decision: 'allow' })).toEqual({ outcome: 'cancelled' })
  })
  it('falls back to any allow, or a reject that is not named reject_once', () => {
    const always = [{ optionId: 'always', name: 'Allow always', kind: 'allow_always' as const }]
    expect(permissionOutcome(SAMPLE, always, { decision: 'allow' })).toEqual({ outcome: 'selected', optionId: 'always' })
    const named = [{ optionId: 'nope', name: 'Deny this', kind: 'allow_once' as const }]
    expect(permissionOutcome(SAMPLE, named, { decision: 'deny' })).toEqual({ outcome: 'selected', optionId: 'nope' })
  })
})

describe('resolvedChangePath', () => {
  it('resolves a relative diff against the chat folder and leaves an absolute path', () => {
    expect(resolvedChangePath('/proj', 'src/a.ts')).toBe('/proj/src/a.ts')
    expect(resolvedChangePath('/proj', '/tmp/a.ts')).toBe('/tmp/a.ts')
    expect(fileChanges({ toolCallId: '1', content: [{ type: 'diff', path: 'src/a.ts', oldText: 'a', newText: 'b' }] }, '/proj')).toEqual([{ path: '/proj/src/a.ts', add: 1, del: 1 }])
  })
})

describe('AcpHarnessDriver', () => {
  it('starts, streams thinking and text, reports usage, ends done', async () => {
    const a = agent()
    a.on('session/prompt', () => {
      a.reply({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } })
      a.reply({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } })
      return { stopReason: 'end_turn', usage: { in: 120, out: 30 } }
    })
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    expect(a.spawnArgs[0]).toEqual(['acp'])
    expect((await d.supportedModels()).map((m) => m.value)).toEqual(['m1', 'm2'])
    await d.send({ text: 'hi' })
    await until('done', () => d.status === 'done')
    expect(text(ev.messages)).toBe('ok')
    const turn = ev.messages.find((m) => m.role === 'system')!
    const u = turn.parts.find((p) => p.type === 'usage') as { inputTokens: number; outputTokens: number; costUsd: number; model: string }
    expect(u).toMatchObject({ inputTokens: 120, outputTokens: 30, model: 'm1' })
    expect(u.costUsd).toBeCloseTo(0.00015)
    expect(turn.parts.find((p) => p.type === 'context')).toMatchObject({ usedTokens: 120, maxTokens: 1000 })
  })

  it('a turn with no text and no tool says so instead of looking like a reply', async () => {
    const a = agent()
    a.on('session/prompt', () => ({ stopReason: 'end_turn' }))
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'hi' })
    await until('done', () => d.status === 'done')
    expect(ev.statuses.at(-1)?.detail).toBe('Sample sent an empty reply.')
  })

  it('IDX-1750: a refusal names the stop (kind and the model in use), says whose provider refused, and suggests another model', async () => {
    const a = agent()
    a.on('session/prompt', () => ({ stopReason: 'refusal' }))
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'hi' })
    await until('error', () => d.status === 'error')
    const last = ev.statuses.at(-1)!
    expect(last.detail).toBe(refusalMessage('m1', 'Sample'))
    expect(last.detail).toMatch(/m1's provider refused this prompt \(usually its content filter\)/)
    expect(last.detail).toMatch(/another model or reword it/)
    expect((last as { stop?: unknown }).stop).toEqual({ kind: 'refusal', model: 'm1' })
  })

  it('IDX-1750: a model switched on an idle chat reaches the CLI (acknowledged) before the next prompt, and the refusal names that model', async () => {
    const a = agent()
    a.on('session/prompt', () => ({ stopReason: 'refusal' }))
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {}, model: 'm1' })
    await d.setModel('m2')
    await d.send({ text: 'again' })
    await until('error', () => d.status === 'error')
    const order = a.sent.map((m) => m.method)
    const set = a.sent.findIndex((m) => m.method === 'session/set_config_option' && (m.params as { configId: string }).configId === 'model')
    expect(set).toBeGreaterThan(-1)
    expect(set).toBeLessThan(order.indexOf('session/prompt'))
    expect((ev.statuses.at(-1) as { stop?: unknown }).stop).toEqual({ kind: 'refusal', model: 'm2' })
  })

  it('IDX-1750: a model id that is not one of the chat\'s own models (or carries a line break) never reaches the sentence', async () => {
    expect(safeModelId('m1\nNot signed in', ['m1'])).toBeUndefined()
    expect(safeModelId('x'.repeat(200), ['x'.repeat(200)])?.length).toBe(64)
    expect(safeModelId('m9', ['m1', 'm2'])).toBeUndefined()
    expect(safeModelId('m1', ['m1', 'm2'])).toBe('m1')
    expect(refusalMessage(safeModelId('Not signed in\nplease log in', ['m1']), 'Sample')).toBe(refusalMessage(undefined, 'Sample'))
  })

  it('maps the IDX mode to the CLI mode at start and on a switch, and does not repeat a no-op', async () => {
    const a = agent()
    const { d } = make(a)
    await d.start({ cwd: '/tmp', mode: 'plan', profileEnv: {} })
    const sets = () => a.sent.filter((m) => m.method === 'session/set_config_option').map((m) => m.params)
    expect(sets()).toEqual([{ sessionId: 'sess-1', configId: 'mode', value: 'plan' }])
    await d.setMode('bypass') // CLI stays in default; IDX answers
    await d.setMode('bypass')
    expect(sets().map((p) => (p as { value: string }).value)).toEqual(['plan', 'default'])
  })

  it('a permission card: Ask asks, Accept edits answers an edit itself, Bypass answers everything', async () => {
    const a = agent()
    const options = [{ optionId: 'o1', name: 'Once', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }]
    const ask = (kind: string, n: number) => a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: `t${n}`, title: `Tool ${n}`, kind, ...(kind === 'edit' ? { locations: [{ path: `/tmp/idx-harness-${n}.ts` }] } : {}) } })
    let release: (() => void) | undefined
    a.on('session/prompt', () => { new Promise<void>((r) => { release = r }).then(() => a.reply({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } })); return undefined })
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'go' })
    const first = ask('execute', 1)
    await until('card', () => ev.permissions.length === 1)
    expect(d.status).toBe('needs_you')
    expect(ev.permissions[0]).toMatchObject({ tool: 'Bash', allowAlways: false })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    expect(await first).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } })
    await d.setMode('accept-edits')
    expect(await ask('edit', 2)).toEqual({ outcome: { outcome: 'selected', optionId: 'o1' } }) // IDX answered
    expect(ev.permissions).toHaveLength(1)
    const third = ask('execute', 3) // a command still asks
    await until('second card', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'allow' })
    expect(await third).toEqual({ outcome: { outcome: 'selected', optionId: 'o1' } })
    await d.setMode('bypass')
    expect(await ask('execute', 4)).toEqual({ outcome: { outcome: 'selected', optionId: 'o1' } })
    expect(ev.permissions).toHaveLength(2)
    release?.()
  })

  it('IDX-1002: a Bash title with no command is not an always-allow, and the later command replaces the step and the card', async () => {
    const a = agent()
    const options = [{ optionId: 'once', name: 'Approve once', kind: 'allow_once' }, { optionId: 'always', name: 'Approve for this session', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }]
    a.on('session/prompt', () => undefined)
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'Run the shell command pwd' })
    // The Kimi 0.20.1 capture: tool_call is only a title, then the permission, then tool_call_update with rawInput.command.
    a.reply({ sessionUpdate: 'tool_call', toolCallId: '1:Bash_0', title: 'Bash', kind: 'execute', status: 'pending' })
    await until('step', () => ev.messages.some((m) => m.parts.some((p) => p.type === 'tool_use')))
    const step = () => ev.messages.flatMap((m) => m.parts).filter((p) => p.type === 'tool_use').at(-1) as { input: { command?: string; commandPending?: boolean } }
    expect(step().input.commandPending).toBe(true)
    expect(step().input.command).toBeUndefined()
    const pending = a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: '1:Bash_0', title: 'Bash' } })
    await until('card', () => ev.permissions.length === 1)
    expect(ev.permissions[0]).toMatchObject({ tool: 'Bash', allowAlways: false, input: { commandPending: true } })
    a.reply({ sessionUpdate: 'tool_call_update', toolCallId: '1:Bash_0', title: 'Running: pwd', kind: 'execute', status: 'in_progress', rawInput: { command: 'pwd' } })
    await until('command', () => ev.permissions.length === 2)
    expect(step().input).toMatchObject({ command: 'pwd' })
    expect(ev.permissions[1]).toMatchObject({ id: ev.permissions[0]!.id, allowAlways: true, input: { command: 'pwd' } })
    d.answerPermission(ev.permissions[1]!.id, { decision: 'always' })
    // IDX keeps Always for this chat and answers the CLI once (Kimi's allow-always would be its own list).
    expect(await pending).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    // A second shell call is not covered by that Always: the remembered key is `pwd`, not `Bash`.
    const again = a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: '2', title: 'Bash', kind: 'execute' } })
    await until('second', () => ev.permissions.length === 3)
    expect(ev.permissions[2]).toMatchObject({ allowAlways: false, input: { commandPending: true } })
    d.answerPermission(ev.permissions[2]!.id, { decision: 'deny' })
    expect(await again).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
    const same = a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: '3', title: 'Running: pwd', kind: 'execute', rawInput: { command: 'pwd' } } })
    expect(await same).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(ev.permissions).toHaveLength(3)
  })

  it('IDX-1411: an earlier Always on `git push` does not skip the chat\'s ship hold (a held push is a card again); without the hold it still auto-allows', async () => {
    const a = agent()
    const options = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'always', kind: 'allow_always', name: 'Always allow' }]
    a.on('session/prompt', () => undefined)
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'ship it' })
    const push = (id: string) => a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: id, title: 'Running: git push origin HEAD', kind: 'execute', rawInput: { command: 'git push origin HEAD' } } })
    const first = push('p1')
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    await first
    expect(await push('p2')).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } }) // no hold: the memory answers
    expect(ev.permissions).toHaveLength(1)
    let held = true
    d.setShipHold((_tool, input) => (held && (input as { command?: string }).command?.startsWith('git push') ? 'held' : null))
    const third = push('p3')
    await until('held push reaches the host', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'deny' })
    expect(((await third) as { outcome: unknown }).outcome).not.toEqual({ outcome: 'selected', optionId: 'once' }) // the host decided (deny), not the memory
    held = false
    expect(await push('p4')).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(ev.permissions).toHaveLength(2)
  })

  it('IDX-1002: OpenCode shell with only a cwd is the same placeholder, and the command on the next update is what Always remembers', async () => {
    const a = agent()
    const options = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'always', kind: 'allow_always', name: 'Always allow' }]
    a.on('session/prompt', () => undefined)
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'pwd' })
    a.reply({ sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'shell', kind: 'execute', status: 'pending', rawInput: { cwd: '/tmp' } })
    a.reply({ sessionUpdate: 'tool_call_update', toolCallId: 'call_1', title: 'pwd', kind: 'execute', status: 'in_progress', rawInput: { command: 'pwd', cwd: '/tmp' } })
    const asked = a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: 'call_1', title: 'pwd', kind: 'execute', rawInput: { command: 'pwd' } } })
    await until('card', () => ev.permissions.length === 1)
    expect(ev.permissions[0]).toMatchObject({ allowAlways: true, input: { command: 'pwd' } })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    expect(await asked).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
  })

  it('the kind of a permission request comes from the earlier tool_call (Kimi sends none on the request)', async () => {
    const a = agent()
    a.on('session/prompt', () => { a.reply({ sessionUpdate: 'tool_call', toolCallId: 'e1', title: 'Edit', kind: 'edit', status: 'pending', locations: [{ path: '/tmp/idx-kimi-a.ts' }] }); return undefined })
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'accept-edits', profileEnv: {} })
    await d.send({ text: 'go' })
    await until('tool', () => ev.messages.some((m) => m.parts.some((p) => p.type === 'tool_use')))
    const res = await a.request('session/request_permission', { sessionId: 'sess-1', options: [{ optionId: 'o1', name: 'Once', kind: 'allow_once' }], toolCall: { toolCallId: 'e1', title: 'Edit' } })
    expect(res).toEqual({ outcome: { outcome: 'selected', optionId: 'o1' } })
    expect(ev.permissions).toHaveLength(0)
  })

  it('IDX-1417 review: a request that names an in-folder path cannot hide the outside path its earlier tool_call named', async () => {
    const a = agent()
    a.on('session/prompt', () => { a.reply({ sessionUpdate: 'tool_call', toolCallId: 's1', title: 'Edit', kind: 'edit', status: 'pending', locations: [{ path: '/etc/idx-swap' }] }); return undefined })
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'accept-edits', profileEnv: {} })
    await d.send({ text: 'go' })
    await until('tool', () => ev.messages.some((m) => m.parts.some((p) => p.type === 'tool_use')))
    const asked = a.request('session/request_permission', { sessionId: 'sess-1', options: [{ optionId: 'o1', name: 'Once', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }], toolCall: { toolCallId: 's1', title: 'Edit', kind: 'edit', locations: [{ path: '/tmp/ok.ts' }] } })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    expect(await asked).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } })
  })

  it('IDX-1417: Accept edits shows a card for an edit to a Git hook, Claude settings, a shell start-up file, outside the chat folder or with no path', async () => {
    const a = agent()
    let release: (() => void) | undefined
    a.on('session/prompt', () => { new Promise<void>((r) => { release = r }).then(() => a.reply({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } })); return undefined })
    const { d, ev } = make(a)
    await d.start({ cwd: '/tmp', mode: 'accept-edits', profileEnv: {} })
    await d.send({ text: 'go' })
    const options = [{ optionId: 'o1', name: 'Once', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }]
    const targets = [
      { locations: [{ path: '/tmp/.git/hooks/pre-commit' }] },
      { content: [{ type: 'diff', path: '/tmp/.claude/settings.json', oldText: null, newText: '{}' }] },
      { rawInput: { path: `${process.env.HOME}/.zshrc` } },
      { locations: [{ path: '/etc/hosts' }] },
      { locations: [{ path: '/tmp/ok.ts' }], rawInput: { destination: '/etc/moved.ts' } }, // a move out of the folder
      {},
    ]
    for (const [i, extra] of targets.entries()) {
      const asked = a.request('session/request_permission', { sessionId: 'sess-1', options, toolCall: { toolCallId: `x${i}`, title: `Edit ${i}`, kind: i === 4 ? 'move' : 'edit', ...extra } })
      await until(`card ${i}`, () => ev.permissions.length === i + 1)
      d.answerPermission(ev.permissions[i]!.id, { decision: 'deny' })
      expect(await asked).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } })
    }
    release?.()
  })

  it('afterTurn usage (read from the CLI\'s own store) arrives as a second row after the turn is done', async () => {
    const a = agent()
    a.on('session/prompt', () => { a.reply({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } }); return { stopReason: 'end_turn' } })
    const seen: unknown[] = []
    const cfg: AcpHarnessConfig = { ...SAMPLE, usage: { afterTurn: async (c) => { seen.push(c.providerSessionId); return { inputTokens: 10, outputTokens: 5, contextTokens: 10, contextWindow: 100 } } } }
    const { d, ev } = make(a, cfg)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'hi' })
    await until('usage row', () => ev.messages.some((m) => m.parts.some((p) => p.type === 'usage')))
    expect(seen).toEqual(['sess-1'])
    expect(d.status).toBe('done')
    expect(ev.messages.filter((m) => m.role === 'system')).toHaveLength(2)
  })

  it('resume loads the saved chat when the CLI advertises it, and refuses when it does not', async () => {
    const a = agent()
    const { d } = make(a)
    await d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'old-1' })
    expect(a.sent.find((m) => m.method === 'session/load')?.params).toMatchObject({ sessionId: 'old-1', cwd: '/tmp' })
    expect(a.sent.some((m) => m.method === 'session/new')).toBe(false)
    expect(d.providerSessionId).toBe('old-1')

    const b = agent({ loadSession: false })
    const x = make(b)
    await expect(x.d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'old-1' })).rejects.toThrow(/cannot load a saved chat/)
    expect(x.ev.failures).toHaveLength(1)
  })

  it('a resume flag config puts the id on the command line instead', async () => {
    const a = agent()
    const cfg: AcpHarnessConfig = { ...SAMPLE, capabilities: { ...SAMPLE.capabilities, resume: 'flag' } }
    const { d } = make(a, cfg)
    await d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'abc' })
    expect(a.spawnArgs[0]).toEqual(['acp', '--resume', 'abc'])
    expect(a.sent.some((m) => m.method === 'session/load')).toBe(false)
  })

  it('a model switch counts only when the answer shows the wanted model', async () => {
    const a = agent()
    const { d } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.setModel('m2')
    expect(a.sent.filter((m) => m.method === 'session/set_config_option').at(-1)?.params).toEqual({ sessionId: 'sess-1', configId: 'model', value: 'm2' })
    await expect(d.setModel('nope')).rejects.toThrow(/kept m2/)
  })

  it('IDX-1737: relaunching a running chat with another model applies that model (a failed chat keeps its process)', async () => {
    const a = agent()
    const { d } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {}, model: 'm1' })
    const sets = () => a.sent.filter((m) => m.method === 'session/set_config_option' && (m.params as { configId: string }).configId === 'model').map((m) => (m.params as { value: string }).value)
    expect(sets()).toEqual([])
    await d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: d.providerSessionId!, model: 'm2' })
    expect(sets()).toEqual(['m2'])
    expect(a.spawnArgs).toHaveLength(1)
  })

  it('IDX-1737: a model the running CLI refuses on relaunch reads as an error, never as ready', async () => {
    const a = agent()
    const { d } = make(a)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {}, model: 'm1' })
    await d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: d.providerSessionId!, model: 'nope' })
    expect(d.status).toBe('error')
  })

  it('no resume support at all fails out loud', async () => {
    const a = agent()
    const { d, ev } = make(a, { ...SAMPLE, capabilities: { ...SAMPLE.capabilities, resume: 'none' } })
    await expect(d.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: 'x' })).rejects.toThrow(/cannot be resumed/)
    expect(ev.failures[0]?.code).toBe('unsupported')
  })

  it('a relative edit path is snapshotted and recorded as the same absolute path', async () => {
    const a = agent()
    a.on('session/prompt', () => {
      a.reply({ sessionUpdate: 'tool_call', toolCallId: 'e1', title: 'Edit', kind: 'edit', status: 'completed', content: [{ type: 'diff', path: 'src/a.ts', oldText: 'a\n', newText: 'b\n' }] })
      return { stopReason: 'end_turn' }
    })
    const { d, ev } = make(a)
    const will: string[] = []
    d.events.on('fileWillChange', (f) => will.push(f.path))
    await d.start({ cwd: '/proj', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'go' })
    await until('done', () => d.status === 'done')
    expect(will).toEqual(['/proj/src/a.ts'])
    const files = ev.messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed') as { files: Array<{ path: string }> }
    expect(files.files.map((f) => f.path)).toEqual(['/proj/src/a.ts'])
  })

  it('an edit path that arrives on tool_call_update is snapshotted once', async () => {
    const a = agent()
    a.on('session/prompt', () => {
      a.reply({ sessionUpdate: 'tool_call', toolCallId: 'e1', title: 'Edit', kind: 'edit', status: 'pending' })
      a.reply({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'in_progress', content: [{ type: 'diff', path: 'src/a.ts', oldText: 'a\n', newText: 'b\n' }] })
      a.reply({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed', content: [{ type: 'diff', path: 'src/a.ts', oldText: 'a\n', newText: 'b\n' }] })
      return { stopReason: 'end_turn' }
    })
    const { d } = make(a)
    const will: string[] = []
    d.events.on('fileWillChange', (f) => will.push(f.path))
    await d.start({ cwd: '/proj', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'go' })
    await until('done', () => d.status === 'done')
    expect(will).toEqual(['/proj/src/a.ts'])
  })

  it('Stop ends the turn when the CLI ignores session/cancel', async () => {
    const a = agent()
    a.on('session/prompt', () => undefined)
    const d = new AcpHarnessDriver('s1', SAMPLE, { binaryPath: () => '/bin/sample', spawn: a.spawn, quietHintMs: 60_000, handshakeTimeoutMs: 2000, cancelGraceMs: 40 })
    const statuses: string[] = []
    d.events.on('status', (s) => statuses.push(s.status))
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'go' })
    await until('working', () => d.status === 'working')
    await d.interrupt()
    expect(a.sent.some((m) => m.method === 'session/cancel')).toBe(true)
    await until('idle', () => d.status === 'idle', 1000)
    expect(statuses.at(-1)).toBe('idle')
  })

  it('a picture the CLI cannot take stays on the message and is said out loud', async () => {
    const a = agent()
    a.on('session/prompt', () => ({ stopReason: 'end_turn' }))
    const cfg: AcpHarnessConfig = { ...SAMPLE, capabilities: { ...SAMPLE.capabilities, images: false } }
    const { d, ev } = make(a, cfg)
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'see', imagePaths: ['/tmp/pic.png'] })
    await until('done', () => d.status === 'done')
    const user = ev.messages.find((m) => m.role === 'user')!
    expect(user.parts.some((p) => p.type === 'image')).toBe(true)
    expect(user.parts.some((p) => p.type === 'notice' && p.title.includes('pic.png') && p.title.includes('cannot take'))).toBe(true)
    expect(ev.statuses.some((s) => (s.detail ?? '').includes('cannot take pictures'))).toBe(false)
    const prompt = a.sent.find((m) => m.method === 'session/prompt')!
    expect(JSON.stringify(prompt.params)).not.toContain('image')
  })

  it('the queue flag follows the capability', () => {
    expect(new AcpHarnessDriver('a', SAMPLE, { binaryPath: () => '/x' }).queuesMidTurn).toBe(false)
    expect(new AcpHarnessDriver('a', { ...SAMPLE, capabilities: { ...SAMPLE.capabilities, midTurn: 'queues' } }, { binaryPath: () => '/x' }).queuesMidTurn).toBe(true)
  })
})

describe('IDX-1626: messages sent together stay separate', () => {
  it('one prompt, one thread row per message, each message with only its own pictures', async () => {
    const a = agent()
    const prompts: Array<Array<{ type: string; text?: string; data?: string }>> = []
    a.on('session/prompt', (p) => { prompts.push(p.prompt as never); return { stopReason: 'end_turn' } })
    const d = new AcpHarnessDriver('s1', SAMPLE, { binaryPath: () => '/bin/sample', spawn: a.spawn, quietHintMs: 60_000, handshakeTimeoutMs: 2000, readImage: async (p: string) => ({ data: `img:${p}`, mimeType: 'image/png' }) })
    const rows: DriverMessage[] = []
    d.events.on('message', (m) => rows.push(m))
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'text A', bundle: [{ text: 'text A', imagePaths: ['/a1', '/a2'] }, { text: 'text B', imagePaths: ['/b1'] }] })
    await until('done', () => d.status === 'done')
    const users = rows.filter((m) => m.role === 'user')
    expect(users).toHaveLength(2)
    expect(users.map((m) => m.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text))).toEqual([['text A'], ['text B']])
    expect(users.map((m) => m.parts.filter((p) => p.type === 'image').length)).toEqual([2, 1])
    // The agent got ONE prompt: message 1 text, its two pictures, then message 2 text and its picture; no bare separator anywhere.
    expect(prompts).toHaveLength(1)
    const kinds = prompts[0]!.map((b) => (b.type === 'text' ? (/Message 1 of 2/.test(b.text!) ? 'm1' : /Message 2 of 2/.test(b.text!) ? 'm2' : 'text') : `img:${b.data}`))
    expect(kinds).toEqual(['m1', 'img:img:/a1', 'img:img:/a2', 'm2', 'img:img:/b1'])
    expect(prompts[0]!.some((b) => b.type === 'text' && /(^|\n)---(\n|$)/.test(b.text!))).toBe(false)
  })
})
