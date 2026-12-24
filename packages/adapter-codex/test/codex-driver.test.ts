import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CODEX_CLI, PERMISSION_MODE_IDS } from '@idx/protocol/config'
import type { DriverMessage, DriverPermission, IdxPermissionMode, SessionStatus } from '@idx/protocol/driver'
import { CodexDriver } from '../src/codex-driver.js'
import { FakeAppServer, MODEL, type FakeOptions, type Frame } from './fake-app-server.js'

const CWD = '/proj'
const drivers: CodexDriver[] = []
afterEach(async () => { for (const d of drivers.splice(0)) await d.stop().catch(() => undefined) })

function make(o: FakeOptions = {}, deps: Partial<ConstructorParameters<typeof CodexDriver>[1]> = {}) {
  const server = new FakeAppServer(o)
  const d = new CodexDriver('s1', { codexPath: () => '/fake/bin/codex', spawn: server.spawn, baseEnv: {}, quietHintMs: 60_000, cancelGraceMs: 150, handshakeTimeoutMs: 3000, gate: () => ({ verified: true }), ...deps })
  drivers.push(d)
  const ev = {
    messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined }>, permissions: [] as DriverPermission[],
    failures: [] as Array<{ message: string; code?: string | undefined }>, resolved: [] as Array<{ id: string; resolvedAs: string }>, usage: [] as unknown[], fileWill: [] as Array<{ path: string }>,
    deltas: 0, logged: [] as string[],
  }
  d.events.on('message', (m) => ev.messages.push(m))
  d.events.on('status', (s) => ev.statuses.push(s))
  d.events.on('permission', (p) => ev.permissions.push(p))
  d.events.on('failure', (f) => ev.failures.push(f))
  d.events.on('permissionResolved', (r) => ev.resolved.push(r))
  d.events.on('usage', (u) => ev.usage.push(u))
  d.events.on('fileWillChange', (f) => ev.fileWill.push(f))
  d.events.on('delta', () => { ev.deltas++ })
  return { server, d, ev }
}
const start = (d: CodexDriver, mode: IdxPermissionMode = 'ask', model?: string) => d.start({ cwd: CWD, mode, profileEnv: {}, ...(model ? { model } : {}) })
const until = async (what: string, f: () => boolean, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 5)) } }
const textOf = (ms: DriverMessage[]) => ms.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')
const partsOf = (ms: DriverMessage[], type: string) => ms.flatMap((m) => m.parts).filter((p) => p.type === type)
const answered = (s: FakeAppServer): Array<Record<string, unknown>> => s.answers().map((f) => f.result as Record<string, unknown>)

/** One turn: `send`, wait for `turn/start`, script the notifications. */
async function turn(d: CodexDriver, s: FakeAppServer, script: (id: string) => void | Promise<void>, text = 'hi') {
  s.onTurn = script
  await d.send({ text })
  await s.until((f) => f.method === 'turn/start')
}

describe('start and a plain turn', () => {
  it('initializes on the stable surface, lists models, starts a read-only thread and reports it', async () => {
    const { server, d, ev } = make({ models: [MODEL('gpt-fake', { isDefault: true }), MODEL('hidden', { hidden: true })] })
    await start(d, 'ask', 'gpt-fake')
    const init = server.sent('initialize')[0]!
    expect((init.params as { capabilities: { experimentalApi: boolean } }).capabilities.experimentalApi).toBe(false)
    expect(server.received.some((f) => f.method === 'initialized' && f.id === undefined)).toBe(true)
    const t = server.sent('thread/start')[0]!.params!
    expect(t).toMatchObject({ cwd: CWD, model: 'gpt-fake', approvalPolicy: 'on-request', sandbox: 'read-only', approvalsReviewer: 'user' })
    expect(d.providerSessionId).toBe('0198d6a1-0000-7000-8000-000000000001')
    expect(d.status).toBe('idle')
    expect((await d.supportedModels()).map((m) => m.value)).toEqual(['gpt-fake']) // hidden models are not offered
    expect(ev.statuses.at(-1)?.status).toBe('idle')
  })

  it('streams deltas into one assistant message and ends done; usage only when Codex reported it', async () => {
    const { server, d, ev } = make({ rateLimits: { ordinaryUsageAllowed: true, rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_800_000_000 }, secondary: null, rateLimitReachedType: null }, rateLimitsByLimitId: null } })
    await start(d)
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      server.itemStarted(id, server.agentItem('m1', ''))
      server.agentDelta(id, 'm1', 'Hello ')
      server.agentDelta(id, 'm1', 'world')
      server.itemCompleted(id, server.agentItem('m1', 'Hello world'))
      server.tokenUsage(id, { totalTokens: 150, inputTokens: 100, cachedInputTokens: 40, outputTokens: 50, reasoningOutputTokens: 5 }, { totalTokens: 150, inputTokens: 100, outputTokens: 50 })
      server.turnCompleted(id)
    })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toBe('Hello world')
    const usage = partsOf(ev.messages, 'usage')[0] as { inputTokens: number; outputTokens: number; cacheReadTokens: number; lastInputTokens: number }
    expect(usage).toMatchObject({ inputTokens: 100, outputTokens: 50, cacheReadTokens: 40, lastInputTokens: 100 })
    expect(partsOf(ev.messages, 'context')[0]).toMatchObject({ usedTokens: 100, maxTokens: 258_000 })
    await until('limits', () => ev.usage.length > 0)
    expect(ev.usage.at(-1)).toEqual({ unifiedWindows: { primary: { utilization: 0.42, resetsAt: 1_800_000_000 } } })
  })

  it('missing data is unknown, never zero: no tokens, no window size, no limits -> no usage row, no context row, no meter', async () => {
    const { server, d, ev } = make() // rate limits answer an error
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); server.itemCompleted(id, server.agentItem('m1', 'ok')); server.turnCompleted(id) })
    await until('done', () => d.status === 'done')
    expect(partsOf(ev.messages, 'usage')).toEqual([])
    expect(partsOf(ev.messages, 'context')).toEqual([])
    expect(ev.usage).toEqual([])
  })

  it('ticket 1383: a token update that still equals the starting total stamps no 0 in / 0 out line; a real one does', async () => {
    const { server, d } = make()
    const live: { inputTokens?: number | undefined; outputTokens?: number | undefined }[] = []
    d.events.on('turnUsage', (u) => live.push(u))
    await start(d)
    await turn(d, server, (id) => {
      server.turnStarted(id)
      server.tokenUsage(id, { totalTokens: 0, inputTokens: 0, outputTokens: 0 }, { totalTokens: 0, inputTokens: 0, outputTokens: 0 })
      server.tokenUsage(id, { totalTokens: 30, inputTokens: 20, outputTokens: 10 }, { totalTokens: 30, inputTokens: 20, outputTokens: 10 })
      server.turnCompleted(id)
    })
    await until('done', () => d.status === 'done')
    expect(live).toEqual([{ inputTokens: 20, outputTokens: 10 }])
  })

  it('a window size Codex did not report (null) gives no context row, and a resumed thread (unknown starting total) gives no per-turn tokens', async () => {
    const { server, d, ev } = make()
    await d.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: 'thread-old' })
    await turn(d, server, (id) => { server.turnStarted(id); server.tokenUsage(id, { inputTokens: 900_000, outputTokens: 10, totalTokens: 900_010 }, { inputTokens: 5, outputTokens: 5, totalTokens: 10 }, null); server.turnCompleted(id) })
    await until('done', () => d.status === 'done' || d.status === 'idle')
    expect(partsOf(ev.messages, 'usage')).toEqual([])
    expect(partsOf(ev.messages, 'context')).toEqual([])
  })

  it('an empty turn says so instead of showing nothing', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id) })
    await until('done', () => d.status === 'done')
    expect(ev.statuses.at(-1)?.detail).toBe(CODEX_CLI.emptyTurn)
  })
})

