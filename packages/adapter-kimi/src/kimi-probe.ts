import { basename, dirname } from 'node:path'
import { KIMI_CLI } from '@idx/protocol/config'
import type { ModelOption } from '@idx/protocol/driver'
import { AcpConnection, AcpRequestError, classifySetup, realAcpSpawn, toModelOptions, type AcpInitializeResult, type AcpSpawn } from '@idx/acp'
import { KIMI_HARNESS, kimiFailureText } from './kimi-config.js'

export interface KimiProbeInput {
  kimiPath: () => string | Promise<string>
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
 * One account's Kimi catalog with no chat and no prompt: `kimi acp`, `initialize`, `session/new` (the answer's `configOptions` carry the
 * models and modes; fixtures/kimi-0.20.1-handshake.jsonl), then the process is killed. No `authenticate`, no `session/prompt`: no tokens.
 */
export async function probeKimiCatalog(i: KimiProbeInput): Promise<{ models: ModelOption[]; modes: string[] }> {
  const file = await i.kimiPath()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = { ...(i.baseEnv ?? {}) }
  for (const k of i.envUnset ?? []) delete base[k]
  for (const [k, v] of Object.entries({ ...base, ...i.profileEnv })) if (typeof v === 'string') env[k] = v
  env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
  const proc = (i.spawn ?? realAcpSpawn)(file, [...KIMI_CLI.acpArgs], { cwd: i.cwd, env })
  const refuse = (): Promise<unknown> => Promise.reject(new AcpRequestError(-32601, 'catalog probe: not supported'))
  const conn = new AcpConnection(proc, { request: refuse, notification: () => undefined, exit: () => undefined }, `${basename(file)} acp`)
  const ms = i.timeoutMs ?? KIMI_CLI.handshakeTimeoutMs
  try {
    await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: KIMI_CLI.acpProtocolVersion,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: i.clientVersion ?? '0' },
    }, ms)
    const setup = await conn.request<Parameters<typeof classifySetup>[1]>('session/new', { cwd: i.cwd, mcpServers: [] }, ms)
    const c = classifySetup(KIMI_HARNESS, setup)
    return { models: toModelOptions(KIMI_HARNESS, c.models), modes: [...c.modes] }
  } catch (e) {
    throw new Error(kimiFailureText(e instanceof Error ? e.message : String(e), basename(file)).text)
  } finally {
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), KIMI_CLI.killGraceMs)
    t.unref?.()
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, KIMI_CLI.killGraceMs + KIMI_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }
}
