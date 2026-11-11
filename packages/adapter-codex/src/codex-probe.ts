import { basename, dirname } from 'node:path'
import { CODEX_CLI } from '@idx/protocol/config'
import type { ModelOption } from '@idx/protocol/driver'
import { realAcpSpawn, type AcpSpawn } from '@idx/acp'
import { assertSafeRequest, stderrTail } from './codex-config.js'
import { obj, readModels, readRateLimits } from './codex-guards.js'
import { toModelOptions } from './codex-driver.js'
import { CodexConnection, CodexRequestError } from './codex-rpc.js'
import type { CodexModel, JsonObject } from './codex-types.js'
import { usageInfoOf, type CodexUsageInfo } from './codex-usage.js'

export interface CodexProbeInput {
  codexPath: () => string | Promise<string>
  /** An existing, empty folder (no project folder is ever used). */
  cwd: string
  baseEnv?: Record<string, string | undefined> | undefined
  profileEnv?: Record<string, string> | undefined
  envUnset?: readonly string[] | undefined
  timeoutMs?: number | undefined
  clientVersion?: string | undefined
  spawn?: AcpSpawn | undefined
}
export interface CodexCatalog { models: ModelOption[]; raw: CodexModel[]; usage: CodexUsageInfo | undefined }

/**
 * One account's Codex catalog with no chat and no prompt: `codex app-server`, `initialize`, `model/list`, `account/rateLimits/read`, then the
 * process is killed. No thread, no turn, no sign-in call: no tokens. The caller has already checked `codex login status`; a signed-out
 * Codex answers the limits call with an error, which leaves `usage` undefined (unknown, not zero).
 */
export async function probeCodexCatalog(i: CodexProbeInput): Promise<CodexCatalog> {
  const file = await i.codexPath()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = { ...(i.baseEnv ?? {}) }
  for (const k of i.envUnset ?? []) delete base[k]
  for (const [k, v] of Object.entries({ ...base, ...i.profileEnv })) if (typeof v === 'string') env[k] = v
  env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
  const proc = (i.spawn ?? realAcpSpawn)(file, [...CODEX_CLI.appServerArgs], { cwd: i.cwd, env })
  const refuse = (): Promise<unknown> => Promise.reject(new CodexRequestError(-32601, 'catalog probe: not supported'))
  const conn = new CodexConnection(proc, { request: refuse, notification: () => undefined, malformed: () => undefined, exit: () => undefined }, `${basename(file)} app-server`)
  const ms = i.timeoutMs ?? CODEX_CLI.handshakeTimeoutMs
  const ask = <T>(method: string, params: JsonObject): Promise<T> => { assertSafeRequest(method, params); return conn.request<T>(method, params, ms) }
  try {
    await ask('initialize', { clientInfo: { name: CODEX_CLI.clientName, title: 'IDX', version: i.clientVersion ?? '0' }, capabilities: { experimentalApi: false, requestAttestation: false } })
    conn.notify('initialized')
    const raw: CodexModel[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page++) {
      const r = readModels(await ask('model/list', cursor === undefined ? {} : { cursor }))
      raw.push(...r.models.filter((m) => !m.hidden))
      if (r.nextCursor === null) break
      cursor = r.nextCursor
    }
    let usage: CodexUsageInfo | undefined
    try { usage = usageInfoOf(readRateLimits(obj(await ask('account/rateLimits/read', {}), 'account/rateLimits/read').rateLimits)) } catch { usage = undefined }
    return { models: toModelOptions(raw), raw, usage }
  } catch (e) {
    const tail = stderrTail(conn.stderrTail)
    throw new Error(`${e instanceof Error ? e.message : String(e)}${tail !== '' ? `\n\nLast lines from Codex:\n${tail}` : ''}`)
  } finally {
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), CODEX_CLI.killGraceMs)
    t.unref?.()
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, CODEX_CLI.killGraceMs + CODEX_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }
}
