import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GEMINI_CLI, geminiVersionStatus } from '@idx/protocol/config'
import type { DriverMessage, DriverPermission, StatusEvent } from '@idx/protocol/driver'
import { GeminiAcpDriver } from './acp-driver.js'
import { probeGeminiCatalog } from './acp-probe.js'
import { loadFixture, replay } from './acp-replay.js'

/**
 * IDX-107: the Gemini CLI versions IDX is verified against (GEMINI_CLI.verified) stay tied to real recordings. Each
 * `fixtures/gemini-<version>-acp.jsonl` is an exchange recorded from that release (model calls served by a local fake,
 * fake key), and the newest one is replayed through the driver end to end. Moving `verified.max` without recording that
 * version fails here.
 */
const DIR = new URL('./fixtures/', import.meta.url)
const recorded = readdirSync(DIR).map((f) => /^gemini-(\d+\.\d+\.\d+)-acp\.jsonl$/.exec(f)?.[1]).filter((v): v is string => v !== undefined)
const agentVersion = (v: string): unknown => {
  const init = loadFixture(new URL(`gemini-${v}-acp.jsonl`, DIR)).find((l) => l.dir === 'in' && l.msg.id === 1 && l.msg.result !== undefined)
  return (init?.msg.result as { agentInfo?: { version?: string } } | undefined)?.agentInfo?.version
}

describe('Gemini CLI verified range (IDX-107)', () => {
  it('min and max each have a recording, made by that very CLI version', () => {
    expect(recorded).toContain(GEMINI_CLI.verified.min)
    expect(recorded).toContain(GEMINI_CLI.verified.max)
    for (const v of recorded) expect(agentVersion(v), `fixtures/gemini-${v}-acp.jsonl`).toBe(v)
  })

  it('every recording is inside the range, and max is the newest recording', () => {
    for (const v of recorded) expect(geminiVersionStatus(v), v).toBe('verified')
    const newest = [...recorded].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)
    expect(newest).toBe(GEMINI_CLI.verified.max)
  })

  it('geminiVersionStatus: newer / older / pre-releases / junk', () => {
    const r = { min: '0.63.0', max: '0.64.0' }
    expect(geminiVersionStatus('0.64.0', r)).toBe('verified')
    expect(geminiVersionStatus('0.63.2', r)).toBe('verified')
    expect(geminiVersionStatus('v0.64.0-nightly.20261001', r)).toBe('verified')
    expect(geminiVersionStatus('0.64.1', r)).toBe('newer')
    expect(geminiVersionStatus('0.65.0-preview.0', r)).toBe('newer')
    expect(geminiVersionStatus('1.0.0', r)).toBe('newer')
    expect(geminiVersionStatus('0.62.9', r)).toBe('older')
    expect(geminiVersionStatus('gemini', r)).toBe('unknown')
    expect(geminiVersionStatus(undefined, r)).toBe('unknown')
  })
})

const CWD = '/tmp/idx-acp-fixture/proj'
const SID = '93445f22-a130-497a-9f6b-a774484c5818'
const tick = () => new Promise((r) => setTimeout(r, 5))
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) { if (cond()) return; await tick() }
  throw new Error(`timed out waiting for ${what}`)
}

