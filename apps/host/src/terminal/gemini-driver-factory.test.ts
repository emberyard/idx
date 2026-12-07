import { describe, expect, it } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { GEMINI } from '@idx/protocol'
import { TerminalService } from './terminal-service.js'
import { createGeminiDriverFactory } from './gemini-driver-factory.js'

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'

describe('createGeminiDriverFactory', () => {
  it('makes SessionDrivers of kind gemini that open an exec terminal via TerminalService with the profile env', async () => {
    FakePty.reset()
    const terminals = new TerminalService({
      spawn: FakePty.spawn, emit: () => {}, profileEnv: async () => ({ FROM_LOOKUP: '1' }),
      pauseChatForHandoff: async () => { throw new Error('unused') }, exists: () => true,
      timings: { launchDelayMs: 1, launchReadyMaxMs: 2, launchPollMs: 1 },
    })
    const factory = createGeminiDriverFactory(terminals, { which: async (b) => `/bin/${b}`, newId: () => U, tickMs: 5, projectIdFor: () => 'p' })
    const driver = factory('s')
    const providers: string[] = []
    driver.events.on('providerSession', (e) => providers.push(e.providerSessionId))
    expect(driver.kind).toBe('gemini')
    await driver.start({ cwd: '/proj', mode: 'ask', profileEnv: { GEMINI_API_KEY: 'k' } })
    expect(providers).toEqual([`gemini:${U}`])
    expect(terminals.has(`${GEMINI.terminalIdPrefix}s`)).toBe(true)
    await new Promise((r) => setTimeout(r, 10))
    expect(FakePty.spawned[0]?.written).toEqual([`exec command 'gemini' '--session-id' '${U}'\r`])
    expect(FakePty.spawned[0]?.req.env).toMatchObject({ GEMINI_API_KEY: 'k' })
    expect(FakePty.spawned[0]?.req.env.FROM_LOOKUP).toBeUndefined()
    await driver.stop()
    expect(FakePty.spawned[0]?.killed).toBe(true)
  })
})
