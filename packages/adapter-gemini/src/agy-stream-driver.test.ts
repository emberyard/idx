import { spawn as nodeSpawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGY_CHAT } from '@idx/protocol/config'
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

function rig(env: Record<string, string> = {}, o: { signedIn?: boolean; failSpawnAt?: number; tap?: string[] } = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'idx-agy-')))
  const spawns: Array<{ args: readonly string[]; env: Record<string, string> }> = []
  let failed = false
  const spawn: AcpSpawn = (_file, args, so) => {
    if (o.failSpawnAt !== undefined && spawns.length === o.failSpawnAt && !failed) { failed = true; throw new Error('spawn failed (test)') }
    spawns.push({ args, env: so.env })
    const child = nodeSpawn(process.execPath, [FAKE, ...args], { cwd: so.cwd, env: { ...so.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    if (o.tap) { const w = child.stdin.write.bind(child.stdin) as (c: unknown, ...a: unknown[]) => boolean; child.stdin.write = ((c: unknown, ...a: unknown[]) => { o.tap!.push(String(c)); return w(c, ...a) }) as typeof child.stdin.write }
    return child
  }
  const runs: string[] = []
  const runEnvs: Array<Readonly<Record<string, string>> | undefined> = []
  let n = 0
  const driver = new AgyStreamDriver('s1', {
    agyPath: () => '/fake/bin/agy', spawn, baseEnv: { PATH: '/usr/bin', HOME: '/h' },
    newId: () => `id-${++n}`, readySettleMs: 300, quietHintMs: 60_000,
    run: async (_f, args, _t, runEnv) => {
      runs.push(args.join(' '))
      runEnvs.push(runEnv)
      return o.signedIn === false ? { code: 1, stdout: '', stderr: 'Error: Please sign in to view available models.' } : { code: 0, stdout: JSON.stringify(FIXTURE.models) }
    },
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
  return { cwd, driver, spawns, runs, runEnvs, messages, statuses, permissions, deltas, failures, willChange, providers, parts }
}
const last = (s: StatusEvent[]) => s.at(-1)?.status

describe('AgyStreamDriver (fake agy replaying the stream-json fixture)', () => {
  it('ticket 830: the sign-in check runs with the account\'s own HOME, the same one the chat process gets', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: { IDX_AGY_ACCOUNT: 'business', HOME: '/data/accounts/a1/agy-home' } })
    expect(t.runEnvs[0]?.HOME).toBe('/data/accounts/a1/agy-home')
    expect(t.spawns[0]!.env.HOME).toBe('/data/accounts/a1/agy-home')
  })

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
    expect(t.failures[0]!.message).toMatch(/Sign in on New chat/)
    expect(last(t.statuses)).toBe('error')
    expect(t.driver.running).toBe(false)
    // The fake answers its stdin line with a `result`; none arrived, so the prompt was never written as an auth code.
    expect(t.deltas).toEqual([])
  })
})