describe('GeminiAcpDriver (recorded gemini 0.64.0 exchange, IDX-107)', () => {
  const FIXTURE = loadFixture(new URL('gemini-0.64.0-acp.jsonl', DIR))

  it('handshake, custom model id, untrusted-folder mode emulation, a reply ending in "?" is done, approval, write, resume', async () => {
    const r = replay(FIXTURE, ['A', 'B'])
    const writes: string[] = []
    let n = 0
    const statuses: StatusEvent[] = []
    const perms: DriverPermission[] = []
    const messages = new Map<string, DriverMessage>()
    const failures: unknown[] = []
    const make = (id: string) => {
      const d = new GeminiAcpDriver(id, {
        geminiPath: () => '/fake/gemini', spawn: r.spawn, baseEnv: { PATH: '/usr/bin' }, newId: () => `id-${++n}`, now: () => 1000 + n,
        customModelsFor: () => ['gemini-4-argon'], writeTextFile: async (p) => { writes.push(p) }, replayQuietMs: 2000,
      })
      d.events.on('status', (s) => statuses.push(s))
      d.events.on('permission', (p) => perms.push(p))
      d.events.on('message', (m) => messages.set(m.id, m))
      d.events.on('failure', (f) => failures.push(f))
      return d
    }
    const driver = make('s1')
    const last = () => statuses.at(-1)?.status

    await driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    expect(driver.providerSessionId).toBe(`gemini:${SID}`)
    expect((await driver.supportedModels()).map((m) => m.value)).toContain('auto')
    expect(await driver.supportedModes()).toEqual(['default', 'autoEdit', 'yolo', 'plan'])

    // IDX-97: a typed model id goes through session/set_model; 0.64.0 accepts it (model_usage later names it).
    await driver.setModel('gemini-4-argon')
    // Untrusted folder: autoEdit is refused ("Cannot enable privileged approval modes…"), IDX keeps `default` and emulates.
    await driver.setMode('accept-edits')
    expect(statuses.some((s) => /kept its current mode/.test(s.detail ?? ''))).toBe(false)
    await driver.setMode('ask')

    // IDX-93: "…Is there anything else?" ends the turn as done, never waiting.
    const t1 = statuses.length
    await driver.send({ text: 'say hi' })
    await until(() => last() === 'done', 'turn 1 done')
    expect(statuses.slice(t1).map((s) => s.status)).toEqual(['working', 'done'])
    expect([...messages.values()].flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'usage', inputTokens: 11, outputTokens: 7 }))

    // Approval → needs_you → allow → fs/write_text_file through IDX → done. (IDX-238: `usage_update` now feeds the context meter.)
    await driver.send({ text: `WRITE a file cwd=${CWD}` })
    await until(() => perms.length === 1, 'permission')
    expect(perms[0]).toMatchObject({ tool: 'Write', title: 'Writing to hello.txt' })
    expect(last()).toBe('needs_you')
    driver.answerPermission(perms[0]!.id, { decision: 'allow' })
    await until(() => last() === 'done', 'turn 2 done')
    expect(writes).toEqual([`${CWD}/hello.txt`])
    expect([...messages.values()].flatMap((m) => m.parts)).toContainEqual({ type: 'files_changed', files: [{ path: `${CWD}/hello.txt`, add: 1, del: 0 }] })
    await driver.stop()

    // session/load: the replayed history is dropped (ends at available_commands_update); the new reply shows.
    const before = messages.size
    // A later IDX run reopens the chat (a fresh driver: no model picked, so no set_model).
    const reopened = make('s1')
    await reopened.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: `gemini:${SID}` })
    expect(reopened.providerSessionId).toBe(`gemini:${SID}`)
    await reopened.send({ text: 'say hi again' })
    await until(() => last() === 'done', 'turn after load done')
    const after = [...messages.values()].slice(before).filter((m) => m.role === 'assistant')
    expect(after.map((m) => m.parts.map((p) => ('text' in p ? p.text : p.type)).join(''))).toEqual(['Hello from fake gemini (gemini-3.1-pro-preview). Is there anything else?'])
    await reopened.stop()
    expect(failures).toEqual([])
    expect(r.errors).toEqual([])
  })

  it('the catalog probe reads models + modes with no prompt', async () => {
    const lines = FIXTURE.filter((l) => l.proc === 'C')
    const r = replay(lines, ['C'])
    const out = await probeGeminiCatalog({ geminiPath: () => '/g', cwd: '/tmp/p', spawn: r.spawn })
    expect(out.models.length).toBeGreaterThan(0)
    expect(out.modes).toEqual(['default', 'autoEdit', 'yolo', 'plan'])
    expect(r.sent.map((m) => m.method)).toEqual(['initialize', 'session/new'])
  })
})

