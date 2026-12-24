import { dirname } from 'node:path'
import { GROK_CLI } from '@idx/protocol/config'
import type { ModelOption } from '@idx/protocol/driver'
import { AcpConnection, realAcpSpawn, AcpRequestError, type AcpSpawn } from '@idx/acp'
import type { AcpInitializeResult, AcpSessionSetup } from './acp-types.js'
import { NotSignedInError, grokModelOptions } from './grok-driver.js'
import { pickAuthMethod } from './grok-map.js'

export interface GrokProbeInput {
  grokPath: () => string | Promise<string>
  /** An existing, empty folder (nothing is read or written from it; no project folder is ever used). */
  cwd: string
  baseEnv?: Record<string, string | undefined> | undefined
  profileEnv?: Record<string, string> | undefined
  envUnset?: readonly string[] | undefined
  extraEnv?: (() => Record<string, string>) | undefined
  timeoutMs?: number | undefined
  clientVersion?: string | undefined
  spawn?: AcpSpawn | undefined
}

/**
 * IDX-532: one account's Grok catalog with no chat and no prompt: `grok agent stdio`, `initialize`, `session/new` (whose answer carries
 * `models.availableModels` and `configOptions`, with each model's effort levels; captures/grok-acp-capture1.json, grok 1.0.67), then the
 * process group is killed by its own handle. No `session/prompt` is ever sent (no model call, no tokens); a saved login needs no `authenticate`.
 * Rejects with NotSignedInError when Grok has no usable login (never opens a sign-in).
 */
export async function probeGrokCatalog(i: GrokProbeInput): Promise<{ models: ModelOption[] }> {
  const file = await i.grokPath()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = { ...(i.baseEnv ?? {}) }
  for (const k of i.envUnset ?? []) delete base[k]
  for (const [k, v] of Object.entries({ ...base, ...i.profileEnv, ...(i.extraEnv?.() ?? {}), ...GROK_CLI.privacyEnv })) if (typeof v === 'string') env[k] = v
  env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
  const proc = (i.spawn ?? realAcpSpawn)(file, [...GROK_CLI.acpArgs], { cwd: i.cwd, env })
  const refuse = (): Promise<unknown> => Promise.reject(new AcpRequestError(-32601, 'catalog probe: not supported'))
  const conn = new AcpConnection(proc, { request: refuse, notification: () => undefined, exit: () => undefined }, 'grok agent')
  const ms = i.timeoutMs ?? GROK_CLI.handshakeTimeoutMs
  try {
    const init = await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: GROK_CLI.acpProtocolVersion,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: i.clientVersion ?? '0' },
      // Headless is right ONLY here: the probe never prompts, so no command can need approval (IDX-513: chats must not send it).
      _meta: { startupHints: { nonInteractive: true } },
    }, ms)
    const choice = pickAuthMethod(init.authMethods ?? [], init._meta?.defaultAuthMethodId)
    if ('needsLogin' in choice) throw new NotSignedInError()
    if (choice.id === GROK_CLI.authMethods.apiKey) await conn.request('authenticate', { methodId: choice.id, _meta: { headless: true } }, ms)
    const setup = await conn.request<AcpSessionSetup>('session/new', { cwd: i.cwd, mcpServers: [] }, ms)
    const state = setup.models ?? init._meta?.modelState
    return { models: grokModelOptions(state?.availableModels ?? [], state?.currentModelId) }
  } finally {
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), GROK_CLI.killGraceMs)
    t.unref?.()
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, GROK_CLI.killGraceMs + GROK_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }
}
