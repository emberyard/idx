import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CODEX_CLI } from '@idx/protocol/config'
import { classifyCodexError, compareVersions, parseCodexVersion, versionSupported } from '../src/codex-config.js'
import { probeCodexCatalog } from '../src/codex-probe.js'
import { APPROVAL_METHODS, KNOWN_ITEM_TYPES, KNOWN_NOTIFICATIONS } from '../src/codex-types.js'
import { limitReached, limitResetsAt, mergeUsage, tokensBetween, usageInfoOf, ZERO_USAGE } from '../src/codex-usage.js'
import { readRateLimits } from '../src/codex-guards.js'
import { FakeAppServer, MODEL } from './fake-app-server.js'

const fixture = (p: string): string => readFileSync(new URL(`../fixtures/schema-0.167.1/${p}`, import.meta.url), 'utf8')
const methods = (text: string): string[] => [...text.matchAll(/"method": "([^"]+)"/g)].map((m) => m[1]!)

describe('the driver\'s lists match the schema of the version it was built against (rust-v0.167.1)', () => {
  it('every notification of ServerNotification.ts is known to the driver, and nothing else is', () => {
    expect([...KNOWN_NOTIFICATIONS].sort()).toEqual([...new Set(methods(fixture('ServerNotification.ts')))].sort())
  })
  it('every item type of ThreadItem.ts is known, and nothing else is', () => {
    const types = [...fixture('v2/ThreadItem.ts').matchAll(/\{ "type": "([a-zA-Z]+)"/g)].map((m) => m[1]!)
    expect([...KNOWN_ITEM_TYPES].sort()).toEqual([...new Set(types)].sort())
  })
  it('the three approval requests are server requests of ServerRequest.ts', () => {
    const requests = methods(fixture('ServerRequest.ts'))
    for (const m of Object.values(APPROVAL_METHODS)) expect(requests).toContain(m)
  })
  it('the decisions IDX sends exist in the schema; the amendment ones are never sent', () => {
    const command = fixture('v2/CommandExecutionApprovalDecision.ts')
    const file = fixture('v2/FileChangeApprovalDecision.ts')
    for (const d of Object.values(CODEX_CLI.decisions)) { expect(command).toContain(`"${d}"`); expect(file).toContain(`"${d}"`) }
    expect(Object.values(CODEX_CLI.decisions)).not.toContain('acceptWithExecpolicyAmendment')
  })
  it('the safe values exist in the schema', () => {
    expect(fixture('v2/SandboxMode.ts')).toContain(`"${CODEX_CLI.safe.sandbox}"`)
    expect(fixture('v2/SandboxPolicy.ts')).toContain(`"type": "${CODEX_CLI.safe.sandboxPolicy.type}"`)
    expect(fixture('v2/AskForApproval.ts')).toContain(`"${CODEX_CLI.safe.approvalPolicy}"`)
    expect(fixture('v2/AskForApproval.ts')).toContain(`"${CODEX_CLI.safe.planApprovalPolicy}"`)
    expect(fixture('v2/ApprovalsReviewer.ts')).toContain(`"${CODEX_CLI.safe.approvalsReviewer}"`)
  })
  it('IDX uses no method that is not in ClientRequest.ts', async () => {
    const { ALLOWED_METHODS } = await import('../src/codex-config.js')
    const client = methods(fixture('ClientRequest.ts'))
    for (const m of ALLOWED_METHODS) expect(client, m).toContain(m)
  })
})

describe('versions and errors', () => {
  it('reads the first x.y.z on the version line (the exact `codex --version` format is unverified, so the pattern is lenient)', () => {
    expect(parseCodexVersion('codex-cli 0.167.1\n')).toBe('0.167.1')
    expect(parseCodexVersion('codex 0.169.0-alpha.9')).toBe('0.169.0-alpha.9')
    expect(parseCodexVersion('nothing here')).toBeUndefined()
  })
  it('compares versions; only a KNOWN older build is unsupported', () => {
    expect(compareVersions('0.167.1', '0.167.1')).toBe(0)
    expect(compareVersions('0.166.9', '0.167.1')).toBe(-1)
    expect(compareVersions('0.168.0-alpha.2', '0.167.1')).toBe(1)
    expect(versionSupported('0.150.0')).toBe(false)
    expect(versionSupported('0.167.1')).toBe(true)
    expect(versionSupported(undefined)).toBe(true)
  })
  it('classifies the limit and sign-in errors of CodexErrorInfo.ts and leaves the rest as Codex worded them', () => {
    for (const info of ['usageLimitExceeded', 'rateLimitExceeded', 'sessionBudgetExceeded']) expect(classifyCodexError('m', info, 'codex').code).toBe('rate_limit')
    expect(classifyCodexError('m', 'unauthorized', 'codex').code).toBe('not_signed_in')
    expect(classifyCodexError('m', { httpConnectionFailed: { httpStatusCode: null } }, 'codex').code).toBe('network')
    expect(classifyCodexError('boom', 'other', 'codex')).toEqual({ text: 'boom', code: undefined })
    expect(CODEX_CLI.modes.auto.detail).toBeDefined()
  })
})

describe('limits and tokens: unknown stays unknown', () => {
  const snap = (primary: unknown, secondary: unknown = null) => readRateLimits({ limitId: 'codex', limitName: null, primary, secondary, rateLimitReachedType: null })
  it('percent 0..100 -> utilization 0..1, reset in seconds; a missing window is left out, never 0 %', () => {
    expect(usageInfoOf(snap({ usedPercent: 25, windowDurationMins: 300, resetsAt: 1_800_000_000 }))).toEqual({ unifiedWindows: { primary: { utilization: 0.25, resetsAt: 1_800_000_000 } } })
    expect(usageInfoOf(snap(null))).toBeUndefined()
    expect(usageInfoOf(snap({ usedPercent: 10, windowDurationMins: null, resetsAt: null }, { usedPercent: 60, windowDurationMins: 10080, resetsAt: 5 }))).toEqual({ unifiedWindows: { primary: { utilization: 0.1 }, secondary: { utilization: 0.6, resetsAt: 5 } } })
  })
  it('a sparse update only replaces the windows it carries', () => {
    const a = usageInfoOf(snap({ usedPercent: 10, windowDurationMins: 300, resetsAt: 1 }, { usedPercent: 20, windowDurationMins: 10080, resetsAt: 2 }))
    const b = usageInfoOf(snap({ usedPercent: 50, windowDurationMins: 300, resetsAt: 3 }))
    expect(mergeUsage(a, b)!.unifiedWindows).toEqual({ primary: { utilization: 0.5, resetsAt: 3 }, secondary: { utilization: 0.2, resetsAt: 2 } })
    expect(mergeUsage(a, undefined)).toBe(a)
  })
  it('reads the limit state and the reset time', () => {
    const s = snap({ usedPercent: 100, windowDurationMins: 300, resetsAt: 77 })
    expect(limitReached(s)).toBe(true)
    expect(limitResetsAt(s)).toBe(77)
    expect(limitReached(snap({ usedPercent: 99, windowDurationMins: 300, resetsAt: 77 }))).toBe(false)
  })
  it('per-turn tokens are a difference of running totals; a total that went down is unknown', () => {
    const t = (n: number) => ({ ...ZERO_USAGE, inputTokens: n, outputTokens: n / 2, totalTokens: n * 1.5 })
    expect(tokensBetween(t(100), t(40))).toMatchObject({ inputTokens: 60, outputTokens: 30 })
    expect(tokensBetween(t(10), t(40))).toBeUndefined()
  })
})

describe('the promptless probe', () => {
  it('lists models and limits with initialize + model/list + account/rateLimits/read only: no thread, no turn, no sign-in call', async () => {
    const server = new FakeAppServer({ models: [MODEL('a', { isDefault: true })], rateLimits: { ordinaryUsageAllowed: true, rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 9 }, secondary: null, rateLimitReachedType: null }, rateLimitsByLimitId: null } })
    const r = await probeCodexCatalog({ codexPath: () => '/fake/codex', cwd: '/tmp', spawn: server.spawn, timeoutMs: 2000 })
    expect(r.models.map((m) => m.value)).toEqual(['a'])
    expect(r.usage).toEqual({ unifiedWindows: { primary: { utilization: 0.05, resetsAt: 9 } } })
    expect(server.received.filter((f) => f.method).map((f) => f.method)).toEqual(['initialize', 'initialized', 'model/list', 'account/rateLimits/read'])
    expect(server.killed.length).toBeGreaterThan(0)
  })
  it('signed out or no plan: models still list, usage is undefined (unknown, not zero)', async () => {
    const server = new FakeAppServer({})
    const r = await probeCodexCatalog({ codexPath: () => '/fake/codex', cwd: '/tmp', spawn: server.spawn, timeoutMs: 2000 })
    expect(r.usage).toBeUndefined()
  })
})
