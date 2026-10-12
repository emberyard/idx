import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { DriverMessage, DriverPermission, StatusEvent } from '@idx/protocol/driver'
import type { AcpSpawn } from './acp-connection.js'
import { AgyStreamDriver, decodeAgyId } from './agy-stream-driver.js'
import { describeDenied, parseAgyLine, parseAgyModels, presentAgyTool, usageDelta } from './agy-stream-map.js'
import { GeminiSession } from './gemini-session.js'

/** The fake `agy` replays fixtures/agy-1.3.3-stream.json (docs-derived turns + the real signed-out capture). */
const FAKE = fileURLToPath(new URL('./fixtures/fake-agy.mjs', import.meta.url))
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/agy-1.3.3-stream.json', import.meta.url), 'utf8')) as { models: unknown }
const CID = 'c0ffee00-1111-4222-8333-444455556666'
const tick = () => new Promise((r) => setTimeout(r, 10))
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) { if (cond()) return; await tick() }
  throw new Error(`timed out waiting for ${what}`)
}

const drivers: AgyStreamDriver[] = []
afterEach(async () => { for (const d of drivers.splice(0)) await d.stop() })

function rig(env: Record<string, string> = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'idx-agy-')))
  const spawns: Array<{ args: readonly string[]; env: Record<string, string> }> = []
  const spawn: AcpSpawn = (_file, args, o) => {
    spawns.push({ args, env: o.env })
    return nodeSpawn(process.execPath, [FAKE, ...args], { cwd: o.cwd, env: { ...o.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
  }
  let n = 0
  const driver = new AgyStreamDriver('s1', {
    agyPath: () => '/fake/bin/agy', spawn, baseEnv: { PATH: '/usr/bin', HOME: '/h' },
    newId: () => `id-${++n}`, readySettleMs: 300, quietHintMs: 60_000,
    run: async () => ({ code: 0, stdout: JSON.stringify(FIXTURE.models) }),
  })
  drivers.push(driver)
  const messages = new Map<string, DriverMessage>()
  const statuses: StatusEvent[] = []
  const permissions: DriverPermission[] = []
  const deltas: string[] = []
  const failures: Array<{ message: string; code?: string | undefined }> = []
  const willChange: string[] = []
  const providers: string[] = []
  driver.events.on('message', (m) => messages.set(m.id, m))
  driver.events.on('delta', (d) => deltas.push(d.text))
  driver.events.on('status', (s) => statuses.push(s))
  driver.events.on('permission', (p) => permissions.push(p))
  driver.events.on('failure', (f) => failures.push(f))
  driver.events.on('fileWillChange', (f) => willChange.push(f.path))
  driver.events.on('providerSession', (p) => providers.push(p.providerSessionId))
  const parts = () => [...messages.values()].flatMap((m) => m.parts.map((p) => ({ ...p, role: m.role })))
  return { cwd, driver, spawns, messages, statuses, permissions, deltas, failures, willChange, providers, parts }
}
const last = (s: StatusEvent[]) => s.at(-1)?.status

describe('AgyStreamDriver (fake agy replaying the stream-json fixture)', () => {
  it('streams a reply, captures the conversation id and reports usage', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: { IDX_AGY_ACCOUNT: 'business' } })
    expect(t.spawns[0]!.args).toEqual(['--output-format', 'stream-json', '--input-format', 'stream-json', '--disable-slash-commands'])
    expect(t.spawns[0]!.env.PATH).toBe('/fake/bin:/usr/bin')
    expect(last(t.statuses)).toBe('idle')
    await t.driver.send({ text: 'hi' })
    expect(last(t.statuses)).toBe('working')
    await until(() => last(t.statuses) === 'done', 'done')
    expect(t.deltas.join('')).toBe('Hello from Antigravity.')
    expect(t.parts().find((p) => p.type === 'text' && p.role === 'assistant')).toMatchObject({ text: 'Hello from Antigravity.' })
    expect(t.driver.providerSessionId).toBe(`agy:${CID}`)
    expect(t.providers).toContain(`agy:${CID}`)
    await until(() => t.parts().some((p) => p.type === 'usage'), 'usage')
    expect(t.parts().find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 1200, outputTokens: 8, costUsd: 0 })
  })

  it('renders a write as a Write tool step, snapshots before it, and reports the file change', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'accept-edits', profileEnv: {} })
    expect(t.spawns[0]!.args).toContain('accept-edits')
    await t.driver.send({ text: 'WRITE a file' })
    await until(() => last(t.statuses) === 'done', 'done')
    const use = t.parts().find((p) => p.type === 'tool_use')
    expect(use).toMatchObject({ name: 'Write', input: { file_path: `${t.cwd}/hello.txt`, content: 'hi from agy\n' } })
    expect(t.willChange).toEqual([`${t.cwd}/hello.txt`])
    expect(t.parts().find((p) => p.type === 'tool_result')).toMatchObject({ output: 'Created hello.txt', isError: false })
    await until(() => t.parts().some((p) => p.type === 'files_changed'), 'files_changed')
    expect(t.parts().find((p) => p.type === 'files_changed')).toMatchObject({ files: [{ path: `${t.cwd}/hello.txt`, add: 1, del: 0 }] })
    expect(t.parts().find((p) => p.type === 'worked')).toMatchObject({ toolCount: 1 })
    // Thinking tokens count as output (usage delta from the session-cumulative counters).
    expect(t.parts().find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 2600, outputTokens: 52 })
  })

  it('turns a headless denial into an approval card; Allow re-runs once with approvals on, then back', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'run the TEST suite' })
    await until(() => t.permissions.length === 1, 'permission')
    expect(last(t.statuses)).toBe('needs_you')
    expect(t.parts().find((p) => p.type === 'tool_use')).toMatchObject({ name: 'Bash', input: { command: 'npm test' } })
    expect(t.parts().find((p) => p.type === 'tool_result')).toMatchObject({ isError: true })
    const card = t.permissions[0]!
    expect(card).toMatchObject({ tool: 'Antigravity', defaultToNo: true, allowAlways: true })
    expect(card.input).toMatchObject({ skipped: ['npm test (allow rule: command(npm))'] })
    t.driver.answerPermission(card.id, { decision: 'allow' })
    await until(() => t.spawns.length === 2, 'relaunch')
    expect(t.spawns[1]!.args).toEqual(expect.arrayContaining(['--conversation', CID, '--dangerously-skip-permissions']))
    await until(() => last(t.statuses) === 'done', 'done')
    expect(t.parts().some((p) => p.type === 'tool_result' && p.output === '1 passing')).toBe(true)
    // The next ordinary message goes back to the chosen mode (no skip flag).
    await t.driver.send({ text: 'hi' })
    await until(() => t.spawns.length === 3, 'relaunch without skip')
    expect(t.spawns[2]!.args).not.toContain('--dangerously-skip-permissions')
    await until(() => last(t.statuses) === 'done', 'done 2')
  })

  it('Deny leaves the turn done and starts nothing', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'TEST' })
    await until(() => t.permissions.length === 1, 'permission')
    t.driver.answerPermission(t.permissions[0]!.id, { decision: 'deny' })
    expect(last(t.statuses)).toBe('done')
    expect(t.spawns).toHaveLength(1)
  })

  it('plan mode and model changes relaunch between turns with --conversation', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'done')
    expect((await t.driver.supportedModels()).map((m) => m.value)).toEqual(['gemini-fixture-pro', 'gemini-fixture-flash'])
    await t.driver.setMode('plan')
    await t.driver.setModel('gemini-fixture-flash')
    await t.driver.setModel('opus') // another CLI's alias is never sent
    await t.driver.send({ text: 'hi again' })
    await until(() => t.spawns.length === 2, 'relaunch')
    expect(t.spawns[1]!.args).toEqual(expect.arrayContaining(['--conversation', CID, '--mode', 'plan', '--model', 'gemini-fixture-flash']))
    expect(t.spawns[1]!.args).not.toContain('opus')
  })

  it('Stop ends the turn at once, and the next message resumes the conversation', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'first')
    await t.driver.send({ text: 'WRITE' })
    await t.driver.interrupt()
    expect(last(t.statuses)).toBe('idle')
    expect(t.driver.running).toBe(false)
    await t.driver.send({ text: 'hi' })
    await until(() => t.spawns.length === 2, 'relaunch')
    expect(t.spawns[1]!.args).toEqual(expect.arrayContaining(['--conversation', CID]))
    await until(() => last(t.statuses) === 'done', 'resumed turn')
    expect(t.failures).toEqual([])
  })

  it('resume launches agy with --conversation and refuses fork', async () => {
    const t = rig()
    await t.driver.resume({ cwd: t.cwd, mode: 'ask', profileEnv: {}, providerSessionId: `agy:${CID}` })
    expect(t.spawns[0]!.args).toEqual(expect.arrayContaining(['--conversation', CID]))
    expect(t.driver.providerSessionId).toBe(`agy:${CID}`)
    await expect(t.driver.resume({ cwd: t.cwd, mode: 'ask', profileEnv: {}, providerSessionId: `agy:${CID}`, fork: true })).rejects.toThrow(/fork/)
  })

  it('signed out: kills agy on the auth prompt, never writes the prompt to it, and says how to sign in', async () => {
    const t = rig({ FAKE_AGY_SIGNED_OUT: '1' })
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi' })
    await until(() => t.failures.length > 0, 'failure')
    expect(t.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(t.failures[0]!.message).toMatch(/Sign in on Home/)
    expect(last(t.statuses)).toBe('error')
    expect(t.driver.running).toBe(false)
    // The fake answers its stdin line with a `result`; none arrived, so the prompt was never written as an auth code.
    expect(t.deltas).toEqual([])
  })
})