describe('safety: every request is read-only and answers to the person, in every mode', () => {
  for (const mode of PERMISSION_MODE_IDS) {
    it(`mode ${mode}: thread/start, turn/start, a mode change, resume and fork all carry sandbox read-only and reviewer user`, async () => {
      const { server, d } = make()
      await start(d, mode)
      await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id) })
      await until('first turn done', () => d.status === 'done')
      for (const next of PERMISSION_MODE_IDS) {
        await d.setMode(next)
        await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id) })
        await until('turn done', () => d.status === 'done' || d.status === 'idle')
      }
      await d.stop()
      const forked = make()
      await forked.d.resume({ cwd: CWD, mode, profileEnv: {}, providerSessionId: 'thread-x', fork: true })
      const resumed = make()
      await resumed.d.resume({ cwd: CWD, mode, profileEnv: {}, providerSessionId: 'thread-y' })
      expect(forked.server.sent('thread/fork')).toHaveLength(1)
      expect(resumed.server.sent('thread/resume')).toHaveLength(1)
      const all = [...server.received, ...forked.server.received, ...resumed.server.received]
      for (const f of all) {
        if (f.method === 'thread/start' || f.method === 'thread/resume' || f.method === 'thread/fork') {
          expect(f.params, f.method).toMatchObject({ sandbox: 'read-only', approvalsReviewer: 'user' })
          expect(['on-request', 'never']).toContain(f.params!.approvalPolicy)
          expect(f.params).not.toHaveProperty('permissions')
          expect(f.params).not.toHaveProperty('config')
        }
        if (f.method === 'turn/start') {
          expect(f.params!.sandboxPolicy, 'turn/start').toEqual({ type: 'readOnly', networkAccess: false })
          expect(f.params!.approvalsReviewer).toBe('user')
          expect(['on-request', 'never']).toContain(f.params!.approvalPolicy)
        }
      }
      const text = JSON.stringify(all)
      for (const banned of ['danger-full-access', 'workspace-write', 'dangerFullAccess', 'workspaceWrite', 'externalSandbox', 'auto_review', 'guardian_subagent', 'bypass', 'yolo']) expect(text, banned).not.toContain(banned)
      expect(all.filter((f) => f.method === 'initialize').every((f) => (f.params as { capabilities: { experimentalApi: boolean } }).capabilities.experimentalApi === false)).toBe(true)
    })
  }

  it('Plan only runs `never` + read-only; Ask, Accept edits and Bypass run `on-request` + read-only; Auto and Don\'t ask run as Ask first and say so', async () => {
    const policy = async (mode: IdxPermissionMode) => {
      const { server, d, ev } = make()
      await start(d, mode)
      return { policy: server.sent('thread/start')[0]!.params!.approvalPolicy, notes: ev.statuses.map((s) => s.detail).filter(Boolean) as string[] }
    }
    expect((await policy('plan')).policy).toBe('never')
    for (const m of ['ask', 'accept-edits', 'bypass'] as const) expect((await policy(m)).policy).toBe('on-request')
    for (const m of ['auto', 'dont-ask'] as const) {
      const r = await policy(m)
      expect(r.policy).toBe('on-request')
      expect(r.notes.join(' ')).toContain(CODEX_CLI.modes[m].detail!)
    }
  })

  it('a Codex that reports a writable sandbox, another reviewer or another policy is stopped before any turn', async () => {
    for (const report of [{ sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: false } }, { sandbox: { type: 'dangerFullAccess' } }, { approvalsReviewer: 'auto_review' }, { approvalPolicy: 'never' }]) {
      const { server, d, ev } = make({ report })
      await expect(start(d, 'ask')).rejects.toThrow(/did not apply IDX's read-only setting/)
      expect(ev.failures.at(-1)?.code).toBe('unsafe_config')
      expect(d.status).toBe('error')
      expect(server.killed.length).toBeGreaterThan(0)
      await expect(d.send({ text: 'x' })).rejects.toThrow()
      expect(server.sent('turn/start')).toEqual([])
    }
  })

  it('IDX only ever sends the methods on its list; sign-in, config, file and raw command methods are refused before they leave', async () => {
    const { assertSafeRequest } = await import('../src/codex-config.js')
    for (const m of ['account/login/start', 'account/logout', 'command/exec', 'fs/writeFile', 'config/value/write', 'thread/shellCommand', 'mcpServer/tool/call', 'thread/inject_items']) expect(() => assertSafeRequest(m, {}), m).toThrow(/never sends/)
    expect(() => assertSafeRequest('thread/start', { sandbox: 'workspace-write', approvalsReviewer: 'user', approvalPolicy: 'on-request' })).toThrow(/read-only/)
    expect(() => assertSafeRequest('thread/start', { sandbox: 'read-only', approvalsReviewer: 'auto_review', approvalPolicy: 'on-request' })).toThrow(/person/)
    expect(() => assertSafeRequest('thread/start', { sandbox: 'read-only', approvalsReviewer: 'user', approvalPolicy: 'never', permissions: {} })).toThrow(/permission profile/)
    expect(() => assertSafeRequest('turn/start', { sandboxPolicy: { type: 'dangerFullAccess' }, approvalsReviewer: 'user', approvalPolicy: 'on-request' })).toThrow(/read-only/)
    expect(() => assertSafeRequest('turn/start', { approvalsReviewer: 'user', approvalPolicy: 'on-request' })).toThrow(/read-only/)
    expect(() => assertSafeRequest('initialize', { capabilities: { experimentalApi: true } })).toThrow(/experimental/)
  })
})

