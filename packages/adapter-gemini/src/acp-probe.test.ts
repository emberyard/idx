import { describe, expect, it } from 'vitest'
import { probeGeminiCatalog } from './acp-probe.js'
import { loadFixture, replay, type FixtureLine } from './acp-replay.js'

const FIXTURE = loadFixture(new URL('./fixtures/gemini-0.63.0-acp.jsonl', import.meta.url))

describe('probeGeminiCatalog (IDX-98)', () => {
  it('reads models + modes from initialize/session/new and closes; never sends a prompt or set_mode', async () => {
    // The recorded exchange up to the session/new answer, nothing after it.
    const lines: FixtureLine[] = FIXTURE.slice(0, 4)
    const r = replay(lines, ['A'])
    const out = await probeGeminiCatalog({ geminiPath: () => '/fake/gemini', cwd: '/tmp/probe', spawn: r.spawn, profileEnv: { GEMINI_API_KEY: 'k' }, envUnset: ['GOOGLE_API_KEY'], baseEnv: { GOOGLE_API_KEY: 'x', PATH: '/bin' } })
    expect(out.models.map((m) => m.value)).toEqual(['auto', 'gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'])
    expect(out.modes).toEqual(['default', 'autoEdit', 'yolo', 'plan'])
    expect(r.sent.map((m) => m.method)).toEqual(['initialize', 'session/new'])
    expect(r.spawns[0]!.env.GEMINI_API_KEY).toBe('k')
    expect(r.spawns[0]!.env.GOOGLE_API_KEY).toBeUndefined()
    expect(r.errors).toEqual([])
  })
  it('a CLI that is not signed in fails the probe (nothing cached)', async () => {
    const lines: FixtureLine[] = [
      FIXTURE[0]!, FIXTURE[1]!,
      { proc: 'A', dir: 'out', msg: { jsonrpc: '2.0', id: 2, method: 'session/new', params: {} } },
      { proc: 'A', dir: 'in', msg: { jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'Gemini API key is missing or not configured.' } } },
    ]
    await expect(probeGeminiCatalog({ geminiPath: () => '/g', cwd: '/tmp/p', spawn: replay(lines, ['A']).spawn })).rejects.toThrow(/signed in/)
  })
})