describe('agy stream-json mapping', () => {
  it('parses the real envelope, a flat payload, and skips junk', () => {
    expect(parseAgyLine('{"event":"result","result":{"status":"ERROR","error":"authentication failed or timed out"}}'))
      .toEqual({ event: 'result', data: { status: 'ERROR', error: 'authentication failed or timed out' } })
    expect(parseAgyLine('{"event":"step_update","step_index":1,"text_delta":"x"}')).toMatchObject({ event: 'step_update', data: { text_delta: 'x' } })
    expect(parseAgyLine('Fetching…')).toBeNull()
    expect(parseAgyLine('{"event":"something_new"}')).toEqual({ event: 'other', name: 'something_new' })
  })
  it('presents agy tools under Claude names, resolving relative paths', () => {
    expect(presentAgyTool({ tool_name: 'replace_file_content', tool_info: { parameters: '{"TargetFile":"src/a.ts"}' } }, '/p')).toMatchObject({ name: 'Edit', path: '/p/src/a.ts' })
    expect(presentAgyTool({ tool_name: 'grep_search', tool_info: { parameters: { Query: 'foo' } } }, '/p').input).toMatchObject({ pattern: 'foo' })
    expect(presentAgyTool({ tool_name: 'invoke_subagent' }, '/p').name).toBe('invoke_subagent')
  })
  it('describes denied actions of any shape, computes usage deltas, parses model lists', () => {
    expect(describeDenied(['run_command', { command: 'ls', rule: 'command(ls)' }, 7])).toEqual(['run_command', 'ls (allow rule: command(ls))', '7'])
    expect(usageDelta({ input_tokens: 50, output_tokens: 10, thinking_tokens: 5 }, { input: 20, output: 5 })).toEqual({ input: 30, output: 10 })
    expect(parseAgyModels('{"models":[{"id":"a","name":"A"}]}')).toEqual([{ value: 'a', displayName: 'A', description: '' }])
    expect(parseAgyModels('a-1\nb-2\n')).toHaveLength(2)
  })
  it('decodes agy ids (non-UUID tokens allowed, injection refused)', () => {
    expect(decodeAgyId('agy:abc_123')).toEqual({ backend: 'agy', id: 'abc_123' })
    expect(() => decodeAgyId('agy:--dangerously-skip-permissions')).toThrow()
  })
})

describe('GeminiSession transport choice', () => {
  const deps = (want: 'acp' | 'agy-stream' | 'terminal') => ({
    acp: { geminiPath: () => '/x' },
    terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty in this test')) } },
    agy: { agyPath: () => '/x/agy', spawn: (() => { throw new Error('spawned') }) as AcpSpawn },
    choose: async () => want,
  })
  it('an agy: conversation never goes to the gemini CLI; a gemini: one never goes to agy', async () => {
    const s = new GeminiSession('s', deps('acp'))
    await s.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: `agy:${CID}` }).catch(() => undefined)
    expect(s.transport).toBe('terminal')
    const g = new GeminiSession('g', deps('agy-stream'))
    await g.resume({ cwd: '/tmp', mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${CID}` }).catch(() => undefined)
    expect(g.transport).toBe('acp')
  })
  it('a business profile runs agy in the chat view', async () => {
    const s = new GeminiSession('s', deps('agy-stream'))
    await s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }).catch(() => undefined)
    expect(s.transport).toBe('agy-stream')
  })
})