describe('approvals: no write without an IDX approval', () => {
  it('a command request becomes one card (Bash + the command); Allow answers accept, Deny answers decline; no amendment is ever sent', async () => {
    const { server, d, ev } = make()
    await start(d)
    let first: Promise<Frame> | undefined
    let second: Promise<Frame> | undefined
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      server.itemStarted(id, server.commandItem('c1', 'git status'))
      first = server.commandApproval('c1', 'git status', { proposedExecpolicyAmendment: ['git', 'status'] })
      await first
      server.itemStarted(id, server.commandItem('c2', 'rm -rf build'))
      second = server.commandApproval('c2', 'rm -rf build')
    })
    await until('first card', () => ev.permissions.length === 1)
    expect(ev.permissions[0]).toMatchObject({ tool: 'Bash', input: { command: 'git status' }, toolUseId: 'c1', allowAlways: false, isQuestion: false })
    expect(d.status).toBe('needs_you')
    expect(answered(server)).toEqual([]) // nothing answered until the person does
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('second card', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'deny' })
    await second
    expect(answered(server)).toEqual([{ decision: 'accept' }, { decision: 'decline' }])
    expect(JSON.stringify(server.received)).not.toContain('acceptWithExecpolicyAmendment')
    expect(JSON.stringify(server.received)).not.toContain('applyNetworkPolicyAmendment')
  })

  it('"Always" is not offered, and an Always answer is a plain accept (never acceptForSession: Codex would stop asking)', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, async (id) => { server.turnStarted(id); void server.commandApproval('c1', 'npm test') })
    await until('card', () => ev.permissions.length === 1)
    expect(ev.permissions[0]!.allowAlways).toBe(false)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    await until('answer', () => answered(server).length === 1)
    expect(answered(server)[0]).toEqual({ decision: 'accept' })
  })

  it('a file change request shows its files and diff from the item that came first; Allow = accept, Deny = decline', async () => {
    const { server, d, ev } = make()
    await start(d)
    const item = server.fileItem('f1', [{ path: '/proj/src/a.ts', kind: 'update', diff: '@@ -1 +1 @@\n-a\n+b\n' }])
    await turn(d, server, async (id) => { server.turnStarted(id); server.itemStarted(id, item); void server.fileApproval('f1', { reason: 'edit a.ts' }) })
    await until('card', () => ev.permissions.length === 1)
    expect(ev.fileWill).toEqual([{ path: '/proj/src/a.ts', toolUseId: 'f1' }]) // the host snapshots before the write
    const renamed = server.fileItem('f2', [{ path: 'src/./a.ts', kind: 'update', diff: '@@\n-a\n+b\n' }])
    const changes = renamed.changes as Array<{ kind: { move_path: string | null } }>
    changes[0]!.kind.move_path = 'src/b.ts'
    server.itemStarted('turn-1', renamed)
    await until('rename snap', () => ev.fileWill.length >= 3)
    expect(ev.fileWill.map((f) => f.path).sort()).toEqual(['/proj/src/a.ts', '/proj/src/a.ts', '/proj/src/b.ts'])
    expect(ev.permissions[0]).toMatchObject({ tool: 'Edit', blockedPath: '/proj/src/a.ts', description: 'edit a.ts', toolUseId: 'f1' })
    expect((ev.permissions[0]!.input.changes as Array<{ path: string; kind: string }>)[0]).toMatchObject({ path: '/proj/src/a.ts', kind: 'update' })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    await until('answer', () => answered(server).length === 1)
    expect(answered(server)[0]).toEqual({ decision: 'decline' })
  })

  for (const mode of ['ask', 'plan', 'bypass', 'auto', 'dont-ask'] as const) {
    it(`mode ${mode}: a write request inside the project still waits for the person (the driver never answers it)`, async () => {
      const { server, d, ev } = make()
      await start(d, mode)
      const item = server.fileItem('f1', [{ path: '/proj/a.ts', kind: 'add', diff: 'x\n' }])
      await turn(d, server, (id) => { server.turnStarted(id); server.itemStarted(id, item); void server.fileApproval('f1') })
      await until('card', () => ev.permissions.length === 1)
      await new Promise((r) => setTimeout(r, 30))
      expect(answered(server)).toEqual([])
      expect(ev.permissions[0]!.tool).toBe('Write')
    })
  }

  it('Accept edits answers a file change itself only for files inside the project that are not sensitive (links resolved); everything else is a card', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-codex-proj-')))
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'idx-codex-out-')))
    mkdirSync(join(root, 'src'))
    symlinkSync(elsewhere, join(root, 'link'))
    try {
      const { server, d, ev } = make()
      await d.start({ cwd: root, mode: 'accept-edits', profileEnv: {} })
      const upd = '@@\n-a\n+b'
      const items: Record<string, Record<string, unknown>> = {
        inside: server.fileItem('f-in', [{ path: `${root}/src/a.ts`, kind: 'update', diff: upd }]),
        relative: server.fileItem('f-rel', [{ path: 'src/b.ts', kind: 'add', diff: 'b' }]),
        outside: server.fileItem('f-out', [{ path: '/etc/hosts', kind: 'update', diff: upd }]),
        dotdot: server.fileItem('f-dd', [{ path: `${root}/../secret.txt`, kind: 'update', diff: upd }]),
        viaLink: server.fileItem('f-ln', [{ path: `${root}/link/passwd`, kind: 'add', diff: 'x' }]),
        git: server.fileItem('f-git', [{ path: `${root}/.git/hooks/pre-commit`, kind: 'add', diff: 'x' }]),
        gitUpper: server.fileItem('f-GIT', [{ path: `${root}/.GIT/config`, kind: 'update', diff: upd }]),
        env: server.fileItem('f-env', [{ path: `${root}/.env`, kind: 'update', diff: upd }]),
        codex: server.fileItem('f-cx', [{ path: `${root}/.codex/config.toml`, kind: 'update', diff: upd }]),
        mixed: server.fileItem('f-mix', [{ path: `${root}/ok.ts`, kind: 'add', diff: 'x' }, { path: '/tmp/out.ts', kind: 'add', diff: 'x' }]),
        move: { ...server.fileItem('f-mv', [{ path: `${root}/a.ts`, kind: 'update', diff: upd }]), changes: [{ path: `${root}/a.ts`, kind: { type: 'update', move_path: '/other/a.ts' }, diff: upd }] },
      }
      const replies: Record<string, Promise<Frame>> = {}
      await turn(d, server, async (id) => {
        server.turnStarted(id)
        for (const [name, item] of Object.entries(items)) { server.itemStarted(id, item); replies[name] = server.fileApproval(String(item.id)) }
      })
      await until('all requests seen', () => Object.keys(replies).length === Object.keys(items).length)
      await Promise.all([replies.inside, replies.relative])
      expect(answered(server).filter((a) => a.decision === 'accept')).toHaveLength(2) // inside and relative only
      await until('cards', () => ev.permissions.length === 9)
      expect(ev.permissions.map((p) => p.toolUseId).sort()).toEqual(['f-GIT', 'f-cx', 'f-dd', 'f-env', 'f-git', 'f-ln', 'f-mix', 'f-mv', 'f-out'].sort())
      expect(answered(server)).toHaveLength(2) // the nine others wait
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it('Accept edits does not answer a command (only edits)', async () => {
    const { server, d, ev } = make()
    await start(d, 'accept-edits')
    await turn(d, server, async (id) => { server.turnStarted(id); void server.commandApproval('c1', 'touch /proj/x') })
    await until('card', () => ev.permissions.length === 1)
    expect(answered(server)).toEqual([])
  })

  it('a file change that completes with no approval is flagged loudly and the turn is stopped (a rule in the owner\'s Codex config could allow it)', async () => {
    const { server, d, ev } = make()
    await start(d, 'ask')
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      const item = server.fileItem('f1', [{ path: '/proj/a.ts', kind: 'add', diff: 'x' }])
      server.itemStarted(id, item)
      server.itemCompleted(id, { ...item, status: 'completed' })
    })
    await until('flagged', () => ev.failures.some((f) => f.code === 'unapproved_write'))
    expect(ev.failures.filter((f) => f.code === 'unapproved_write')).toHaveLength(1)
    await server.until((f) => f.method === 'turn/interrupt')
    expect(partsOf(ev.messages, 'notice').some((n) => (n as { title: string }).title.includes('without an approval'))).toBe(true)
    await until('error', () => d.status === 'error')
  })

  it('a file change the person allowed completes normally and is listed under changed files', async () => {
    const { server, d, ev } = make()
    await start(d, 'ask')
    const item = server.fileItem('f1', [{ path: '/proj/a.ts', kind: 'update', diff: '@@ -1 +1,2 @@\n-a\n+b\n+c\n' }])
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      server.itemStarted(id, item)
      const reply = server.fileApproval('f1')
      await reply
      server.itemCompleted(id, { ...item, status: 'completed' })
      server.itemCompleted(id, server.agentItem('m', 'done'))
      server.turnCompleted(id)
    })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('done', () => d.status === 'done')
    expect(ev.failures).toEqual([])
    expect(partsOf(ev.messages, 'files_changed')[0]).toMatchObject({ files: [{ path: '/proj/a.ts', add: 2, del: 1 }] })
  })

  it('a declined command item shows as a declined row, not as work done', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      server.itemStarted(id, server.commandItem('c1', 'rm x'))
      const r = server.commandApproval('c1', 'rm x')
      await r
      server.itemCompleted(id, server.commandItem('c1', 'rm x', 'declined'))
      server.turnCompleted(id)
    })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    await until('done', () => d.status === 'done')
    expect(partsOf(ev.messages, 'tool_result')[0]).toMatchObject({ output: 'Declined', isError: true })
  })

  it('a permission request for file access is declined by IDX (a grant widens the sandbox: later writes would not come back); a network one is a card, granted for the turn only', async () => {
    const { server, d, ev } = make()
    await start(d)
    let fsReply: Promise<Frame> | undefined
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      fsReply = server.request('item/permissions/requestApproval', { threadId: server.thread, turnId: id, itemId: 'p1', environmentId: null, startedAtMs: 1, cwd: CWD, reason: 'write outside', permissions: { network: null, fileSystem: { write: ['/etc'] } } })
      await fsReply
      void server.request('item/permissions/requestApproval', { threadId: server.thread, turnId: id, itemId: 'p2', environmentId: null, startedAtMs: 1, cwd: CWD, reason: 'fetch a page', permissions: { network: { enabled: true }, fileSystem: null } })
    })
    await until('network card', () => ev.permissions.length === 1)
    expect(answered(server)[0]).toEqual({ permissions: {}, scope: 'turn' })
    expect(ev.permissions[0]).toMatchObject({ tool: 'Permissions', defaultToNo: true })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('granted', () => answered(server).length === 2)
    expect(answered(server)[1]).toEqual({ permissions: { network: { enabled: true } }, scope: 'turn' })
  })

  it('Stop and a stopped chat cancel every waiting request: nothing is ever accepted on the way out', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); void server.commandApproval('c1', 'rm -rf /'); void server.fileApproval('f1') })
    await until('cards', () => ev.permissions.length >= 1)
    await d.interrupt()
    await until('answers', () => answered(server).length === 2)
    expect(answered(server)).toEqual([{ decision: 'cancel' }, { decision: 'cancel' }])
    expect(ev.resolved.every((r) => r.resolvedAs === 'cancelled')).toBe(true)
    // a request that arrives after the stop is cancelled too
    const late = server.commandApproval('c9', 'echo late')
    expect((await late).result).toEqual({ decision: 'cancel' })
  })

  it('a request that arrives when no turn runs is cancelled, never accepted', async () => {
    const { server, d } = make()
    await start(d)
    const r = await server.commandApproval('c1', 'ls')
    expect(r.result).toEqual({ decision: 'cancel' })
    expect(d.status).toBe('idle')
  })

  it('Codex resolving a request itself (serverRequest/resolved) withdraws the card', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); void server.commandApproval('c1', 'ls') })
    await until('card', () => ev.permissions.length === 1)
    server.notify('serverRequest/resolved', { threadId: server.thread, requestId: 'srv-1' })
    await until('withdrawn', () => ev.resolved.length === 1)
    expect(ev.resolved[0]).toMatchObject({ resolvedAs: 'cancelled' })
  })
})

