import { describe, expect, it } from 'vitest'
import { detectGeminiAuth, parseGeminiVersion, selectedAuthType, stripJsonComments } from './gemini-auth.js'

const files = (map: Record<string, string>) => async (p: string) => { if (p in map) return map[p]!; throw new Error('ENOENT') }

describe('detectGeminiAuth (no token reads)', () => {
  it('prefers the profile key, then the environment, then Vertex vars', async () => {
    expect(await detectGeminiAuth({ profileEnv: { GEMINI_API_KEY: 'k' }, hostEnv: {}, home: '/h', readText: files({}) })).toMatchObject({ auth: 'api-key', detail: expect.stringContaining('profile') })
    expect(await detectGeminiAuth({ profileEnv: {}, hostEnv: { GEMINI_API_KEY: 'k' }, home: '/h', readText: files({}) })).toMatchObject({ auth: 'api-key', detail: expect.stringContaining('environment') })
    expect(await detectGeminiAuth({ profileEnv: { GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p' }, hostEnv: {}, home: '/h', readText: files({}) })).toMatchObject({ auth: 'vertex' })
  })

  it("reads only the selected auth type from Gemini's settings (JSONC), honouring GEMINI_CLI_HOME", async () => {
    const jsonc = '{\n  // picked in the CLI\n  "security": { "auth": { "selectedType": "oauth-personal" } } /* c */\n}'
    expect(await detectGeminiAuth({ profileEnv: {}, hostEnv: {}, home: '/h', readText: files({ '/h/.gemini/settings.json': jsonc }) })).toMatchObject({ auth: 'google-login' })
    expect(await detectGeminiAuth({ profileEnv: { GEMINI_CLI_HOME: '/alt' }, hostEnv: {}, home: '/h', readText: files({ '/alt/.gemini/settings.json': '{"security":{"auth":{"selectedType":"vertex-ai"}}}' }) })).toMatchObject({ auth: 'vertex' })
    expect(await detectGeminiAuth({ profileEnv: {}, hostEnv: {}, home: '/h', readText: files({}) })).toEqual({ auth: 'none' })
  })

  it('ticket 274: an API key chosen in settings names where it was found, never its value', async () => {
    const settings = files({ '/h/.gemini/settings.json': '{"security":{"auth":{"selectedType":"gemini-api-key"}}}' })
    const base = { profileEnv: {}, hostEnv: {}, home: '/h', readText: settings }
    expect((await detectGeminiAuth({ ...base })).detail).toBe("API key chosen in Gemini settings; no GEMINI_API_KEY found in IDX's environment or in ~/.gemini/.env")
    expect((await detectGeminiAuth({ ...base, exists: async (p) => p === '/h/.gemini/.env' })).detail).toBe('API key chosen in Gemini settings; a ~/.gemini/.env file exists (its content is not read)')
    expect((await detectGeminiAuth({ ...base, mentionedIn: async (n) => (n === 'GEMINI_API_KEY' ? '~/.zshrc' : undefined) })).detail)
      .toBe('API key chosen in Gemini settings; GEMINI_API_KEY is set in ~/.zshrc, but IDX was not given it, so a chat started here may not see it (save the key in Settings ▸ Agents and accounts)')
    expect((await detectGeminiAuth({ ...base, hostEnv: { GEMINI_API_KEY: 'AIzaSECRET' } })).detail).toBe('GEMINI_API_KEY found in the environment IDX runs in (value not shown)')
  })

  it('parses helpers', () => {
    expect(stripJsonComments('{"a":"//not a comment"} // yes')).toBe('{"a":"//not a comment"} \n')
    expect(selectedAuthType('{"selectedAuthType":"gemini-api-key"}')).toBe('gemini-api-key')
    expect(selectedAuthType('not json')).toBeUndefined()
    expect(parseGeminiVersion('0.63.0\n')).toBe('0.63.0')
  })
})