describe('AgyStreamDriver hardening (verify-refute round)', () => {
  it('a signed-out agy is never spawned: `agy models` is checked first (no sign-in flow, nothing on stdin)', async () => {
    const t = rig({ FAKE_AGY_SIGNED_OUT: '1' }, { signedIn: false })
    await expect(t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })).rejects.toThrow(/Sign in on New chat/)
    expect(t.runs).toEqual(['models --output-format json'])
    expect(t.spawns).toHaveLength(0)
    expect(t.failures[0]).toMatchObject({ code: 'not_signed_in' })
    await expect(t.driver.send({ text: 'hi' })).rejects.toThrow(/Sign in on New chat/)
    expect(t.spawns).toHaveLength(0)
  })

  it('plan mode stays read-only: no approval card and never --dangerously-skip-permissions, even after "always"', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'TEST' })
    await until(() => t.permissions.length === 1, 'card')
    t.driver.answerPermission(t.permissions[0]!.id, { decision: 'always' })
    await until(() => last(t.statuses) === 'done' && t.spawns.length === 2, 'approved re-run')
    expect(t.spawns[1]!.args).toContain('--dangerously-skip-permissions')
    await t.driver.setMode('plan')
    await t.driver.send({ text: 'TEST' })
    await until(() => t.spawns.length === 3, 'plan relaunch')
    expect(t.spawns[2]!.args).toEqual(expect.arrayContaining(['--mode', 'plan']))
    expect(t.spawns[2]!.args).not.toContain('--dangerously-skip-permissions')
    await until(() => last(t.statuses) === 'done', 'plan turn done')
    expect(t.permissions).toHaveLength(1) // the denial in plan mode raised no new card
  })

  it('a failed approved re-run reports the failure and does not leak approvals into the next message', async () => {
    const t = rig({}, { failSpawnAt: 1 })
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'TEST' })
    await until(() => t.permissions.length === 1, 'card')
    t.driver.answerPermission(t.permissions[0]!.id, { decision: 'allow' })
    await until(() => last(t.statuses) === 'error', 'error')
    expect(t.failures.at(-1)?.message).toMatch(/spawn failed/)
    // Next ordinary message: the one-off approval is gone.
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'next turn')
    expect(t.spawns).toHaveLength(2)
    expect(t.spawns[1]!.args).not.toContain('--dangerously-skip-permissions')
  })

  it('two quick sends start one process, and a model value that looks like a flag is refused', async () => {
    const t = rig()
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.setMode('accept-edits') // forces a relaunch on the next send
    await Promise.all([t.driver.send({ text: 'hi' }), t.driver.send({ text: 'hi' })])
    await until(() => last(t.statuses) === 'done', 'done')
    expect(t.spawns).toHaveLength(2)
    await t.driver.setModel('--dangerously-skip-permissions')
    await t.driver.send({ text: 'hi' })
    await until(() => last(t.statuses) === 'done', 'done 2')
    expect(t.spawns.flatMap((x) => x.args)).not.toContain('--model')
  })

  it('stop during the sign-in probe never spawns', async () => {
    let release: (v: { code: number; stdout: string }) => void = () => undefined
    const gate = new Promise<{ code: number; stdout: string }>((r) => { release = r })
    let probed = false
    const spawns: unknown[] = []
    const d = new AgyStreamDriver('stop-probe', {
      agyPath: () => '/x/agy',
      run: () => { probed = true; return gate },
      spawn: () => { spawns.push(1); throw new Error('spawned') },
    })
    drivers.push(d)
    const starting = d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await until(() => probed, 'probe')
    await d.stop()
    release({ code: 0, stdout: '["m-1"]' })
    await starting
    expect(spawns).toEqual([])
    expect(d.status).toBe('idle')
  })

  it('a child that already died by signal is not SIGKILL', async () => {
    vi.useFakeTimers()
    try {
      const kills: Array<string | undefined> = []
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
        exitCode: null as number | null, signalCode: null as string | null,
        kill(sig?: string) { kills.push(sig ?? 'SIGTERM'); return true },
      })
      const d = new AgyStreamDriver('sig', {
        agyPath: () => '/x/agy', spawn: () => proc as never, readySettleMs: 60_000,
        run: async () => ({ code: 0, stdout: '["m-1"]' }),
      })
      drivers.push(d)
      await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
      const stopping = d.stop()
      proc.signalCode = 'SIGTERM'
      proc.emit('exit', null, 'SIGTERM')
      await vi.advanceTimersByTimeAsync(AGY_CHAT.killGraceMs)
      await stopping
      expect(kills).toEqual(['SIGTERM'])
    } finally { vi.useRealTimers() }
  })

  it('agy closing stdin (EPIPE) ends the turn calmly, no uncaught error', async () => {
    const stdin = new PassThrough()
    const proc = Object.assign(new EventEmitter(), {
      stdin, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null,
      kill: () => true,
    })
    const d = new AgyStreamDriver('e', { agyPath: () => '/x/agy', spawn: () => proc as never, readySettleMs: 1, run: async () => ({ code: 0, stdout: '["m-1"]' }) })
    drivers.push(d)
    const failures: string[] = []
    d.events.on('failure', (f) => failures.push(f.message))
    await d.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} })
    await d.send({ text: 'hi' })
    stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    await until(() => d.status === 'error', 'error')
    expect(failures.at(-1)).toMatch(/EPIPE/)
  })

  it('only agy\'s own sign-in lines count as an auth prompt', () => {
    const re = new RegExp(AGY_CHAT.authPromptPattern, 'i')
    expect(re.test('Authentication required. Please visit the URL to log in:')).toBe(true) // real capture
    expect(re.test('Waiting for authentication (timeout 60s)...')).toBe(true)
    expect(re.test('Or, paste the authorization code here and press Enter:')).toBe(true)
    expect(re.test('warn: MCP server "linear": Authentication required, skipping tools')).toBe(false)
    expect(re.test('Please sign in to view available models.')).toBe(false)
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
    expect(usageDelta({ input_tokens: 50, output_tokens: 10, thinking_tokens: 5 }, { input: 20, output: 5 })).toEqual({ input: 30, output: 10, reasoning: 5 })
    // IDX-496: cache reads and thinking are cumulative counters like the rest; a turn gets the difference.
    expect(usageDelta({ input_tokens: 90, output_tokens: 12, thinking_tokens: 9, cache_read_tokens: 40 }, { input: 50, output: 15, cacheRead: 30, thinking: 5 })).toEqual({ input: 40, output: 6, cacheRead: 10, reasoning: 4 })
    expect(parseAgyModels('{"models":[{"id":"a","name":"A"}]}')).toEqual([{ value: 'a', displayName: 'A', description: '' }])
    expect(parseAgyModels('a-1\nb-2\n')).toHaveLength(2)
    expect(parseAgyModels('Error:\nFetching')).toEqual([])
  })
  it('decodes agy ids (non-UUID tokens allowed, injection refused)', () => {
    expect(decodeAgyId('agy:abc_123')).toEqual({ backend: 'agy', id: 'abc_123' })
    expect(() => decodeAgyId('agy:--dangerously-skip-permissions')).toThrow()
  })
})