describe('unknown and malformed messages stop the turn safely and are shown', () => {
  const stoppedTurn = async (poke: (s: FakeAppServer) => void) => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, async (id) => { server.turnStarted(id); void server.commandApproval('c1', 'ls'); await new Promise((r) => setTimeout(r, 10)); poke(server) })
    await until('card', () => ev.permissions.length === 1)
    await until('failure', () => ev.failures.length > 0)
    return { server, d, ev }
  }
  const expectStopped = async (r: Awaited<ReturnType<typeof stoppedTurn>>) => {
    await r.server.until((f) => f.method === 'turn/interrupt') // asked Codex to stop
    expect(answered(r.server)).toEqual([{ decision: 'cancel' }]) // the waiting request was cancelled, not accepted
    expect(r.ev.failures[0]!.code).toBe('protocol')
    expect(partsOf(r.ev.messages, 'notice').some((n) => (n as { tone?: string }).tone === 'error')).toBe(true) // shown in the chat
    await until('error status', () => r.d.status === 'error')
  }

  it('an unknown notification', async () => expectStopped(await stoppedTurn((s) => s.notify('item/teleport/started', { threadId: s.thread }))))
  it('a line that is not JSON', async () => expectStopped(await stoppedTurn((s) => s.raw('{"method": "turn/started", oops'))))
  it('JSON that is neither a request, a response nor a notification', async () => expectStopped(await stoppedTurn((s) => s.raw('{"hello":"world"}'))))
  it('an item of a type the schema does not have', async () => expectStopped(await stoppedTurn((s) => s.itemStarted('turn-1', { type: 'quantumWrite', id: 'q1' }))))
  it('an item without an id', async () => expectStopped(await stoppedTurn((s) => s.itemStarted('turn-1', { type: 'agentMessage', text: 'x' }))))
  it('a token usage message with a missing field', async () => expectStopped(await stoppedTurn((s) => s.notify('thread/tokenUsage/updated', { threadId: s.thread, turnId: 'turn-1', tokenUsage: { total: {}, last: {} } }))))

  it('an unknown server request is answered with an error (never accepted) and stops the turn', async () => {
    const r = await stoppedTurn((s) => { void s.request('item/tool/call', { threadId: s.thread, callId: 'x' }) })
    const unknown = r.server.answers().find((f) => f.error !== undefined)
    await until('error answer', () => r.server.answers().some((f) => f.error !== undefined))
    expect(unknown ?? r.server.answers().find((f) => f.error !== undefined)).toBeDefined()
    expect(r.ev.failures[0]!.code).toBe('protocol')
  })

  it('an approval request without an item id is cancelled and stops the turn', async () => {
    const { server, d, ev } = make()
    await start(d)
    let reply: Promise<Frame> | undefined
    await turn(d, server, (id) => { server.turnStarted(id); reply = server.request('item/commandExecution/requestApproval', { threadId: server.thread, turnId: id, command: 'rm -rf /' }) })
    await until('failure', () => ev.failures.length > 0)
    expect((await reply!).result).toEqual({ decision: 'cancel' })
    expect(ev.permissions).toEqual([])
  })

  it('a human-command or stdin approval kind (needs capabilities IDX never declares) is cancelled', async () => {
    const { server, d, ev } = make()
    await start(d)
    let reply: Promise<Frame> | undefined
    await turn(d, server, (id) => { server.turnStarted(id); reply = server.request('item/commandExecution/requestApproval', { kind: 'writeStdin', threadId: server.thread, turnId: id, itemId: 'i', startedAtMs: 1, environmentId: null }) })
    await until('failure', () => ev.failures.length > 0)
    expect((await reply!).result).toEqual({ decision: 'cancel' })
  })

  it('an unknown notification between turns is shown, not ignored (and logged once)', async () => {
    const logged: string[] = []
    const { server, d, ev } = make({}, { log: (m) => logged.push(m) })
    await start(d)
    server.notify('brand/new/thing', {})
    server.notify('brand/new/thing', {})
    await until('failure', () => ev.failures.length > 0)
    await new Promise((r) => setTimeout(r, 20))
    expect(ev.failures[0]!.code).toBe('protocol')
    expect(logged).toHaveLength(1)
    expect(d.status).toBe('idle')
  })

  it('notifications the schema knows but IDX does not show are ignored quietly', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => {
      server.turnStarted(id)
      for (const m of ['skills/changed', 'configWarning', 'warning', 'thread/name/updated', 'mcpServer/startupStatus/updated', 'turn/diff/updated']) server.notify(m, { threadId: server.thread })
      server.itemCompleted(id, server.agentItem('m1', 'fine'))
      server.turnCompleted(id)
    })
    await until('done', () => d.status === 'done')
    expect(ev.failures).toEqual([])
  })

  it('a turn Codex ends with an unknown status is shown, not treated as done', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); server.notify('turn/completed', { threadId: server.thread, turn: { id, status: 'exploded', error: null } }) })
    await until('failure', () => ev.failures.length > 0)
    expect(ev.failures[0]!.code).toBe('protocol')
  })
})

