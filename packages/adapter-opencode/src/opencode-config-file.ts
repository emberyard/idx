import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { OPENCODE_CLI } from '@idx/protocol/config'

/** Where OpenCode keeps `opencode.json` (XDG config home, else ~/.config). */
export function openCodeConfigPath(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  const base = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim() !== '' ? env.XDG_CONFIG_HOME : join(home, '.config')
  return join(base, OPENCODE_CLI.custom.dirName, OPENCODE_CLI.custom.fileName)
}

export interface OpenCodeCustomModel { id: string; name: string; context?: number | undefined }
export interface OpenCodeCustomProvider {
  id: string
  name: string
  baseUrl: string
  /** `env:NAME` when the file points at a variable, `set` when a value is stored, `none` when absent. Never the secret. */
  key: 'none' | 'set' | `env:${string}`
  models: OpenCodeCustomModel[]
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const ENV = /^[A-Za-z_][A-Za-z0-9_]*$/

/** True when the file has // or block comments outside strings, so a rewrite would drop them. */
export function jsonHasComments(text: string): boolean {
  let i = 0
  let str = false
  let esc = false
  while (i < text.length) {
    const c = text[i]!
    if (str) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') str = false
      i += 1
      continue
    }
    if (c === '"') { str = true; i += 1; continue }
    if (c === '/' && text[i + 1] === '/') return true
    if (c === '/' && text[i + 1] === '*') return true
    i += 1
  }
  return false
}

function keyRef(apiKey: unknown): OpenCodeCustomProvider['key'] {
  if (typeof apiKey !== 'string' || apiKey === '') return 'none'
  const m = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(apiKey)
  return m ? `env:${m[1]}` : 'set'
}

/** Providers the file declares. Secrets are not returned. Missing file = none. */
export function readCustomProviders(file: string): OpenCodeCustomProvider[] {
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return [] }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return [] }
  const root = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  const provider = root.provider && typeof root.provider === 'object' ? root.provider as Record<string, unknown> : {}
  const out: OpenCodeCustomProvider[] = []
  for (const [id, raw] of Object.entries(provider)) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as Record<string, unknown>
    const options = p.options && typeof p.options === 'object' ? p.options as Record<string, unknown> : {}
    const modelsRaw = p.models && typeof p.models === 'object' ? p.models as Record<string, unknown> : {}
    const models: OpenCodeCustomModel[] = []
    for (const [mid, mraw] of Object.entries(modelsRaw)) {
      const m = mraw && typeof mraw === 'object' ? mraw as Record<string, unknown> : {}
      const limit = m.limit && typeof m.limit === 'object' ? m.limit as Record<string, unknown> : {}
      const context = typeof limit.context === 'number' && Number.isFinite(limit.context) && limit.context > 0 ? limit.context : undefined
      models.push({ id: mid, name: typeof m.name === 'string' && m.name !== '' ? m.name : mid, ...(context !== undefined ? { context } : {}) })
    }
    out.push({
      id,
      name: typeof p.name === 'string' && p.name !== '' ? p.name : id,
      baseUrl: typeof options.baseURL === 'string' ? options.baseURL : '',
      key: keyRef(options.apiKey),
      models,
    })
  }
  return out
}

export interface SaveCustomProviderInput {
  id: string
  name: string
  baseUrl: string
  modelId: string
  modelName?: string | undefined
  /** Context window in tokens. Omitted or blank leaves the file's value, or writes nothing. */
  context?: number | undefined
  /** Environment variable name. Empty leaves an existing key reference alone. */
  keyEnv?: string | undefined
}

export type SaveCustomResult = { ok: true; path: string } | { ok: false; error: string }