describe('GeminiSession transport choice', () => {
  const deps = (want: 'acp' | 'agy-stream' | 'terminal') => ({
    acp: { geminiPath: () => '/x', spawn: (() => { throw new Error('spawned') }) as AcpSpawn }, // never a real process (timed out under load)
    // IDX-690: a fake finder too; without it the terminal driver asks the real login shell (`zsh -lic`), seconds under load.
    terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty in this test')) }, which: async () => null },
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
  it('two starts share one spawn', async () => {
    let spawns = 0
    const s = new GeminiSession('s', {
      acp: { geminiPath: () => '/x', spawn: (() => { spawns += 1; throw new Error('spawned') }) as AcpSpawn },
      terminal: { terminals: { openHandle: () => Promise.reject(new Error('no pty in this test')) }, which: async () => null },
      agy: { agyPath: () => '/x/agy', spawn: (() => { throw new Error('agy') }) as AcpSpawn },
      choose: async () => 'acp',
    })
    await Promise.allSettled([
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
      s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }),
    ])
    expect(spawns).toBe(1)
  })

  it('a business profile runs agy in the chat view', async () => {
    const s = new GeminiSession('s', deps('agy-stream'))
    await s.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }).catch(() => undefined)
    expect(s.transport).toBe('agy-stream')
  })
})

describe('AgyStreamDriver working rules context (IDX-547)', () => {
  it('takes SendInput.context ahead of the message in the same stream-json line; the chat shows only what was typed', async () => {
    const tap: string[] = []
    const t = rig({}, { tap })
    expect(t.driver.acceptsContext).toBe(true)
    await t.driver.start({ cwd: t.cwd, mode: 'ask', profileEnv: {} })
    await t.driver.send({ text: 'hi', context: 'IDX working rules: be parallel' })
    await until(() => last(t.statuses) === 'done', 'done')
    const lines = tap.flatMap((c) => c.split('\n')).filter(Boolean).map((l) => JSON.parse(l) as { event: string; message: { content: string } })
    expect(lines).toEqual([{ event: 'user', message: { content: 'IDX working rules: be parallel\n\nhi' } }])
    expect(JSON.stringify([...t.messages.values()].filter((m) => m.role === 'user'))).not.toContain('be parallel')
    expect(t.failures).toEqual([])
  })
})

describe('fake agy rejects wrong shapes (IDX-560)', () => {
  const run = (args: string[], input = '') => spawnSync(process.execPath, [FAKE, ...args], { input, encoding: 'utf8', timeout: 10_000 })
  it('refuses unknown flags, a missing value, a half-set stream mode and an unknown mode', () => {
    for (const bad of [['--bogus'], ['--model'], ['--output-format', 'stream-json'], ['--output-format', 'json', '--input-format', 'stream-json'], ['--output-format', 'stream-json', '--input-format', 'stream-json', '--mode', 'yolo'], ['models', '--json']]) {
      expect(run(bad).status, bad.join(' ')).toBe(2)
    }
  })
  it('refuses an input line that is not {event:"user", message:{content:string}}', () => {
    const stream = ['--output-format', 'stream-json', '--input-format', 'stream-json']
    for (const line of ['not json', '{"message":{"content":"hi"}}', '{"event":"user","message":{"content":5}}']) {
      const r = run(stream, `${line}\n`)
      expect(r.status, line).toBe(1)
      expect(r.stdout).toContain('invalid input line')
    }
  })
})
