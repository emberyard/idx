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

  it('parses helpers', () => {
    expect(stripJsonComments('{"a":"//not a comment"} // yes')).toBe('{"a":"//not a comment"} \n')
    expect(selectedAuthType('{"selectedAuthType":"gemini-api-key"}')).toBe('gemini-api-key')
    expect(selectedAuthType('not json')).toBeUndefined()
    expect(parseGeminiVersion('0.63.0\n')).toBe('0.63.0')
  })
})
