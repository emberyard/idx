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
  it('command: exec line', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'command', file: 'gemini', args: ['--resume', 'u'] } }, noHandoff)
    expect(p.launchLine).toBe("exec command 'gemini' '--resume' 'u'")
  })
})
