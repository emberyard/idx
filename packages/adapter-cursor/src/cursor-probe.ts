import { basename, dirname } from 'node:path'
import { CURSOR_CLI } from '@idx/protocol/config'
import type { ModelOption } from '@idx/protocol/driver'
import { AcpConnection, AcpRequestError, realAcpSpawn, type AcpInitializeResult, type AcpSpawn } from '@idx/acp'
import { classifySetup, cursorFailureText, launchArgs, toModelOptions } from './cursor-map.js'

export interface CursorProbeInput {
  cursorPath: () => string | Promise<string>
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
 * IDX-532: one account's Cursor catalog with no chat and no prompt: `cursor-agent acp`, `initialize`, `session/new` (whose answer carries
 * `models.availableModels` and `modes.availableModes`; captures/cursor-acp-session-new-2026.10.22.json), then the process group is killed by
 * its own handle. IDX never sends `authenticate` (that would open a browser sign-in), `session/prompt` or a model switch: no tokens, no spend.
 * A signed-out CLI makes `session/new` fail; that failure is thrown in plain words.
 */
export async function probeCursorCatalog(i: CursorProbeInput): Promise<{ models: ModelOption[]; modes: string[] }> {
  const file = await i.cursorPath()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = { ...(i.baseEnv ?? {}) }
  for (const k of i.envUnset ?? []) delete base[k]
  for (const [k, v] of Object.entries({ ...base, ...i.profileEnv })) if (typeof v === 'string') env[k] = v
  env.PATH = [dirname(file), env.PATH].filter((x) => x !== undefined && x !== '').join(':')
  const proc = (i.spawn ?? realAcpSpawn)(file, launchArgs('ask', undefined), { cwd: i.cwd, env })
  const refuse = (): Promise<unknown> => Promise.reject(new AcpRequestError(-32601, 'catalog probe: not supported'))
  const conn = new AcpConnection(proc, { request: refuse, notification: () => undefined, exit: () => undefined }, `${basename(file)} acp`)
  const ms = i.timeoutMs ?? CURSOR_CLI.handshakeTimeoutMs
  try {
    await conn.request<AcpInitializeResult>('initialize', {
      protocolVersion: CURSOR_CLI.acpProtocolVersion,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'idx', title: 'IDX', version: i.clientVersion ?? '0' },
    }, ms)
    const setup = await conn.request<Parameters<typeof classifySetup>[0]>('session/new', { cwd: i.cwd, mcpServers: [] }, ms)
    const c = classifySetup(setup)
    return { models: toModelOptions(c.models), modes: [...c.modes] }
  } catch (e) {
    throw new Error(cursorFailureText(e instanceof Error ? e.message : String(e), basename(file)).text)
  } finally {
    conn.kill('SIGTERM')
    const t = setTimeout(() => conn.kill('SIGKILL'), CURSOR_CLI.killGraceMs)
    t.unref?.()
    let bound: ReturnType<typeof setTimeout> | undefined
    await Promise.race([conn.exited, new Promise<void>((r) => { bound = setTimeout(r, CURSOR_CLI.killGraceMs + CURSOR_CLI.stopWaitExtraMs) })])
    if (bound) clearTimeout(bound)
    clearTimeout(t)
  }
}
