import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PROFILES, ProfilesFileSchema, type Profile, type ProfilesFile } from '@idx/protocol'

export function defaultProfilesPath(home: string = homedir()): string {
  return join(home, ...PROFILES.supportDirSegments, PROFILES.fileName)
}

/** No model IDs here: the model is an alias picked from supportedModels() at runtime. */
export const SEED_PROFILES: readonly Profile[] = [
  { id: 'personal', label: 'Personal', provider: 'claude', env: {} },
  { id: 'bedrock', label: 'Bedrock', provider: 'claude', env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' } },
  { id: 'gemini', label: 'Gemini', provider: 'gemini', env: {} },
]

export class ProfilesFileError extends Error {
  readonly file: string
  constructor(file: string, cause: unknown) {
    super(`Invalid profiles file at ${file}: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.file = file
  }
}

const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD)/i

/** profiles.json in the IDX support dir: seeded on first read, never rewritten when invalid. */
export class ProfileStore {
  readonly #file: string
  #cache: Profile[] | null = null

  constructor(file: string = defaultProfilesPath()) { this.#file = file }

  async list(): Promise<Profile[]> {
    if (this.#cache) return this.#cache
    let text: string
    try {
      text = await readFile(this.#file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      const seeded = SEED_PROFILES.map((p) => ({ ...p, env: { ...p.env } }))
      await this.#write({ version: 1, profiles: seeded })
      this.#cache = seeded
      return seeded
    }
    try {
      this.#cache = ProfilesFileSchema.parse(JSON.parse(text)).profiles
    } catch (err) {
      throw new ProfilesFileError(this.#file, err)
    }
    return this.#cache
  }

  async listPublic(): Promise<Profile[]> {
    return (await this.list()).map((p) => ({
      ...p,
      env: Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, SECRET_KEY.test(k) ? '••••' : v])),
    }))
  }

  async get(id: string): Promise<Profile> {
    const p = (await this.list()).find((x) => x.id === id)
    if (!p) throw new Error(`Unknown profile "${id}"`)
    return p
  }

  async envFor(id: string | undefined): Promise<Record<string, string>> {
    return { ...(await this.get(id ?? 'personal')).env }
  }

  invalidate(): void { this.#cache = null }

  async #write(data: ProfilesFile): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true })
    const tmp = `${this.#file}.${process.pid}.tmp`
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    await rename(tmp, this.#file)
  }
}

export function pickModelAlias(models: readonly { value: string }[], preferred?: string | undefined): string | undefined {
  if (preferred !== undefined && models.some((m) => m.value === preferred)) return preferred
  return models.find((m) => m.value === 'default')?.value ?? models[0]?.value
}
