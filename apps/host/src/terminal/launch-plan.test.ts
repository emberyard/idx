import { describe, expect, it, vi } from 'vitest'
import { planLaunch } from './launch-plan.js'

const base = { projectId: 'p', cwd: '/proj', cols: 100, rows: 30, profileId: 'personal' }
const noHandoff = { pauseChatForHandoff: vi.fn() }

describe('planLaunch', () => {
  it('shell: no launch line', async () => {
    expect(await planLaunch(base, noHandoff)).toEqual({ cwd: '/proj', profileId: 'personal', launchLine: undefined, captureClaude: false })
  })
  it('new claude: captures the session id', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'claude' } }, noHandoff)
    expect(p).toMatchObject({ launchLine: 'command claude', captureClaude: true })
  })
  it('claude resume: no capture needed', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'claude', resumeId: 'abc-1', remoteControl: true } }, noHandoff)
    expect(p).toMatchObject({ launchLine: 'command claude --resume abc-1 --remote-control', captureClaude: false })
  })
  it('handoff pauses the chat driver first and resumes its provider session', async () => {
    const order: string[] = []
    const pauseChatForHandoff = vi.fn(async (sid: string) => { order.push(`pause:${sid}`); return { providerSessionId: 'prov-9', cwd: '/real', profileId: 'bedrock' } })
    const p = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } }, { pauseChatForHandoff })
    order.push('planned')
    expect(order).toEqual(['pause:s1', 'planned'])
    expect(p).toEqual({ cwd: '/real', profileId: 'bedrock', launchLine: 'command claude --resume prov-9', captureClaude: false })
  })
  it('IDX-38 gemini handoff: gemini --resume <uuid>; an agy chat → agy --conversation', async () => {
    const g = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
      { pauseChatForHandoff: async () => ({ providerSessionId: 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0', cwd: '/p', kind: 'gemini' }) })
    expect(g.launchLine).toBe("exec command 'gemini' '--resume' '0e8b714c-9727-4e29-aab7-a45a93f9b6e0'")
    const a = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
      { pauseChatForHandoff: async () => ({ providerSessionId: 'agy:0e8b714c-9727-4e29-aab7-a45a93f9b6e0', cwd: '/p', kind: 'gemini' }) })
    expect(a.launchLine).toBe("exec command 'agy' '--conversation' '0e8b714c-9727-4e29-aab7-a45a93f9b6e0'")
  })
  it('IDX-77: the terminal runs the same gemini binary as the chat (Settings path), not whatever the shell finds', async () => {
    const g = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
      { pauseChatForHandoff: async () => ({ providerSessionId: 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0', cwd: '/p', kind: 'gemini', cliPath: '/opt/g/gemini' }) })
    expect(g.launchLine).toBe("exec command '/opt/g/gemini' '--resume' '0e8b714c-9727-4e29-aab7-a45a93f9b6e0'")
  })
  it('command: exec line', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'command', file: 'gemini', args: ['--resume', 'u'] } }, noHandoff)
    expect(p.launchLine).toBe("exec command 'gemini' '--resume' 'u'")
  })
})