describe('turns: steer, stop, resume, fork, errors', () => {
  it('a message sent while a turn runs is steered into it (turn/steer with the active turn id); Stop is turn/interrupt', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id) })
    await d.send({ text: 'also this' })
    const steer = await server.until((f) => f.method === 'turn/steer')
    expect(steer.params).toMatchObject({ threadId: server.thread, expectedTurnId: 'turn-1', input: [{ type: 'text', text: 'also this' }] })
    expect(steer.params).not.toHaveProperty('sandboxPolicy')
    await d.interrupt()
    const int = await server.until((f) => f.method === 'turn/interrupt')
    expect(int.params).toEqual({ threadId: server.thread, turnId: 'turn-1' })
    server.turnCompleted('turn-1', 'interrupted')
    await until('idle', () => d.status === 'idle')
    expect(partsOf(ev.messages, 'notice').some((n) => (n as { kind: string }).kind === 'stopped')).toBe(true)
  })

  it('a steer Codex refuses goes as the next turn: the message is never lost', async () => {
    const { server, d } = make({ override: { 'turn/steer': () => { throw { code: -32600, message: 'activeTurnNotSteerable' } } } })
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id) })
    await d.send({ text: 'second' })
    await server.until((f) => f.method === 'turn/steer')
    server.turnCompleted('turn-1')
    const second = await server.until((f) => f.method === 'turn/start' && (f.params!.input as Array<{ text: string }>)[0]!.text === 'second')
    expect(second.params!.sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false })
  })

  it('ticket 1926: a refused steer goes back to the box after Stop, and starts no new turn', async () => {
    const { server, d } = make({ override: { 'turn/steer': () => { throw { code: -32600, message: 'activeTurnNotSteerable' } } } })
    const returned: string[] = []
    d.events.on('messageReturned', (m) => { returned.push(m.text) })
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id) })
    await d.send({ text: 'second' })
    await d.interrupt()
    server.turnCompleted('turn-1', 'interrupted')
    await until('returned', () => returned.length === 1)
    expect(server.sent('turn/start')).toHaveLength(1)
  })

  it('a thread ends with its id as the chat id; resume sends thread/resume with that id and the same safe settings; fork sends thread/fork', async () => {
    const { server, d } = make()
    await d.resume({ cwd: CWD, mode: 'plan', profileEnv: {}, providerSessionId: 'thr-123' })
    expect(server.sent('thread/resume')[0]!.params).toMatchObject({ threadId: 'thr-123', sandbox: 'read-only', approvalPolicy: 'never', approvalsReviewer: 'user' })
    expect(d.providerSessionId).toBe('thr-123')
    const f = make()
    await f.d.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: 'thr-9', fork: true })
    expect(f.server.sent('thread/fork')[0]!.params).toMatchObject({ threadId: 'thr-9', sandbox: 'read-only' })
    expect(f.d.providerSessionId).not.toBe('thr-9') // the fork is a new thread
  })

  it('a resume that answers another thread is refused', async () => {
    const { d } = make({ override: { 'thread/resume': (p) => ({ thread: { id: 'someone-else' }, model: 'm', approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'readOnly' }, cwd: p.cwd }) } })
    await expect(d.resume({ cwd: CWD, mode: 'ask', profileEnv: {}, providerSessionId: 'thr-1' })).rejects.toThrow(/another thread/)
  })

  it('a usage-limit failure carries the rate_limit code (the limit card) and the reset time when Codex reported one', async () => {
    const limited = { ordinaryUsageAllowed: false, rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_900_000_000 }, secondary: null, rateLimitReachedType: null }, rateLimitsByLimitId: null }
    const { server, d, ev } = make({ rateLimits: limited })
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id, 'failed', { message: 'You have hit your usage limit.', codexErrorInfo: 'usageLimitExceeded' }) })
    await until('failure', () => ev.failures.length > 0)
    expect(ev.failures[0]!.code).toBe('rate_limit')
    expect(ev.failures[0]!.message).toContain('usage limit')
    expect(ev.failures[0]!.message).toContain(new Date(1_900_000_000 * 1000).toISOString())
    expect(d.status).toBe('error')
  })

  it('an unauthorized error asks the owner to sign in themselves; other errors show Codex\'s own message', async () => {
    const a = make()
    await start(a.d)
    await turn(a.d, a.server, (id) => { a.server.turnStarted(id); a.server.turnCompleted(id, 'failed', { message: '401', codexErrorInfo: 'unauthorized' }) })
    await until('failure', () => a.ev.failures.length > 0)
    expect(a.ev.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(a.ev.failures[0]!.message).toContain('codex login')
    const b = make()
    await start(b.d)
    await turn(b.d, b.server, (id) => { b.server.turnStarted(id); b.server.turnCompleted(id, 'failed', { message: 'The model exploded.', codexErrorInfo: 'other' }) })
    await until('failure', () => b.ev.failures.length > 0)
    expect(b.ev.failures[0]!.message).toContain('The model exploded.')
  })

  it('signed out (`codex login status` non-zero): no process is spawned, the owner is told to sign in in a terminal', async () => {
    const { server, d, ev } = make({}, { signedIn: async () => false })
    await expect(start(d)).rejects.toThrow(/codex login/)
    expect(server.spawned).toBe(0)
    expect(ev.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(d.status).toBe('error')
  })

  it('a build older than the one whose schema was read is not driven', async () => {
    const { d, ev } = make({ userAgent: 'codex_cli_rs/0.150.0 (Mac OS; arm64)' })
    await expect(start(d)).rejects.toThrow(/Update Codex/)
    expect(ev.failures[0]!.code).toBe('unsupported')
  })

  it('a process that exits mid-turn gives the stop-error with the last 20 stderr lines', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      for (let i = 1; i <= 30; i++) server.stderr.write(`stderr line ${i}\n`)
      await new Promise((r) => setTimeout(r, 20))
      server.exit(101)
    })
    await until('failure', () => ev.failures.length > 0)
    expect(ev.failures[0]!.code).toBe('exited')
    expect(ev.failures[0]!.message).toContain('stderr line 30')
    expect(ev.failures[0]!.message).toContain('stderr line 11')
    expect(ev.failures[0]!.message).not.toContain('stderr line 10\n')
    expect(d.status).toBe('error')
  })

  it('a system error status ends the turn with the stop-error', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, (id) => { server.turnStarted(id); server.notify('thread/status/changed', { threadId: server.thread, status: { type: 'systemError' } }) })
    await until('failure', () => ev.failures.length > 0)
    expect(ev.failures[0]!.code).toBe('exited')
  })

  it('a JSON-RPC -32600 on start reads "Codex rejected the request"', async () => {
    const { d } = make({ override: { 'thread/start': () => { throw { code: -32600, message: 'modelProviderMismatch' } } } })
    await expect(start(d)).rejects.toThrow(/Codex rejected the request: modelProviderMismatch/)
  })
})

