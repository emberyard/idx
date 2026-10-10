import { describe, expect, it } from 'vitest'
import { agyBackend, geminiCliBackend } from './backends.js'
import { GeminiBackendUnavailableError, resolveGeminiBackend, type Which } from './resolve-backend.js'

const has = (...bins: string[]): Which => async (b) => (bins.includes(b) ? `/bin/${b}` : null)

describe('resolveGeminiBackend', () => {
  it('uses the gemini CLI when the profile carries GEMINI_API_KEY', async () => {
    expect(await resolveGeminiBackend({ GEMINI_API_KEY: 'k' }, has('gemini', 'agy'))).toBe(geminiCliBackend)
  })
  it('uses agy for Google AI Pro/Ultra sign-in (no key)', async () => {
    expect(await resolveGeminiBackend({}, has('gemini', 'agy'))).toBe(agyBackend)
  })
  it('explains the fix when only gemini without a key is installed', async () => {
    await expect(resolveGeminiBackend({}, has('gemini'))).rejects.toBeInstanceOf(GeminiBackendUnavailableError)
    await expect(resolveGeminiBackend({}, has('gemini'))).rejects.toThrow(/Antigravity CLI \(`agy`\)/)
  })
})
