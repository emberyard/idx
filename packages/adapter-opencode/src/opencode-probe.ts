import { basename, dirname } from 'node:path'
import { OPENCODE_CLI } from '@idx/protocol/config'
import type { ModelOption } from '@idx/protocol/driver'
import { AcpConnection, AcpRequestError, classifySetup, realAcpSpawn, toModelOptions, type AcpInitializeResult, type AcpSpawn } from '@idx/acp'
import { OPENCODE_HARNESS, openCodeFailureText } from './opencode-config.js'

export interface OpenCodeProbeInput {
  opencodePath: () => string | Promise<string>
  /** An existing, empty folder (no project folder is ever used). */
  cwd: string
  baseEnv?: Record<string, string | undefined> | undefined
  profileEnv?: Record<string, string> | undefined
  envUnset?: readonly string[] | undefined
  timeoutMs?: number | undefined
  clientVersion?: string | undefined
  spawn?: AcpSpawn | undefined
}

/**
 * One account's OpenCode catalog with no chat and no prompt: `opencode acp`, `initialize`, `session/new` (the answer's `configOptions` carry the
 * models and modes; fixtures/opencode-0.20.1-handshake.jsonl), then the process is killed. No `authenticate`, no `session/prompt`: no tokens.
 */
export async function probeOpenCodeCatalog(i: OpenCodeProbeInput): Promise<{ models: ModelOption[]; modes: string[] }> {
  const file = await i.opencodePath()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = { ...(i.baseEnv ?? {}) }
  for (const k of i.envUnset ?? []) delete base[k]
  for (const [k, v] of Object.entries({ ...base, ...i.profileEnv })) if (typeof v === 'string') env[k] = v
  env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
  const proc = (i.spawn ?? realAcpSpawn)(file, [...OPENCODE_CLI.acpArgs], { cwd: i.cwd, env })
  const refuse = (): Promise<unknown> => Promise.reject(new AcpRequestError(-32601, 'catalog probe: not supported'))
  const conn = new AcpConnection(proc, { request: refuse, notification: (method, params) => { if (method === 'session/update') { const u = (params as { update?: { sessionUpdate?: string; configOptions?: unknown } }).update; if (u?.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) later = u.configOptions as never } }, exit: () => undefined }, `${basename(file)} acp`)
  let later: Parameters<typeof classifySetup>[1]['configOptions']
  const ms = i.timeoutMs ?? OPENCODE_CLI.handshakeTimeoutMs
  try {
    await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: OPENCODE_CLI.acpProtocolVersion,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: i.clientVersion ?? '0' },
    }, ms)
    const setup = await conn.request<Parameters<typeof classifySetup>[1]>('session/new', { cwd: i.cwd, mcpServers: [] }, ms)
    // OpenCode answers session/new with a short cached model list and sends the full one (the user's own providers) as a config_option_update a moment later (fixtures/opencode-2.2.5-handshake.jsonl).
    for (let waited = 0; later === undefined && waited < OPENCODE_CLI.catalogWaitMs; waited += 100) await new Promise((r) => setTimeout(r, 100))
    const c = classifySetup(OPENCODE_HARNESS, later ? { configOptions: later } : setup)
    return { models: toModelOptions(OPENCODE_HARNESS, c.models), modes: [...c.modes] }
  } catch (e) {
    throw new Error(openCodeFailureText(e instanceof Error ? e.message : String(e), basename(file)).text)
  } finally {
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), OPENCODE_CLI.killGraceMs)
    t.unref?.()
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, OPENCODE_CLI.killGraceMs + OPENCODE_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }
}