/** Backup, then add or update one provider. Unknown keys stay. A commented file is not rewritten. */
export function saveCustomProvider(file: string, input: SaveCustomProviderInput): SaveCustomResult {
  const C = OPENCODE_CLI.custom
  const id = input.id.trim()
  const baseUrl = input.baseUrl.trim()
  const modelId = input.modelId.trim()
  const keyEnv = (input.keyEnv ?? '').trim()
  if (!ID.test(id) || id.length > C.idMax) return { ok: false, error: C.errors.id }
  if (!/^https?:\/\//i.test(baseUrl) || baseUrl.length > C.urlMax || baseUrl.includes('@')) return { ok: false, error: C.errors.url }
  if (modelId === '' || modelId.length > C.modelMax || /\s/.test(modelId)) return { ok: false, error: C.errors.model }
  if (keyEnv !== '' && (!ENV.test(keyEnv) || keyEnv.length > C.envMax)) return { ok: false, error: C.errors.env }
  let text = ''
  try { text = readFileSync(file, 'utf8') } catch { text = '' }
  if (text !== '' && jsonHasComments(text)) return { ok: false, error: C.errors.comments }
  let root: Record<string, unknown> = {}
  if (text.trim() !== '') {
    try { const parsed = JSON.parse(text); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) root = parsed as Record<string, unknown> } catch {
      return { ok: false, error: C.errors.write }
    }
  }
  const provider = root.provider && typeof root.provider === 'object' && !Array.isArray(root.provider) ? { ...(root.provider as Record<string, unknown>) } : {}
  const prev = provider[id] && typeof provider[id] === 'object' && !Array.isArray(provider[id]) ? { ...(provider[id] as Record<string, unknown>) } : {}
  const options = prev.options && typeof prev.options === 'object' && !Array.isArray(prev.options) ? { ...(prev.options as Record<string, unknown>) } : {}
  options.baseURL = baseUrl
  if (keyEnv !== '') options.apiKey = `{env:${keyEnv}}`
  const models = prev.models && typeof prev.models === 'object' && !Array.isArray(prev.models) ? { ...(prev.models as Record<string, unknown>) } : {}
  const prevModel = models[modelId] && typeof models[modelId] === 'object' && !Array.isArray(models[modelId]) ? { ...(models[modelId] as Record<string, unknown>) } : {}
  const name = (input.modelName ?? '').trim() || (typeof prevModel.name === 'string' ? prevModel.name : modelId)
  const limit = prevModel.limit && typeof prevModel.limit === 'object' && !Array.isArray(prevModel.limit) ? { ...(prevModel.limit as Record<string, unknown>) } : {}
  if (input.context !== undefined && Number.isFinite(input.context) && input.context > 0) limit.context = Math.floor(input.context)
  models[modelId] = { ...prevModel, name, ...(Object.keys(limit).length > 0 ? { limit } : {}) }
  provider[id] = { ...prev, npm: typeof prev.npm === 'string' && prev.npm !== '' ? prev.npm : C.npm, name: input.name.trim() || (typeof prev.name === 'string' ? prev.name : id), options, models }
  root.provider = provider
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (text !== '') copyFileSync(file, `${file}.bak`)
    // A crash during writeFileSync truncates the destination. Write beside it, then rename over it.
    writeFileSync(tmp, `${JSON.stringify(root, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch {
    try { rmSync(tmp, { force: true }) } catch { /* nothing written */ }
    return { ok: false, error: C.errors.write }
  }
  return { ok: true, path: file }
}

/** Calls `onChange` when the config file changes. No-op when the folder is missing. */
export function watchOpenCodeConfig(onChange: () => void, env: Record<string, string | undefined> = process.env): () => void {
  const file = openCodeConfigPath(env)
  const dir = dirname(file)
  const base = basename(file)
  let w: FSWatcher | undefined
  let stopped = false
  const arm = (): void => {
    if (stopped) return
    try {
      w = watch(dir, { persistent: false }, (_event, name) => {
        if (name === null || name === base) onChange()
      })
      w.on('error', () => {
        try { w?.close() } catch { /* already closed */ }
        w = undefined
        if (!stopped) arm()
      })
    } catch {
      w = undefined
    }
  }
  arm()
  return () => {
    stopped = true
    try { w?.close() } catch { /* already closed */ }
    w = undefined
  }
}