describe(`GeminiAcpDriver (recorded gemini ${GEMINI_CLI.verified.max} exchange, IDX-107)`, () => {
  const FIXTURE = loadFixture(new URL(`gemini-${GEMINI_CLI.verified.max}-acp.jsonl`, DIR))

  it('initialize, session/new and one short prompt replay through the driver', async () => {
    const r = replay(FIXTURE, ['A'])
    const statuses: StatusEvent[] = []
    const messages = new Map<string, DriverMessage>()
    const failures: unknown[] = []
    const driver = new GeminiAcpDriver('s1', {
      geminiPath: () => '/fake/gemini', spawn: r.spawn, baseEnv: { PATH: '/usr/bin' }, newId: () => 'id-1', now: () => 1000,
    })
    driver.events.on('status', (s) => statuses.push(s))
    driver.events.on('message', (m) => messages.set(m.id, m))
    driver.events.on('failure', (f) => failures.push(f))
    await driver.start({ cwd: CWD, mode: 'ask', profileEnv: {} })
    expect(driver.providerSessionId).toBe(`gemini:${SID}`)
    expect((await driver.supportedModels()).map((m) => m.value)).toContain('auto')
    expect(await driver.supportedModes()).toEqual(['default', 'autoEdit', 'yolo', 'plan'])
    const before = statuses.length
    await driver.send({ text: 'reply with the word ok' })
    await until(() => statuses.at(-1)?.status === 'done', 'turn done')
    const text = [...messages.values()].filter((m) => m.role === 'assistant').flatMap((m) => m.parts).map((p) => ('text' in p ? p.text : '')).join('')
    expect(text).toContain('ok')
    expect(statuses.slice(before).map((s) => s.status)).toEqual(['working', 'done'])
    expect([...messages.values()].flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'usage', inputTokens: 20846, outputTokens: 1 }))
    // IDX-238: the capture's `usage_update` { used: 20847, size: 1048576 } is the context meter; `result.usage.thoughtTokens` the reasoning count.
    expect([...messages.values()].flatMap((m) => m.parts)).toContainEqual({ type: 'context', usedTokens: 20847, maxTokens: 1048576, percentage: (20847 / 1048576) * 100 })
    expect([...messages.values()].flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'usage', reasoningTokens: 29 }))
    await driver.stop()
    expect(failures).toEqual([])
    expect(r.errors).toEqual([])
  })

  it('the catalog probe reads the 0.65.0 lists with no prompt', async () => {
    const r = replay(FIXTURE, ['A'])
    const out = await probeGeminiCatalog({ geminiPath: () => '/g', cwd: CWD, spawn: r.spawn })
    expect(out.models.map((m) => m.value)).toContain('auto')
    expect(out.modes).toEqual(['default', 'autoEdit', 'yolo', 'plan'])
    expect(r.sent.map((m) => m.method)).toEqual(['initialize', 'session/new'])
    expect(r.errors).toEqual([])
  })
})

/**
 * IDX-199: Gemini CLI 0.65.0 has NO mid-turn input. Read from the installed 0.65.0 bundle: its ACP `prompt()` starts with
 * `this.pendingPrompt?.abort()`, so a second `session/prompt` cancels the running one instead of folding into it. IDX therefore
 * holds a message typed mid-turn itself and sends it when the turn ends (SessionDriver.midTurnInput absent), and never offers
 * Send now for Gemini. When `verified.max` moves, re-read that method (and `chunk/gemini-*.js` `async prompt(params)`) before
 * letting any Gemini driver claim `midTurnInput`.
 */
describe('Gemini has no mid-turn input (IDX-199)', () => {
  it('no Gemini driver claims midTurnInput, and the verified max is the version the behaviour was read from', () => {
    const d = new GeminiAcpDriver('s1', { geminiPath: () => '/fake/gemini', baseEnv: {}, newId: () => 'x', now: () => 1 })
    expect((d as { midTurnInput?: boolean }).midTurnInput).not.toBe(true)
    expect(GEMINI_CLI.verified.max, 'moved: re-check ACP session/prompt mid-turn behaviour, then update this guard').toBe('0.65.0')
  })
})
