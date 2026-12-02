import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { DriverMessage, DriverPermission, StatusEvent } from '@idx/protocol/driver'
import { MODELS } from '@idx/protocol/config'
import { GeminiAcpDriver, turnModel } from './acp-driver.js'
import { loadFixture, replay, replayBeforePrompt, type FixtureLine } from './acp-replay.js'

/** Recorded 2026-10-13 from the real gemini 0.63.0 `--acp` (model calls served by a local stub; see the PR). B's load replay sits where the CLI sends it. */
const FIXTURE = replayBeforePrompt(loadFixture(new URL('./fixtures/gemini-0.63.0-acp.jsonl', import.meta.url)), 'B')
const CWD = '/tmp/idx-acp-fixture/proj'
const SID = '0e8b714c-9727-4e29-aab7-a45a93f9b6e0'
const tick = () => new Promise((r) => setTimeout(r, 5))
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) { if (cond()) return; await tick() }
  throw new Error(`timed out waiting for ${what}`)
}

function rig(lines: FixtureLine[] = FIXTURE, procs = ['A', 'B']) {
  const r = replay(lines, procs)
  const writes: Array<{ path: string; content: string }> = []
  let n = 0
  const driver = new GeminiAcpDriver('s1', {
    geminiPath: () => '/fake/gemini', spawn: r.spawn, baseEnv: { PATH: '/usr/bin', HOME: '/h' },
    newId: () => `id-${++n}`, now: () => 1000 + n,
    writeTextFile: async (path, content) => { writes.push({ path, content }) },
    isFile: async (p) => p.endsWith('/a.txt'), replayQuietMs: 40,
  })
  const messages = new Map<string, DriverMessage>()
  const order: string[] = []
  const statuses: StatusEvent[] = []
  const permissions: DriverPermission[] = []
  const deltas: string[] = []
  const failures: Array<{ message: string; code?: string | undefined }> = []
  const willChange: string[] = []
  driver.events.on('message', (m) => { if (!messages.has(m.id)) order.push(m.id); messages.set(m.id, m) })
  driver.events.on('delta', (d) => deltas.push(d.text))
  driver.events.on('status', (s) => statuses.push(s))
  driver.events.on('permission', (p) => permissions.push(p))
  driver.events.on('failure', (f) => failures.push(f))
  driver.events.on('fileWillChange', (f) => willChange.push(f.path))
  return { r, driver, messages, order, statuses, permissions, deltas, failures, writes, willChange }
}

const last = (s: StatusEvent[]) => s.at(-1)?.status