describe('models, effort, images, mode, perf', () => {
  it('a model and an effort ride on the next turn; an effort the model does not list is refused', async () => {
    const { server, d } = make({ models: [MODEL('m1', { isDefault: true }), MODEL('m2')] })
    await start(d, 'ask', 'm1')
    await d.setModel('m2')
    await d.setChatOptions({ effort: 'high' })
    await expect(d.setChatOptions({ effort: 'max' })).rejects.toThrow(/does not offer/)
    await expect(d.setModel('nope')).rejects.toThrow(/no model/)
    await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id) })
    expect(server.sent('turn/start')[0]!.params).toMatchObject({ model: 'm2', effort: 'high' })
    expect((await d.supportedModels())[0]).toMatchObject({ value: 'm1', supportsEffort: true, effortLevels: ['low', 'high'], cliDefault: true })
  })

  it('IDX-1269: an effort chosen before the chat ran (on the chat) rides on the first turn', async () => {
    const { server, d } = make({ models: [MODEL('m1', { isDefault: true })] })
    await d.start({ cwd: CWD, mode: 'ask', profileEnv: {}, model: 'm1', chatOptions: { effort: 'low' } })
    await turn(d, server, (id) => { server.turnStarted(id); server.turnCompleted(id) })
    expect(server.sent('turn/start')[0]!.params).toMatchObject({ model: 'm1', effort: 'low' })
  })

  it('a model that reports no efforts offers none (the effort control is dimmed)', async () => {
    const { d } = make({ models: [MODEL('m1', { supportedReasoningEfforts: [] })] })
    await start(d)
    expect((await d.supportedModels())[0]!.supportsEffort).toBeUndefined()
  })

  it('pictures go as localImage only when the model reports image input; otherwise they stay on the message with a note and are not sent', async () => {
    const a = make({ models: [MODEL('see', { isDefault: true, inputModalities: ['text', 'image'] })] })
    await start(a.d)
    await turn(a.d, a.server, (id) => { a.server.turnStarted(id); a.server.turnCompleted(id) }, 'look')
    await a.d.send({ text: 'x' }).catch(() => undefined)
    const b = make({ models: [MODEL('blind', { isDefault: true })] })
    await start(b.d)
    b.server.onTurn = (id) => { b.server.turnStarted(id); b.server.turnCompleted(id) }
    await b.d.send({ text: 'look', imagePaths: ['/tmp/a.png'] })
    const input = (await b.server.until((f) => f.method === 'turn/start')).params!.input as Array<{ type: string }>
    expect(input.map((i) => i.type)).toEqual(['text'])
    expect(partsOf(b.ev.messages, 'notice')[0]).toMatchObject({ title: expect.stringContaining(CODEX_CLI.copy.noImages) })
    const c = make({ models: [MODEL('see', { isDefault: true, inputModalities: ['text', 'image'] })] })
    await start(c.d, 'ask', 'see')
    c.server.onTurn = (id) => { c.server.turnStarted(id); c.server.turnCompleted(id) }
    await c.d.send({ text: 'look', imagePaths: ['/tmp/a.png'] })
    const sent = (await c.server.until((f) => f.method === 'turn/start')).params!.input as Array<{ type: string; path?: string }>
    expect(sent).toEqual([{ type: 'text', text: 'look', text_elements: [] }, { type: 'localImage', path: '/tmp/a.png' }])
  })

  it('the Working rules context goes ahead of the message', async () => {
    const { server, d } = make()
    await start(d)
    server.onTurn = (id) => { server.turnStarted(id); server.turnCompleted(id) }
    await d.send({ text: 'do it', context: '<system-reminder>rules</system-reminder>' })
    const input = (await server.until((f) => f.method === 'turn/start')).params!.input as Array<{ text: string }>
    expect(input.map((i) => i.text)).toEqual(['<system-reminder>rules</system-reminder>', 'do it'])
  })

  it('2,000 deltas: every one reaches the host as a delta event, the message is closed once, and the driver does not hold the loop', async () => {
    const { server, d, ev } = make()
    await start(d)
    const t0 = Date.now()
    await turn(d, server, (id) => {
      server.turnStarted(id)
      server.itemStarted(id, server.agentItem('m1', ''))
      for (let i = 0; i < 2000; i++) server.agentDelta(id, 'm1', 'x')
      server.itemCompleted(id, server.agentItem('m1', 'x'.repeat(2000)))
      server.turnCompleted(id)
    })
    await until('done', () => d.status === 'done', 10_000)
    expect(ev.deltas).toBe(2000)
    expect(textOf(ev.messages)).toHaveLength(2000)
    expect(ev.messages.filter((m) => m.role === 'assistant' && m.partial === false)).toHaveLength(1)
    expect(Date.now() - t0).toBeLessThan(5000)
  })

  it('stop kills the process and ends idle', async () => {
    const { server, d } = make()
    await start(d)
    await d.stop()
    expect(server.killed).toContain('SIGTERM')
    expect(d.status).toBe('idle')
  })
})


