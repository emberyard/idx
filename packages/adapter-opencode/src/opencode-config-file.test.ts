import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OPENCODE_CLI } from '@idx/protocol/config'
import { jsonHasComments, readCustomProviders, saveCustomProvider } from './opencode-config-file.js'

describe('OpenCode config file', () => {
  it('backs up, keeps unknown keys, and stores the key as an env reference', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-oc-cfg-'))
    const file = join(dir, 'opencode.json')
    writeFileSync(file, JSON.stringify({ $schema: 'https://example.invalid/config.json', model: 'opencode/big-pickle', mcp: { pencil: {} }, provider: { venice: { name: 'Venice', options: { apiKey: 'do-not-copy' }, models: { a: { name: 'A' } } } } }))
    const r = saveCustomProvider(file, { id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', modelId: 'coder', modelName: 'Coder', context: 8192, keyEnv: 'LOCAL_API_KEY' })
    expect(r.ok).toBe(true)
    const bak = readFileSync(`${file}.bak`, 'utf8')
    expect(bak).toContain('do-not-copy')
    const next = JSON.parse(readFileSync(file, 'utf8')) as { model: string; mcp: { pencil: object }; provider: Record<string, { options: { apiKey?: string; baseURL?: string }; models: Record<string, { limit?: { context?: number } }> }> }
    expect(next.model).toBe('opencode/big-pickle')
    expect(next.mcp.pencil).toEqual({})
    expect(next.provider.venice?.options.apiKey).toBe('do-not-copy')
    expect(next.provider.local?.options.apiKey).toBe('{env:LOCAL_API_KEY}')
    expect(next.provider.local?.options.baseURL).toBe('http://127.0.0.1:9/v1')
    expect(next.provider.local?.models.coder?.limit?.context).toBe(8192)
    const listed = readCustomProviders(file)
    const local = listed.find((p) => p.id === 'local')
    expect(local?.key).toBe('env:LOCAL_API_KEY')
    expect(listed.find((p) => p.id === 'venice')?.key).toBe('set')
    expect(JSON.stringify(listed)).not.toContain('do-not-copy')
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('refuses a file with comments and a URL that carries credentials', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-oc-cfg-'))
    const file = join(dir, 'opencode.json')
    writeFileSync(file, '{\n  // keep\n  "model": "a"\n}\n')
    expect(jsonHasComments(readFileSync(file, 'utf8'))).toBe(true)
    const r = saveCustomProvider(file, { id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', modelId: 'coder' })
    expect(r).toEqual({ ok: false, error: OPENCODE_CLI.custom.errors.comments })
    expect(saveCustomProvider(join(dir, 'fresh.json'), { id: 'local', name: 'L', baseUrl: 'http://user:secret@127.0.0.1/v1', modelId: 'coder' }).ok).toBe(false)
  })

  it('Bypass leaves permission answers to the app', () => {
    expect(OPENCODE_CLI.modes.bypass.approve).toBe('none')
  })
})
