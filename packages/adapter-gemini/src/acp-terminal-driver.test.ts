import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { GEMINI_TERMINAL } from '@idx/protocol/config'
import type { DriverMessage, Part, StatusEvent } from '@idx/protocol/driver'
import { GeminiAcpDriver } from './acp-driver.js'

/**
 * IDX-238: the driver against `scripts/live/fake-gemini-acp.mjs` (real processes both ways). The fake asks the client for terminal/*, rejects an
 * answer of the wrong shape (logged as `bad_answer`), and sends `usage_update` and updates after the turn, as the 0.65.0 CLI does.
 */
/** The chat's context row: one per chat (live 4 Nov 2026: a shared id meant only one Gemini chat in the whole app ever kept a meter). */
const CTX = `${GEMINI_TERMINAL.contextMessageId}:s1`
const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-gemini-acp.mjs', import.meta.url))
const dirs: string[] = []
const drivers: GeminiAcpDriver[] = []
afterEach(async () => { await Promise.all(drivers.splice(0).map((d) => d.stop())) })

const until = async (fn: () => boolean, what: string, ms = 8000): Promise<void> => {
  const end = Date.now() + ms
  while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 15)) }
}

function rig(opts: { allowed?: () => boolean; env?: Record<string, string>; ambientQuietMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-gterm-'))
  dirs.push(dir)
  const wrapper = join(dir, 'gemini')
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  chmodSync(wrapper, 0o755)
  const logFile = join(dir, 'log.jsonl')
  const messages = new Map<string, DriverMessage>()
  const statuses: StatusEvent[] = []
  const failures: unknown[] = []
  const d = new GeminiAcpDriver('s1', {
    geminiPath: () => wrapper, baseEnv: { PATH: process.env.PATH, FAKE_GEMINI_LOG: logFile, FAKE_CLI_MB: '1', ...opts.env },
    terminalsAllowed: opts.allowed, ambientQuietMs: opts.ambientQuietMs ?? 200,
  })
  drivers.push(d)
  d.events.on('message', (m) => messages.set(m.id, m))
  d.events.on('status', (s) => statuses.push(s))
  d.events.on('failure', (f) => failures.push(f))
  const log = (): Array<Record<string, unknown>> => { try { return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) } catch { return [] } }
  const parts = (): Part[] => [...messages.values()].flatMap((m) => m.parts)
  const text = (): string => [...messages.values()].filter((m) => m.role === 'assistant').flatMap((m) => m.parts).map((p) => ('text' in p ? p.text : '')).join('|')
  const start = async (): Promise<void> => { await d.start({ cwd: dir, mode: 'ask', profileEnv: {} }) }
  const tasks = (): Array<Extract<Part, { type: 'task' }>> => [...messages.values()].filter((m) => m.id.startsWith(GEMINI_TERMINAL.messagePrefix)).flatMap((m) => m.parts).filter((p): p is Extract<Part, { type: 'task' }> => p.type === 'task')
  const last = (): string | undefined => statuses.at(-1)?.status
  return { d, messages, statuses, failures, log, parts, text, start, tasks, last, dir }
}