describe('GeminiAcpDriver (recorded gemini 0.63.0 exchange)', () => {
  it('runs the whole recording: tools, approval, plan mode, model, stop, resume', async () => {
    const t = rig()
    await t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: { GEMINI_API_KEY: 'k' } })
    expect(t.r.spawns[0]).toMatchObject({ file: '/fake/gemini', args: ['--acp'], cwd: CWD })
    expect(t.r.spawns[0]!.env).toMatchObject({ GEMINI_API_KEY: 'k', PATH: '/fake:/usr/bin' }) // gemini's bin dir leads (node beside it)
    expect(t.driver.providerSessionId).toBe(`gemini:${SID}`)
    expect((await t.driver.supportedModels()).map((m) => m.value)).toContain('auto')
    expect(last(t.statuses)).toBe('idle')

    // 1. write_file needs approval → a permission card; approving routes the write through IDX.
    await t.driver.send({ text: 'WRITE a file' })
    await until(() => t.permissions.length === 1, 'permission')
    const p = t.permissions[0]!
    expect(p).toMatchObject({ tool: 'Write', allowAlways: true, isQuestion: false, title: 'Writing to hello.txt' })
    expect(p.input).toMatchObject({ file_path: `${CWD}/hello.txt`, content: 'hi from fake gemini\n' })
    expect(last(t.statuses)).toBe('needs_you')
    t.driver.answerPermission(p.id, { decision: 'allow' })
    await until(() => last(t.statuses) === 'done', 'turn 1 done')
    expect(t.writes).toEqual([{ path: `${CWD}/hello.txt`, content: 'hi from fake gemini\n' }])
    expect(t.willChange).toEqual([`${CWD}/hello.txt`])
    const tool = t.messages.get('tool:write_file__write_file_1791841438401_0') ?? [...t.messages.values()].find((m) => m.role === 'tool')
    expect(tool?.parts[0]).toMatchObject({ type: 'tool_result', isError: false })
    const summary = [...t.messages.values()].find((m) => m.role === 'system')!
    expect(summary.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'worked', toolCount: 1 }),
      { type: 'files_changed', files: [{ path: `${CWD}/hello.txt`, add: 1, del: 0 }] },
      expect.objectContaining({ type: 'usage', inputTokens: 240, outputTokens: 24, costUsd: null, totalCostUsd: null, model: 'gemini-2.5-pro' }),
    ]))
    const reply = [...t.messages.values()].filter((m) => m.role === 'assistant').map((m) => m.parts.map((x) => ('text' in x ? x.text : x.type)).join(''))
    expect(reply).toEqual(['tool_use', 'Done: write_file finished.'])

    // 2. A shell command gemini auto-allowed: tool step + result, no card.
    await t.driver.send({ text: 'SHELL please' })
    await until(() => [...t.messages.values()].some((m) => m.role === 'tool' && m.id.includes('run_shell_command')), 'shell result')
    const use = [...t.messages.values()].flatMap((m) => m.parts).find((x) => x.type === 'tool_use' && x.name === 'Bash')
    expect(use).toMatchObject({ input: { command: 'echo idx-probe' } })
    await until(() => last(t.statuses) === 'done', 'turn 2 done')

    // 3. Plan mode + model switch; the `[MODE_UPDATE]` echo never reaches the transcript; @file → resource link.
    await t.driver.setMode('plan')
    await t.driver.setModel('gemini-3.5-flash-lite')
    await t.driver.send({ text: `WRITE in plan mode\n\n@${CWD}/a.txt`, context: '<system-reminder>ctx</system-reminder>' })
    await until(() => [...t.messages.values()].some((m) => m.role === 'tool' && m.parts.some((x) => x.type === 'tool_result' && x.isError)), 'plan denial')
    await until(() => last(t.statuses) === 'done', 'turn 3 done')
    const prompt3 = t.r.sent.find((m) => m.method === 'session/prompt' && JSON.stringify(m).includes('plan mode')) as { params: { prompt: unknown[] } }
    // IDX-357: the context goes ahead of the prompt as its own block; the chat's message holds only what was typed.
    expect(prompt3.params.prompt).toEqual([{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }, { type: 'text', text: 'WRITE in plan mode' }, { type: 'resource_link', uri: pathToFileURL(`${CWD}/a.txt`).href, name: 'a.txt' }])
    expect(JSON.stringify([...t.messages.values()].filter((m) => m.role === 'user'))).not.toContain('ctx</system-reminder>')
    expect(t.driver.acceptsContext).toBe(true)
    expect(JSON.stringify([...t.messages.values()])).not.toContain('MODE_UPDATE')
    await t.driver.setMode('ask')

    // 4. Stop mid-stream → session/cancel; the turn ends idle with the streamed text kept.
    await t.driver.send({ text: 'SLOW stream' })
    await until(() => t.deltas.join('').includes('tick 2'), 'streaming')
    await t.driver.interrupt()
    await until(() => last(t.statuses) === 'idle', 'cancelled')
    expect(t.r.sent.some((m) => m.method === 'session/cancel')).toBe(true)
    // IDX-839: a turn with no tools (here a stopped stream) still gets its Worked time: the chat clock never reads "Worked 0s" after minutes.
    const worked = [...t.messages.values()].filter((m) => m.role === 'system').flatMap((m) => m.parts).filter((x) => x.type === 'worked')
    expect(worked).toHaveLength(4)
    expect(worked.at(-1)).toMatchObject({ type: 'worked', toolCount: 0 })
    await t.driver.stop()
    expect(t.r.errors).toEqual([])
    expect(t.r.remaining('A')).toEqual([])

    // 5. Restart: a new driver resumes with session/load; the replayed history is not re-emitted.
    const before = t.messages.size
    const t2 = { ...t }
    const driver2 = new GeminiAcpDriver('s1', {
      geminiPath: () => '/fake/gemini', spawn: t.r.spawn, newId: () => `r-${Math.random()}`, replayQuietMs: 40,
    })
    const msgs2: DriverMessage[] = []
    const st2: StatusEvent[] = []
    driver2.events.on('message', (m) => msgs2.push(m))
    driver2.events.on('status', (s) => st2.push(s))
    await driver2.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${SID}` })
    expect(t.r.sent.some((m) => m.method === 'session/load' && (m.params as { sessionId: string }).sessionId === SID)).toBe(true)
    await driver2.send({ text: 'after resume' })
    await until(() => last(st2) === 'done', 'resumed turn')
    const texts = msgs2.filter((m) => m.role === 'assistant').map((m) => m.parts.map((x) => ('text' in x ? x.text : '')).join(''))
    expect(texts).toEqual(['Hello from the fake Gemini.'])
    expect(msgs2.filter((m) => m.role === 'user')).toHaveLength(1)
    expect(t.r.errors).toEqual([])
    expect(t2.messages.size).toBe(before)
    await driver2.stop()
  })

  it('maps deny to the reject option and reports the failed tool', async () => {
    const t = rig()
    await t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'WRITE a file' })
    await until(() => t.permissions.length === 1, 'permission')
    t.driver.answerPermission(t.permissions[0]!.id, { decision: 'deny' })
    await tick()
    const answer = t.r.sent.find((m) => m.method === undefined && JSON.stringify(m).includes('outcome')) as { result: unknown }
    expect(answer.result).toEqual({ outcome: { outcome: 'selected', optionId: 'cancel' } })
    await t.driver.stop()
  })

  it('reports a missing sign-in calmly and fails the start', async () => {
    const lines: FixtureLine[] = [
      FIXTURE[0]!, FIXTURE[1]!,
      { proc: 'A', dir: 'out', msg: { jsonrpc: '2.0', id: 2, method: 'session/new', params: {} } },
      // Recorded from gemini 0.63.0 with no key configured (isolated GEMINI_CLI_HOME).
      { proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'Gemini API key is missing or not configured.' } } },
    ]
    const t = rig(lines, ['A'])
    await expect(t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })).rejects.toThrow(/isn't signed in/)
    expect(t.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(last(t.statuses)).toBe('error')
  })

  it('IDX-77: a send right after a reload is shown (the replay window ends; the commands update matches the session)', async () => {
    const A = (dir: 'in' | 'out', msg: Record<string, unknown>): FixtureLine => ({ proc: 'A', dir, msg: { jsonrpc: '2.0', ...msg } })
    const lines: FixtureLine[] = [
      A('out', { id: 1, method: 'initialize' }),
      A('in', { id: 1, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { version: '0.63.0' } } }),
      A('out', { id: 2, method: 'session/load' }),
      A('in', { id: 2, result: {} }),
      // Arrives in the same read as the response (before the load call returns).
      A('in', { method: 'session/update', params: { sessionId: SID, update: { sessionUpdate: 'available_commands_update', availableCommands: [] } } }),
      A('out', { id: 3, method: 'session/set_mode' }),
      A('in', { id: 3, result: {} }),
      A('out', { id: 4, method: 'session/prompt' }),
      A('in', { method: 'session/update', params: { sessionId: SID, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'REPLY AFTER RELOAD' } } } }),
      A('in', { id: 4, result: { stopReason: 'end_turn' } }),
    ]
    const t = rig(lines, ['A'])
    await t.driver.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${SID}` })
    await t.driver.send({ text: 'right away' })
    await until(() => last(t.statuses) === 'done', 'turn end')
    expect([...t.messages.values()].some((m) => m.parts.some((p) => p.type === 'text' && p.text === 'REPLY AFTER RELOAD'))).toBe(true)
    expect(t.r.errors).toEqual([])
  })

  it('ticket 269: a plan-mode turn that writes the plan file and then exits plan mode shows the plan text on the ExitPlanMode step; a sub-agent call is an Agent step', async () => {
    const A = (dir: 'in' | 'out', msg: Record<string, unknown>): FixtureLine => ({ proc: 'A', dir, msg: { jsonrpc: '2.0', ...msg } })
    const upd = (update: Record<string, unknown>) => A('in', { method: 'session/update', params: { sessionId: SID, update } })
    const lines: FixtureLine[] = [
      { ...FIXTURE[0]! }, { ...FIXTURE[1]! }, A('out', { id: 2, method: 'session/new' }), { ...FIXTURE[3]! },
      A('out', { id: 3, method: 'session/prompt' }),
      upd({ sessionUpdate: 'tool_call', toolCallId: 'invoke_agent__invoke_agent_1_0', status: 'in_progress', title: 'codebase_investigator', kind: 'think' }),
      upd({ sessionUpdate: 'tool_call_update', toolCallId: 'invoke_agent__invoke_agent_1_0', status: 'completed', content: [] }),
      upd({ sessionUpdate: 'tool_call', toolCallId: 'write_file__write_file_2_0', status: 'pending', title: 'Writing to plans/feature.md', kind: 'edit', content: [{ type: 'diff', path: '/h/.gemini/tmp/p/plans/feature.md', oldText: '', newText: '# Plan\n1. one\n2. two' }] }),
      upd({ sessionUpdate: 'tool_call_update', toolCallId: 'write_file__write_file_2_0', status: 'completed', content: [{ type: 'diff', path: '/h/.gemini/tmp/p/plans/feature.md', oldText: '', newText: '# Plan\n1. one\n2. two' }] }),
      upd({ sessionUpdate: 'tool_call', toolCallId: 'exit_plan_mode__exit_plan_mode_3_0', status: 'in_progress', title: 'Exit Plan Mode', kind: 'switch_mode' }),
      upd({ sessionUpdate: 'tool_call_update', toolCallId: 'exit_plan_mode__exit_plan_mode_3_0', status: 'completed', content: [] }),
      A('in', { id: 3, result: { stopReason: 'end_turn' } }),
    ]
    const t = rig(lines, ['A'])
    await t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'plan it' })
    await until(() => last(t.statuses) === 'done', 'turn end')
    const uses = [...t.messages.values()].flatMap((m) => m.parts.flatMap((p) => (p.type === 'tool_use' ? [p] : [])))
    expect(uses.find((u) => u.name === 'Agent')?.input).toMatchObject({ subagent_type: 'codebase_investigator' })
    expect(uses.find((u) => u.name === 'ExitPlanMode')?.input).toMatchObject({ plan: '# Plan\n1. one\n2. two' })
    expect(t.r.errors).toEqual([])
    await t.driver.stop()
  })

  it('IDX-93: a reply that ends with "?" finishes as done, not waiting on you', async () => {
    const A = (dir: 'in' | 'out', msg: Record<string, unknown>): FixtureLine => ({ proc: 'A', dir, msg: { jsonrpc: '2.0', ...msg } })
    const chunk = (text: string) => A('in', { method: 'session/update', params: { sessionId: SID, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
    const lines: FixtureLine[] = [
      { ...FIXTURE[0]! }, { ...FIXTURE[1]! }, A('out', { id: 2, method: 'session/new' }), { ...FIXTURE[3]! },
      A('out', { id: 3, method: 'session/prompt' }),
      chunk('Hello! How can I help you today?'),
      A('in', { id: 3, result: { stopReason: 'end_turn', _meta: { quota: { token_count: { input_tokens: 10, output_tokens: 8 } } } } }),
      A('out', { id: 4, method: 'session/prompt' }),
      chunk('**Want me to continue?**  '),
      A('in', { id: 4, result: { stopReason: 'end_turn' } }),
    ]
    const t = rig(lines, ['A'])
    await t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'turn 1 end')
    expect(t.statuses.at(-1)).toEqual({ status: 'done', attention: 'done' })
    await t.driver.send({ text: 'more' })
    await until(() => t.statuses.filter((s) => s.status === 'done').length === 2, 'turn 2 end')
    expect(t.statuses.some((s) => s.status === 'needs_you' || s.attention === 'question')).toBe(false)
    expect(t.r.errors).toEqual([])
    await t.driver.stop()
  })

  it('IDX-154: thought chunks that each open with a **Subject** heading are separated by a paragraph break (delta and message agree)', async () => {
    const A = (dir: 'in' | 'out', msg: Record<string, unknown>): FixtureLine => ({ proc: 'A', dir, msg: { jsonrpc: '2.0', ...msg } })
    const thought = (text: string) => A('in', { method: 'session/update', params: { sessionId: SID, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } } } })
    const lines: FixtureLine[] = [
      { ...FIXTURE[0]! }, { ...FIXTURE[1]! }, A('out', { id: 2, method: 'session/new' }), { ...FIXTURE[3]! },
      A('out', { id: 3, method: 'session/prompt' }),
      thought('**Reviewing the CV**\n\nI am reading the general summary.'),
      thought('**Assessing Core Competencies**\n\nNext I look at skills.'),
      thought('**Drafting** the reply'),
      A('in', { id: 3, result: { stopReason: 'end_turn' } }),
    ]
    const t = rig(lines, ['A'])
    await t.driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'turn end')
    const want = '**Reviewing the CV**\n\nI am reading the general summary.\n\n**Assessing Core Competencies**\n\nNext I look at skills.\n\n**Drafting** the reply'
    expect(t.deltas.join('')).toBe(want)
    const thinking = [...t.messages.values()].flatMap((m) => m.parts).filter((p) => p.type === 'thinking')
    expect(thinking.map((p) => (p as { text: string }).text).join('')).toBe(want)
    await t.driver.stop()
  })

  describe('session/load replay (live chat 4 Nov 2026: old answers came back under each new message)', () => {
    /** Recorded 4 Nov 2026 from the real gemini 0.65.0 (B: load + one prompt; C: a second load after the CLI rewrote its records). */
    const LOAD = loadFixture(new URL('./fixtures/gemini-0.65.0-load-replay.jsonl', import.meta.url))
    const LSID = '6f1c17ec-d68c-4f20-b0d3-5d0901362d6d'
    const LCWD = '/tmp/idx-fixture/proj'
    const shown = (t: ReturnType<typeof rig>) => [...t.messages.values()].flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' || p.type === 'thinking' ? [p.text] : p.type === 'tool_use' ? [`tool:${p.id}`] : [])))

    it('the recorded replay (real 0.65.0 order) shows nothing; the reply after it shows', async () => {
      const t = rig(LOAD.filter((l) => l.proc === 'B'), ['B'])
      await t.driver.resume({ cwd: LCWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${LSID}` })
      await t.driver.send({ text: 'Reply with just the word second.' })
      await until(() => last(t.statuses) === 'done', 'turn end')
      expect(shown(t)).toEqual(['Reply with just the word second.', 'second'])
      expect(t.r.errors).toEqual([])
      await t.driver.stop()
    })

    it('the commands update arriving mid-replay (a long chat) does not end the replay: the old history never becomes a reply, and a send waits for it', async () => {
      // The real C replay (after the CLI rewrote its records: "[Thought: true][Function Call: read_file]"), with the commands
      // update moved to where 0.65.0's setTimeout(0) put it in the live 230-record chat: in the middle of the stream.
      const C = LOAD.filter((l) => l.proc === 'C').map((l) => ({ ...l, proc: 'A' }))
      const commands = C.find((l) => (l.msg.params as { update?: { sessionUpdate?: string } } | undefined)?.update?.sessionUpdate === 'available_commands_update')!
      const rest = C.filter((l) => l !== commands)
      const answered = rest.findIndex((l) => l.dir === 'in' && l.msg.id === 2)
      const A = (dir: 'in' | 'out', msg: Record<string, unknown>): FixtureLine => ({ proc: 'A', dir, msg: { jsonrpc: '2.0', ...msg } })
      const lines: FixtureLine[] = [
        ...rest.slice(0, answered + 2), commands, ...rest.slice(answered + 2),
        A('out', { id: 3, method: 'session/prompt' }),
        A('in', { method: 'session/update', params: { sessionId: LSID, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '[Thought: true]' } } } }),
        A('in', { method: 'session/update', params: { sessionId: LSID, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fresh answer to the new question.' } } } }),
        A('in', { id: 3, result: { stopReason: 'end_turn' } }),
      ]
      const t = rig(lines, ['A'])
      await t.driver.resume({ cwd: LCWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${LSID}` })
      await t.driver.send({ text: 'A new question' })
      await until(() => last(t.statuses) === 'done', 'turn end')
      const all = shown(t)
      expect(all).toEqual(['A new question', 'Fresh answer to the new question.'])
      expect(all.join('\n')).not.toMatch(/\[(Thought|Function Call|Function Response)/)
      // No turn of its own for the replay ("Worked · 1 step" rows), only the real one (IDX-839: which records its time, with no steps).
      const worked = [...t.messages.values()].flatMap((m) => m.parts).filter((p) => p.type === 'worked')
      expect(worked).toEqual([expect.objectContaining({ type: 'worked', toolCount: 0 })])
      expect(t.r.errors).toEqual([])
      await t.driver.stop()
    })
  })

  it('refuses to fork and to resume an agy chat', async () => {
    const t = rig()
    await expect(t.driver.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${SID}`, fork: true })).rejects.toThrow(/forked/)
    await expect(t.driver.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: `agy:${SID}` })).rejects.toThrow(/terminal/)
  })

  it('ends a rate-limited turn with the calm quota message and hints while gemini retries quietly', async () => {
    const lines: FixtureLine[] = [
      ...FIXTURE.slice(0, 4).map((l) => ({ ...l })),
      { proc: 'A', dir: 'out', msg: { jsonrpc: '2.0', id: 3, method: 'session/prompt', params: {} } },
      // Recorded: gemini 0.63.0 answered this after ~343 s of silent 429 retries.
      { proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id: 3, error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).' } } },
    ]
    const r = replay(lines, ['A'])
    const statuses: StatusEvent[] = []
    const failures: Array<{ message: string; code?: string | undefined }> = []
    const d = new GeminiAcpDriver('s1', { geminiPath: () => '/fake/gemini', spawn: r.spawn, quietHintMs: 1 })
    d.events.on('status', (s) => statuses.push(s))
    d.events.on('failure', (f) => failures.push(f))
    await d.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    await d.send({ text: 'hi' })
    await until(() => last(statuses) === 'error', 'quota error')
    expect(failures[0]).toMatchObject({ code: 'quota' })
    expect(failures[0]!.message).toMatch(/quota or rate limit/)
    expect(r.errors).toEqual([])
    await d.stop()
  })

  describe('verifier findings', () => {
    const init = FIXTURE[1]!.msg
    const newRes = FIXTURE[3]!.msg // session/new result (modes + models lists)
    const out = (id: number, method: string): FixtureLine => ({ proc: 'A', dir: 'out', msg: { jsonrpc: '2.0', id, method, params: {} } })
    const res = (id: number, result: unknown): FixtureLine => ({ proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id, result } })
    // Real gemini 0.63.0 shape (probed live): generic message, reason in data.details.
    const err = (id: number, details: string): FixtureLine => ({ proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal error', data: { details } } } })
    const ask = (id: number): FixtureLine => ({ proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id, method: 'session/request_permission', params: {
      sessionId: SID, options: [{ optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' }, { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'cancel', name: 'Reject', kind: 'reject_once' }],
      toolCall: { toolCallId: `write_file__write_file_${id}_0`, status: 'pending', title: 'Writing to hello.txt', kind: 'edit', content: [] } } } })
    const answer = (id: number): FixtureLine => ({ proc: 'A', dir: 'out', msg: { jsonrpc: '2.0', id } })
    const ended = (id: number) => res(id, { stopReason: 'end_turn' })
    const head: FixtureLine[] = [{ ...FIXTURE[0]! }, { proc: 'A', dir: 'in', msg: init }, out(2, 'session/new'), { proc: 'A', dir: 'in', msg: newRes }]

    it('"always" is kept by IDX: the next request for that tool is answered without a card (works in untrusted folders)', async () => {
      const r = replay([...head, out(3, 'session/prompt'), ask(100), answer(100), ended(3), out(4, 'session/prompt'), ask(101), answer(101), ended(4)], ['A'])
      const perms: DriverPermission[] = []
      const st: StatusEvent[] = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('permission', (p) => perms.push(p))
      d.events.on('status', (x) => st.push(x))
      await d.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
      await d.send({ text: 'WRITE' })
      await until(() => perms.length === 1, 'first card')
      d.answerPermission(perms[0]!.id, { decision: 'always' })
      await until(() => last(st) === 'done', 'turn 1')
      await d.send({ text: 'WRITE again' })
      await until(() => r.sent.filter((m) => m.method === undefined).length === 2, 'auto answer')
      expect(perms).toHaveLength(1)
      const answers = r.sent.filter((m) => m.method === undefined).map((m) => (m as { result: { outcome: unknown } }).result.outcome)
      expect(answers).toEqual([{ outcome: 'selected', optionId: 'proceed_once' }, { outcome: 'selected', optionId: 'proceed_once' }])
      expect(r.errors).toEqual([])
      await d.stop()
    })

    it('IDX-1417: emulated Accept edits (untrusted folder) answers an edit inside the chat folder, and shows a card for one outside it', async () => {
      const askAt = (id: number, path: string): FixtureLine => ({ proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id, method: 'session/request_permission', params: {
        sessionId: SID, options: [{ optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'cancel', name: 'Reject', kind: 'reject_once' }],
        toolCall: { toolCallId: `write_file__write_file_${id}_0`, status: 'pending', title: `Writing to ${path}`, kind: 'edit', locations: [{ path }], content: [] } } } })
      const r = replay([...head, out(3, 'session/set_mode'), err(3, 'Cannot enable privileged approval modes in an untrusted folder'), out(4, 'session/set_mode'), res(4, {}),
        out(5, 'session/prompt'), askAt(300, `${CWD}/src/a.ts`), answer(300), askAt(301, '/etc/idx-1417'), answer(301), ended(5)], ['A'])
      const perms: DriverPermission[] = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('permission', (p) => perms.push(p))
      await d.start({ cwd: CWD, mode: 'accept-edits', profileEnv: {} })
      await d.send({ text: 'WRITE' })
      await until(() => perms.length === 1, 'card for the outside edit')
      expect(perms[0]).toMatchObject({ title: 'Writing to /etc/idx-1417' })
      d.answerPermission(perms[0]!.id, { decision: 'deny' })
      await until(() => r.sent.filter((m) => m.method === undefined).length === 2, 'both answered')
      const answers = r.sent.filter((m) => m.method === undefined).map((m) => (m as { result: { outcome: unknown } }).result.outcome)
      expect(answers).toEqual([{ outcome: 'selected', optionId: 'proceed_once' }, { outcome: 'selected', optionId: 'cancel' }])
      await d.stop()
    })

    it('IDX-1411: an earlier Always on `git push` does not skip the chat\'s ship hold; without the hold it still auto-allows', async () => {
      const push = (id: number): FixtureLine => ({ proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id, method: 'session/request_permission', params: {
        sessionId: SID, options: [{ optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' }, { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'cancel', name: 'Reject', kind: 'reject_once' }],
        toolCall: { toolCallId: `run_shell_command__run_shell_command_${id}_0`, status: 'pending', title: 'git push origin HEAD', kind: 'execute', rawInput: { command: 'git push origin HEAD' }, content: [] } } } })
      const r = replay([...head, out(3, 'session/prompt'), push(300), answer(300), ended(3), out(4, 'session/prompt'), push(301), answer(301), ended(4), out(5, 'session/prompt'), push(302), answer(302), ended(5)], ['A'])
      const perms: DriverPermission[] = []
      const st: StatusEvent[] = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('permission', (p) => perms.push(p))
      d.events.on('status', (x) => st.push(x))
      await d.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
      await d.send({ text: 'PUSH' })
      await until(() => perms.length === 1, 'first card')
      d.answerPermission(perms[0]!.id, { decision: 'always' })
      await until(() => last(st) === 'done', 'turn 1')
      await d.send({ text: 'PUSH again' })
      await until(() => r.sent.filter((m) => m.method === undefined).length === 2, 'auto answer')
      expect(perms).toHaveLength(1) // no hold: the memory answers
      await until(() => last(st) === 'done', 'turn 2')
      d.setShipHold((_tool, input) => ((input as { command?: string }).command?.startsWith('git push') ? 'held' : null))
      await d.send({ text: 'PUSH held' })
      await until(() => perms.length === 2, 'held push reaches the host')
      d.answerPermission(perms[1]!.id, { decision: 'deny' })
      await until(() => r.sent.filter((m) => m.method === undefined).length === 3, 'deny sent')
      expect(r.errors).toEqual([])
      await d.stop()
    })

    it('IDX-739: Bypass runs gemini in its default mode (no yolo) and every ask reaches the host, which applies the held list', async () => {
      const r = replay([...head, out(3, 'session/prompt'), ask(200), answer(200), ended(3)], ['A'])
      const perms: DriverPermission[] = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('permission', (p) => perms.push(p))
      await d.start({ cwd: CWD, mode: 'bypass', profileEnv: {} })
      expect(r.sent.some((m) => m.method === 'session/set_mode')).toBe(false) // already default: no yolo request
      await d.send({ text: 'WRITE' })
      await until(() => perms.length === 1, 'request handed to the host')
      d.answerPermission(perms[0]!.id, { decision: 'allow' })
      await until(() => r.sent.some((m) => m.method === undefined), 'answer sent')
      expect(r.errors).toEqual([])
      await d.stop()
    })

    it('IDX-97: a custom id saved on the account goes to gemini by session/set_model, at start and when switched', async () => {
      const r = replay([...head, out(3, 'session/set_model'), res(3, {}), out(4, 'session/set_model'), res(4, {})], ['A'])
      const custom = ['my-new-model-x']
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn, customModelsFor: (sid) => (sid === 's1' ? custom : []) })
      await d.start({ cwd: CWD, mode: 'ask', model: 'my-new-model-x', profileEnv: {} })
      expect(r.spawns[0]!.args).toEqual(['--acp']) // never a --model flag: the same path as a listed model
      custom.push('another-x')
      await d.setModel('another-x')
      await expect(d.setModel('not-saved-anywhere')).rejects.toThrow(/did not accept/) // neither listed nor saved: never sent, and said out loud (ticket 166)
      const sets = r.sent.filter((m) => m.method === 'session/set_model').map((m) => (m.params as { modelId: string }).modelId)
      expect(sets).toEqual(['my-new-model-x', 'another-x'])
      expect(r.errors).toEqual([])
      await d.stop()
    })

    it('ticket 166: a built-in early model the picker offers (not in the CLI list) is applied, not silently dropped', async () => {
      const early = MODELS.early.gemini[0]!.id
      const r = replay([...head, out(3, 'session/set_model'), res(3, {})], ['A'])
      const inits: Array<{ model: string }> = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('init', (i) => inits.push(i))
      await d.start({ cwd: CWD, mode: 'ask', model: early, profileEnv: {} })
      const sets = r.sent.filter((m) => m.method === 'session/set_model').map((m) => (m.params as { modelId: string }).modelId)
      expect(sets).toEqual([early]) // the request the fake server saw is the chip's value
      expect(inits[0]?.model).toBe(early)
      await d.stop()
    })

    it('ticket 166: a pick the CLI does not take is reported as what runs (init), and a later switch throws', async () => {
      const r = replay([...head], ['A'])
      const inits: Array<{ model: string }> = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('init', (i) => inits.push(i))
      await d.start({ cwd: CWD, mode: 'ask', model: 'unlisted-model', profileEnv: {} })
      expect(r.sent.some((m) => m.method === 'session/set_model')).toBe(false)
      expect(inits[0]?.model).toBe('auto') // the CLI's own current model, not the refused request
      await d.stop()
    })

    it("never passes another CLI's model alias to gemini (Claude's 'opus' on a draft)", async () => {
      const r = replay([...head], ['A'])
      const st: StatusEvent[] = []
      const d = new GeminiAcpDriver('s1', { geminiPath: () => '/g', spawn: r.spawn })
      d.events.on('status', (x) => st.push(x))
      await d.start({ cwd: CWD, mode: 'ask', model: 'opus', profileEnv: {} })
      expect(r.spawns[0]!.args).toEqual(['--acp'])
      expect(r.sent.some((m) => m.method === 'session/set_model')).toBe(false)
      expect(last(st)).toBe('idle')
      await d.stop()
    })
  })
})

describe('turnModel (IDX-155)', () => {
  it('names the model with the most output tokens, never auto; nothing when none is reported', () => {
    expect(turnModel([{ model: 'g-small', token_count: { output_tokens: 2 } }, { model: 'g-big', token_count: { output_tokens: 9 } }])).toBe('g-big')
    expect(turnModel([{ model: 'auto', token_count: { output_tokens: 50 } }, { model: 'g-1', token_count: { output_tokens: 1 } }])).toBe('g-1')
    // ticket 166: the router aliases (0.64 bundle: auto-gemini-3, auto-gemini-2.5) are never the model that answered
    expect(turnModel([{ model: 'auto-gemini-3', token_count: { output_tokens: 50 } }])).toBeUndefined()
    expect(turnModel([])).toBeUndefined()
    expect(turnModel(undefined)).toBeUndefined()
  })
})
