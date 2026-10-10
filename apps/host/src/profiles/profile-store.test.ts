import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProfileStore, ProfilesFileError, SEED_PROFILES, defaultProfilesPath, pickModelAlias } from './profile-store.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'idx-prof-'))

describe('ProfileStore', () => {
  it('defaults to ~/Library/Application Support/IDX/profiles.json', () => {
    expect(defaultProfilesPath('/Users/x')).toBe('/Users/x/Library/Application Support/IDX/profiles.json')
  })
  it('seeds personal (no env), bedrock and gemini when missing', async () => {
    const file = join(tmp(), 'nested', 'profiles.json')
    const list = await new ProfileStore(file).list()
    expect(list.map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini'])
    expect(list[0]?.env).toEqual({})
    expect(list[1]?.env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-east-1' })
    expect(list[2]?.provider).toBe('gemini')
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
  })
  it('never seeds a model id', () => { for (const p of SEED_PROFILES) expect(p.model).toBeUndefined() })
  it('reads user edits', async () => {
    const d = tmp(); const file = join(d, 'profiles.json')
    writeFileSync(file, JSON.stringify({ version: 1, profiles: [{ id: 'work', label: 'Work', provider: 'claude', env: { X: '1' } }] }))
    expect((await new ProfileStore(file).list()).map((p) => p.id)).toEqual(['work'])
  })
  it('throws ProfilesFileError on invalid content and leaves it untouched', async () => {
    const d = tmp(); const file = join(d, 'profiles.json'); writeFileSync(file, '{oops')
    await expect(new ProfileStore(file).list()).rejects.toBeInstanceOf(ProfilesFileError)
    expect(readFileSync(file, 'utf8')).toBe('{oops')
  })
  it('envFor(undefined) is the personal env; unknown id throws', async () => {
    const svc = new ProfileStore(join(tmp(), 'p.json'))
    expect(await svc.envFor(undefined)).toEqual({})
    expect(await svc.envFor('bedrock')).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1' })
    await expect(svc.envFor('nope')).rejects.toThrow(/Unknown profile/)
  })
  it('listPublic redacts secret-looking values', async () => {
    const d = tmp(); mkdirSync(d, { recursive: true }); const file = join(d, 'profiles.json')
    writeFileSync(file, JSON.stringify({ version: 1, profiles: [{ id: 'gemini', label: 'G', provider: 'gemini', env: { GEMINI_API_KEY: 'sk-123', REGION: 'x' } }] }))
    const [p] = await new ProfileStore(file).listPublic()
    expect(p?.env).toEqual({ GEMINI_API_KEY: '••••', REGION: 'x' })
  })
})

describe('pickModelAlias', () => {
  const models = [{ value: 'default' }, { value: 'opus' }]
  it('keeps a preferred alias that exists', () => expect(pickModelAlias(models, 'opus')).toBe('opus'))
  it('falls back to default, then the first', () => {
    expect(pickModelAlias(models, 'gone')).toBe('default')
    expect(pickModelAlias([{ value: 'a' }])).toBe('a')
    expect(pickModelAlias([])).toBeUndefined()
  })
})