describe('Gemini terminal/* through IDX (IDX-238)', () => {
  it('Labs off: the CLI is told it cannot run commands, and nothing is run for it', async () => {
    const r = rig()
    await r.start()
    expect(r.log().find((e) => e.event === 'initialize')).toMatchObject({ terminal: false })
    await r.d.send({ text: '!term echo hi' })
    await until(() => r.last() === 'done', 'done')
    expect(r.text()).toContain('no terminal capability')
    expect(r.log().some((e) => e.event === 'client_call')).toBe(false)
    expect(r.failures).toEqual([])
  })

  it('Labs on: a command runs through IDX, its output is the tool result, the fake sees correct answers only', async () => {
    const r = rig({ allowed: () => true })
    await r.start()
    expect(r.log().find((e) => e.event === 'initialize')).toMatchObject({ terminal: true })
    await r.d.send({ text: '!term echo hello; echo bye 1>&2' })
    await until(() => r.last() === 'done', 'done')
    expect(r.text()).toContain('exit 0 truncated=false')
    const result = r.parts().find((p) => p.type === 'tool_result')
    expect(result).toMatchObject({ isError: false })
    expect((result as { output: string }).output).toContain('hello')
    expect((result as { output: string }).output).toContain('bye')
    expect(r.tasks()).toEqual([]) // a foreground command is the step, not Background work
    expect(r.log().filter((e) => e.event === 'bad_answer')).toEqual([])
    expect(r.log().filter((e) => e.event === 'client_call').map((e) => e.method)).toEqual(['terminal/create', 'terminal/wait_for_exit', 'terminal/output', 'terminal/release'])
    expect(r.failures).toEqual([])
  })

  it('a failing command is a failed step', async () => {
    const r = rig({ allowed: () => true })
    await r.start()
    await r.d.send({ text: '!term echo nope; exit 4' })
    await until(() => r.last() === 'done', 'done')
    expect(r.parts().find((p) => p.type === 'tool_result')).toMatchObject({ isError: true })
    expect(r.text()).toContain('exit 4')
  })

  it('outputByteLimit from the CLI keeps the newest bytes and reports truncated', async () => {
    const r = rig({ allowed: () => true, env: { FAKE_TERM_LIMIT: '8' } })
    await r.start()
    await r.d.send({ text: '!termargs printf 0123456789abcdef' })
    await until(() => r.last() === 'done', 'done')
    expect(r.text()).toContain('truncated=true out=89abcdef')
  })

  it('a command still running when the answer ends is Background work, then ends there with its last line', async () => {
    const r = rig({ allowed: () => true })
    await r.start()
    await r.d.send({ text: '!bg sleep 1; echo finished-ok' })
    await until(() => r.last() === 'done', 'turn done')
    const running = r.tasks().at(-1)!
    expect(running).toMatchObject({ status: 'running', background: true, taskType: GEMINI_TERMINAL.taskType, description: 'sleep 1; echo finished-ok' })
    expect(running.toolUseId).toMatch(/^run_shell_command__/)
    // The command ends by itself; the CLI then speaks up with no prompt running (update after the turn): shown, the chat works then settles.
    await until(() => r.tasks().at(-1)?.status === 'completed', 'task completed', 12000)
    expect(r.tasks().at(-1)).toMatchObject({ status: 'completed', summary: 'finished-ok', background: true })
    expect(r.tasks().at(-1)!.endedAt).toBeGreaterThanOrEqual(running.startedAt)
    await until(() => r.text().includes('background done (0): finished-ok'), 'late reply')
    await until(() => r.last() === 'done' && r.statuses.filter((s) => s.status === 'working').length === 2, 'settled after the late reply')
    const ctx = r.messages.get(CTX)!.parts[0]
    expect(ctx).toEqual({ type: 'context', usedTokens: 30000, maxTokens: 1048576, percentage: (30000 / 1048576) * 100 })
    expect(r.log().filter((e) => e.event === 'bad_answer')).toEqual([])
  })

  it('stopping the chat ends a background command and its row says Stopped (not Running forever)', async () => {
    const r = rig({ allowed: () => true })
    await r.start()
    await r.d.send({ text: '!bg sleep 30' })
    await until(() => r.tasks().at(-1)?.status === 'running', 'running row')
    await r.d.stop()
    await until(() => r.tasks().at(-1)?.status === 'stopped', 'stopped row')
  })

  it('the switch is read when the CLI asks: turned off mid-chat, a new command is refused out loud', async () => {
    let on = true
    const r = rig({ allowed: () => on })
    await r.start()
    on = false
    await r.d.send({ text: '!term echo hi' })
    await until(() => r.last() === 'done', 'done')
    expect(r.text()).toContain(`terminal refused: ${GEMINI_TERMINAL.copy.refusedOff}`)
  })
})

describe('usage_update and updates after the turn (IDX-238)', () => {
  it('usage_update moves the context meter, and result.usage adds reasoning tokens to the usage line', async () => {
    const r = rig()
    await r.start()
    await r.d.send({ text: 'hello' })
    await until(() => r.last() === 'done', 'done')
    expect(r.messages.get(CTX)!.parts).toEqual([{ type: 'context', usedTokens: 20847, maxTokens: 1048576, percentage: (20847 / 1048576) * 100 }])
    expect(r.parts()).toContainEqual(expect.objectContaining({ type: 'usage', inputTokens: 5, outputTokens: 3, reasoningTokens: 2, cacheReadTokens: 0 }))
  })

  it('a reply and a context reading after the turn ended are shown; the chat works, then settles (no stuck Working)', async () => {
    const r = rig()
    await r.start()
    await r.d.send({ text: '!late hi' })
    await until(() => r.last() === 'done', 'first done')
    await until(() => r.text().includes('late words'), 'late words')
    await until(() => r.messages.get(CTX)?.parts[0]?.type === 'context' && (r.messages.get(CTX)!.parts[0] as { usedTokens: number }).usedTokens === 21000, 'late context')
    await until(() => r.statuses.length >= 5, 'settled')
    expect(r.statuses.map((s) => s.status)).toEqual(['idle', 'working', 'done', 'working', 'done'])
    // The next message waits for nothing: the late reply is over, a new turn runs normally.
    await r.d.send({ text: 'again' })
    await until(() => r.text().includes('fake gemini reply to: again'), 'next turn')
  })

  it('a malformed usage_update is skipped, the meter keeps its last reading', async () => {
    const r = rig()
    await r.start()
    await r.d.send({ text: 'hello' })
    await until(() => r.last() === 'done', 'done')
    const before = r.messages.get(CTX)
    await r.d.send({ text: '!badusage' })
    await until(() => r.text().includes('fake gemini reply to: !badusage'), 'second turn')
    await until(() => r.statuses.filter((s) => s.status === 'done').length === 2, 'second done')
    expect(r.messages.get(CTX)).toBe(before)
  })
})