describe('IDX-1167 safety gate: write modes need a recorded live check and a setup that cannot act without IDX', () => {
  const rules = { kind: 'rules' as const, reason: CODEX_CLI.gate.rules }
  const mcp = { kind: 'mcp' as const, reason: CODEX_CLI.gate.mcp }

  it('unverified (no gate): only Plan only and Ask first are offered; Accept edits and Bypass are refused with the plain reason and nothing is spawned', async () => {
    for (const mode of ['accept-edits', 'bypass'] as const) {
      const { server, d, ev } = make({}, { gate: undefined })
      await expect(start(d, mode)).rejects.toThrow(CODEX_CLI.gate.notVerified)
      expect(server.received).toEqual([])
      expect(ev.failures.at(-1)).toMatchObject({ code: 'unsafe_config' })
    }
    const { server, d } = make({}, { gate: undefined })
    expect(await d.supportedModes()).toEqual(['ask', 'plan'])
    await start(d, 'ask')
    expect(server.sent('thread/start')).toHaveLength(1)
    await expect(d.setMode('bypass')).rejects.toThrow(CODEX_CLI.gate.notVerified)
    await d.setMode('plan')
  })

  it('verified: Accept edits and Bypass are offered and run; Auto and Don\'t ask stay dimmed (they run as Ask first)', async () => {
    const { d } = make({}, { gate: () => ({ verified: true }) })
    expect(await d.supportedModes()).toEqual(['ask', 'accept-edits', 'plan', 'bypass'])
    await start(d, 'accept-edits')
    await d.setMode('bypass')
  })

  it('allow rules in the owner\'s ~/.codex/rules: every writing mode is refused with the reason, Plan only still runs, nothing is spawned for Ask first', async () => {
    for (const mode of ['ask', 'accept-edits', 'bypass'] as const) {
      const { server, d } = make({}, { gate: () => ({ verified: true, blocked: [rules] }) })
      await expect(start(d, mode)).rejects.toThrow(CODEX_CLI.gate.rules)
      expect(server.received).toEqual([])
    }
    const { server, d } = make({}, { gate: () => ({ verified: true, blocked: [rules] }) })
    expect(await d.supportedModes()).toEqual(['plan', 'blocked:rules'])
    await start(d, 'plan')
    expect(server.sent('thread/start')[0]!.params).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' })
  })

  it('MCP tools Codex may run without asking: the same refusal, with its own reason', async () => {
    const { server, d } = make({}, { gate: () => ({ verified: true, blocked: [mcp] }) })
    await expect(start(d, 'ask')).rejects.toThrow(CODEX_CLI.gate.mcp)
    expect(server.received).toEqual([])
    expect(await d.supportedModes()).toEqual(['plan', 'blocked:mcp'])
  })

  it('a rule added after the chat started refuses the next message (no message is shown, no turn/start is sent)', async () => {
    let blocked = false
    const { server, d, ev } = make({}, { gate: () => ({ verified: true, ...(blocked ? { blocked: [rules] } : {}) }) })
    await start(d, 'ask')
    blocked = true
    await expect(d.send({ text: 'hi' })).rejects.toThrow(CODEX_CLI.gate.rules)
    expect(server.sent('turn/start')).toHaveLength(0)
    expect(ev.messages).toEqual([])
  })

  it('a gate that cannot answer is the strictest one', async () => {
    const { d } = make({}, { gate: () => { throw new Error('boom') } })
    await expect(start(d, 'bypass')).rejects.toThrow(CODEX_CLI.gate.notVerified)
  })
})

describe('IDX-1167 unknown is never zero: cost', () => {
  it('a Codex turn that reports tokens carries costUsd null and totalCostUsd null (Codex reports no cost), never 0', async () => {
    const { server, d, ev } = make()
    await start(d)
    await turn(d, server, async (id) => {
      server.turnStarted(id)
      server.itemCompleted(id, server.agentItem('m1', 'ok'))
      server.tokenUsage(id, { totalTokens: 150, inputTokens: 100, cachedInputTokens: 40, outputTokens: 50, reasoningOutputTokens: 5 }, { totalTokens: 150, inputTokens: 100, outputTokens: 50 })
      server.turnCompleted(id)
    })
    await until('done', () => d.status === 'done')
    const usage = partsOf(ev.messages, 'usage')[0] as { costUsd: number | null; totalCostUsd: number | null }
    expect(usage.costUsd).toBeNull()
    expect(usage.totalCostUsd).toBeNull()
  })
})
