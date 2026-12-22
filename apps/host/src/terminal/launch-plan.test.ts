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
  it('IDX-287: an account with shared MCP servers launches claude with --mcp-config (new, and handoff)', async () => {
    const claudeMcpConfig = vi.fn(async (id: string | undefined) => (id === 'work' ? '/d/accounts/w/claude/idx-mcp.json' : undefined))
    const a = await planLaunch({ ...base, profileId: 'work', launch: { type: 'claude' } }, { ...noHandoff, claudeMcpConfig })
    expect(a.launchLine).toBe("command claude --mcp-config '/d/accounts/w/claude/idx-mcp.json'")
    const b = await planLaunch({ ...base, launch: { type: 'claude' } }, { ...noHandoff, claudeMcpConfig });
    expect(b.launchLine).toBe('command claude'); // another account: nothing added
    const h = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
      { pauseChatForHandoff: async () => ({ providerSessionId: 'prov-9', cwd: '/real', profileId: 'work' }), claudeMcpConfig })
    expect(h.launchLine).toBe("command claude --resume prov-9 --mcp-config '/d/accounts/w/claude/idx-mcp.json'")
  })
  it('IDX-1540: Code Mode: the variable is set only with the switch on, only for a new Claude start; a stored yes survives the switch going Off', async () => {
    const v = 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=\'1\' command claude'
    const on = { ...noHandoff, codeMode: () => true }
    const off = { ...noHandoff, codeMode: () => false }
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, on)).launchLine).toBe(v)
    expect(await planLaunch({ ...base, launch: { type: 'claude' } }, on)).toMatchObject({ codeMode: true })
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, off)).launchLine).toBe('command claude')
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, noHandoff)).launchLine).toBe('command claude')
    // A resume of a conversation that was not started in Code Mode never gets it, even with the switch on.
    expect((await planLaunch({ ...base, launch: { type: 'claude', resumeId: 'abc-1' } }, on)).launchLine).toBe('command claude --resume abc-1')
    // A tab that started in Code Mode keeps it on resume with the switch Off.
    expect((await planLaunch({ ...base, launch: { type: 'claude', resumeId: 'abc-1', codeMode: true } }, off)).launchLine).toBe(`${v} --resume abc-1`)
    // A chat handoff follows the target's flag only; other CLIs never get it.
    const h = (t: object, d = off) => planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } }, { ...d, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-9', cwd: '/real', ...t }) })
    expect((await h({ codeMode: true })).launchLine).toBe(`${v} --resume prov-9`)
    expect((await h({}, on as never)).launchLine).toBe('command claude --resume prov-9')
    expect((await h({ kind: 'grok', providerSessionId: 'g-1', codeMode: true })).launchLine).not.toContain('CODE_MODE')
  })
  it('IDX-1566: Claude in Chrome: --chrome on a new start, a resume and a handoff only while the setting is on', async () => {
    const on = { ...noHandoff, claudeChrome: () => true }
    const off = { ...noHandoff, claudeChrome: () => false }
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, on)).launchLine).toBe('command claude --chrome')
    expect((await planLaunch({ ...base, launch: { type: 'claude', resumeId: 'abc-1' } }, on)).launchLine).toBe('command claude --resume abc-1 --chrome')
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, off)).launchLine).toBe('command claude')
    expect((await planLaunch({ ...base, launch: { type: 'claude' } }, noHandoff)).launchLine).toBe('command claude')
    const h = (d: object) => planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } }, { ...d, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-9', cwd: '/real' }) } as never)
    expect((await h(on)).launchLine).toBe('command claude --resume prov-9 --chrome')
    expect((await h(off)).launchLine).toBe('command claude --resume prov-9')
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
  describe('ticket 169: the chat\'s permission mode reaches the terminal', () => {
    const handoff = (permissionMode: 'ask' | 'accept-edits' | 'plan' | 'auto' | 'dont-ask' | 'bypass' | undefined, providerSessionId: string, kind?: 'gemini') =>
      planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
        { pauseChatForHandoff: async () => ({ providerSessionId, cwd: '/p', ...(kind ? { kind } : {}), ...(permissionMode ? { permissionMode } : {}) }) })
    it.each([
      ['ask', 'manual'], ['accept-edits', 'acceptEdits'], ['plan', 'plan'], ['auto', 'auto'], ['dont-ask', 'dontAsk'], ['bypass', 'bypassPermissions'],
    ] as const)('claude %s → --permission-mode %s (a Bypass chat never opens in Auto)', async (mode, flag) => {
      expect((await handoff(mode, 'prov-1')).launchLine).toBe(`command claude --resume prov-1 --permission-mode ${flag}`)
    })
    it('a fresh chat started in the terminal gets the flag with --session-id too', async () => {
      const p = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
        { pauseChatForHandoff: async () => ({ providerSessionId: 'new-1', cwd: '/p', fresh: true, permissionMode: 'bypass' }) })
      expect(p.launchLine).toBe('command claude --session-id new-1 --permission-mode bypassPermissions')
    })
    it('the flags keep the phone-access flag and IDX hooks working together', async () => {
      const p = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } },
        { pauseChatForHandoff: async () => ({ providerSessionId: 'x-1', cwd: '/p', permissionMode: 'accept-edits' }), claudeSettings: () => '/s.json' })
      expect(p.launchLine).toBe("command claude --settings '/s.json' --resume x-1 --permission-mode acceptEdits --remote-control")
    })
    it('ticket 330: a fresh chat also gets its model and effort; a resumed one gets the model', async () => {
      const fresh = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
        { pauseChatForHandoff: async () => ({ providerSessionId: 'new-1', cwd: '/p', fresh: true, permissionMode: 'plan', model: 'opus', effort: 'high' }) })
      expect(fresh.launchLine).toBe("command claude --session-id new-1 --permission-mode plan --model 'opus' --effort high")
      const resumed = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
        { pauseChatForHandoff: async () => ({ providerSessionId: 'old-1', cwd: '/p', permissionMode: 'plan', model: 'opus', effort: 'high' }) })
      // ticket 1661: the model of the chat goes on a resume as well (the CLI's own default can be the model at its limit); effort stays fresh-only.
      expect(resumed.launchLine).toBe("command claude --resume old-1 --permission-mode plan --model 'opus'")
    })
    it('no known mode: no flag (the CLI keeps the user\'s own default)', async () => {
      expect((await handoff(undefined, 'prov-1')).launchLine).toBe('command claude --resume prov-1')
    })
    const G = '0e8b714c-9727-4e29-aab7-a45a93f9b6e0'
    it.each([
      ['ask', ''], ['accept-edits', " '--approval-mode' 'auto_edit'"], ['plan', " '--approval-mode' 'plan'"],
      ['auto', " '--approval-mode' 'auto_edit'"], ['dont-ask', ''], ['bypass', " '--approval-mode' 'yolo'"],
    ] as const)('gemini %s → approval mode flags', async (mode, flags) => {
      expect((await handoff(mode, `gemini:${G}`, 'gemini')).launchLine).toBe(`exec command 'gemini' '--resume' '${G}'${flags}`)
    })
    it.each([
      ['ask', ''], ['accept-edits', " '--mode' 'accept-edits'"], ['plan', " '--mode' 'plan'"], ['auto', " '--mode' 'auto'"] /* IDX-734: agy 1.4.12 */, ['dont-ask', ''], ['bypass', " '--dangerously-skip-permissions'"],
    ] as const)('antigravity %s', async (mode, flags) => {
      expect((await handoff(mode, `agy:${G}`, 'gemini')).launchLine).toBe(`exec command 'agy' '--conversation' '${G}'${flags}`)
    })
    it('IDX-1335: Run without asking passes the skip-all flag to Gemini and Antigravity in a terminal (they run everything)', async () => {
      expect((await handoff('bypass', `gemini:${G}`, 'gemini')).launchLine).toContain("'--approval-mode' 'yolo'")
      expect((await handoff('bypass', `agy:${G}`, 'gemini')).launchLine).toContain("'--dangerously-skip-permissions'")
    })
  })
  describe('IDX-468: grok and cursor chats resume in their own CLI', () => {
    const ID = '01a16831-a12e-75d2-b470-ee475a2804a6'
    const go = async (t: Record<string, unknown>) => {
      const order: string[] = []
      const p = await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
        { pauseChatForHandoff: async () => { order.push('paused'); return { providerSessionId: ID, cwd: '/real', ...t } as never } })
      expect(order).toEqual(['paused']) // the chat's process is stopped before the line is built (one writer)
      return p
    }
    it.each([
      ['ask', ''], ['accept-edits', " '--permission-mode' 'acceptEdits'"], ['plan', " '--permission-mode' 'plan'"],
      ['auto', " '--permission-mode' 'auto'"], ['dont-ask', " '--permission-mode' 'dontAsk'"] /* IDX-711: grok --help 1.0.70 */, ['bypass', " '--permission-mode' 'bypassPermissions'"],
    ] as const)('grok %s', async (mode, flags) => {
      expect((await go({ kind: 'grok', permissionMode: mode, cliPath: '/g/grok' })).launchLine).toBe(`exec command '/g/grok' '--resume' '${ID}'${flags}`)
    })
    it('grok carries the chat process\'s env (telemetry off, lean) in front, via env(1)', async () => {
      const p = await go({ kind: 'grok', cliPath: '/g/grok', env: { GROK_TELEMETRY_ENABLED: '0', GROK_CLAUDE_MCPS_ENABLED: '0' } })
      expect(p.launchLine).toBe(`exec command '/usr/bin/env' 'GROK_TELEMETRY_ENABLED=0' 'GROK_CLAUDE_MCPS_ENABLED=0' '/g/grok' '--resume' '${ID}'`)
      expect(p).toMatchObject({ cwd: '/real', captureClaude: false })
    })
    it.each([
      ['ask', ''], ['accept-edits', ''], ['plan', " '--mode' 'plan'"], ['auto', " '--auto-review'"] /* IDX-711: Smart Auto */, ['dont-ask', ''], ['bypass', " '--force'"] /* IDX-916: Bypass never asks */,
    ] as const)('cursor %s (--force only for Bypass)', async (mode, flags) => {
      expect((await go({ kind: 'cursor', permissionMode: mode, cliPath: '/c/cursor-agent' })).launchLine).toBe(`exec command '/c/cursor-agent' '--resume' '${ID}'${flags}`)
    })
    it('IDX-1130: opencode --session and kimi --session, with the mode flag when the CLI has one', async () => {
    expect((await go({ kind: 'opencode', permissionMode: 'plan', cliPath: '/o/opencode' })).launchLine).toBe(`exec command '/o/opencode' '--session' '${ID}' '--agent' 'plan'`)
    expect((await go({ kind: 'opencode', permissionMode: 'ask' })).launchLine).toBe(`exec command 'opencode' '--session' '${ID}' '--agent' 'build'`)
    expect((await go({ kind: 'kimi', permissionMode: 'plan', cliPath: '/k/kimi' })).launchLine).toBe(`exec command '/k/kimi' '--session' '${ID}' '--plan'`)
    expect((await go({ kind: 'kimi', permissionMode: 'ask' })).launchLine).toBe(`exec command 'kimi' '--session' '${ID}'`)
  })
  it('no resolved binary: the plain command name', async () => {
      expect((await go({ kind: 'grok' })).launchLine).toBe(`exec command 'grok' '--resume' '${ID}'`)
      expect((await go({ kind: 'cursor' })).launchLine).toBe(`exec command 'cursor-agent' '--resume' '${ID}'`)
    })
  })
  describe('ticket 476: a FRESH grok / cursor terminal chat', () => {
    const ID = '01a16831-a12e-75d2-b470-ee475a2804a6'
    const fresh = async (t: Record<string, unknown>) => (await planLaunch({ ...base, launch: { type: 'claude-handoff', sessionId: 's1' } },
      { pauseChatForHandoff: async () => ({ providerSessionId: ID, cwd: '/real', fresh: true, ...t }) as never })).launchLine
    const LEAN = { GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_TELEMETRY_MIXPANEL_ENABLED: '0', GROK_EXTERNAL_OTEL: '0', GROK_CLAUDE_MCPS_ENABLED: '0', GROK_CURSOR_MCPS_ENABLED: '0', GROK_CLAUDE_SKILLS_ENABLED: '0', GROK_CURSOR_SKILLS_ENABLED: '0', GROK_CLAUDE_HOOKS_ENABLED: '0', GROK_CURSOR_HOOKS_ENABLED: '0' }
    it.each([
      ['ask', ''], ['accept-edits', " '--permission-mode' 'acceptEdits'"], ['plan', " '--permission-mode' 'plan'"],
      ['auto', " '--permission-mode' 'auto'"], ['dont-ask', " '--permission-mode' 'dontAsk'"] /* IDX-711: grok --help 1.0.70 */, ['bypass', " '--permission-mode' 'bypassPermissions'"],
    ] as const)('grok %s: --session-id <id>, the mode as --permission-mode, never --always-approve', async (mode, flags) => {
      const line = await fresh({ kind: 'grok', permissionMode: mode, cliPath: '/g/grok' })
      expect(line).toBe(`exec command '/g/grok' '--session-id' '${ID}'${flags}`)
      expect(line).not.toMatch(/always-approve|yolo|--resume/)
    })
    it('ticket 499: grok passes the chosen model and effort (-m, --reasoning-effort) before the mode; none chosen adds nothing', async () => {
      expect(await fresh({ kind: 'grok', cliPath: '/g/grok', model: 'm-1', effort: 'xhigh', permissionMode: 'plan' }))
        .toBe(`exec command '/g/grok' '--session-id' '${ID}' '-m' 'm-1' '--reasoning-effort' 'xhigh' '--permission-mode' 'plan'`)
      expect(await fresh({ kind: 'grok', cliPath: '/g/grok', effort: 'low' })).toBe(`exec command '/g/grok' '--session-id' '${ID}' '--reasoning-effort' 'low'`)
      expect(await fresh({ kind: 'grok', cliPath: '/g/grok', fresh: undefined, model: 'm-1', effort: 'low' })).toBe(`exec command '/g/grok' '--resume' '${ID}'`)
    })
    it('grok runs with the lean + telemetry-off env (env(1) in front, nothing written to ~/.grok)', async () => {
      const line = await fresh({ kind: 'grok', cliPath: '/g/grok', env: LEAN })
      expect(line).toBe(`exec command '/usr/bin/env' ${Object.entries(LEAN).map(([k, v]) => `'${k}=${v}'`).join(' ')} '/g/grok' '--session-id' '${ID}'`)
    })
    it.each([
      ['ask', ''], ['accept-edits', ''], ['plan', " '--mode' 'plan'"], ['auto', " '--auto-review'"] /* IDX-711: Smart Auto */, ['dont-ask', ''], ['bypass', " '--force'"],
    ] as const)('cursor %s: --model <included>, no id, --force only for Bypass', async (mode, flags) => {
      const line = await fresh({ kind: 'cursor', providerSessionId: '', permissionMode: mode, cliPath: '/c/cursor-agent', cursorModel: 'composer-2.5' })
      expect(line).toBe(`exec command '/c/cursor-agent' '--model' 'composer-2.5'${flags}`)
      if (mode !== 'bypass') expect(line).not.toMatch(/--force|--yolo/)
    })
    it('cursor reopened (id learned) resumes on the same included model and the same flags', async () => {
      const line = await fresh({ kind: 'cursor', fresh: undefined, permissionMode: 'plan', cursorModel: 'composer-2.5' })
      expect(line).toBe(`exec command 'cursor-agent' '--resume' '${ID}' '--model' 'composer-2.5' '--mode' 'plan'`)
    })
  })
  it('command: exec line', async () => {
    const p = await planLaunch({ ...base, launch: { type: 'command', file: 'gemini', args: ['--resume', 'u'] } }, noHandoff)
    expect(p.launchLine).toBe("exec command 'gemini' '--resume' 'u'")
  })
})

describe('ticket 1865: terminal relaunch after a move', () => {
  it('adds --allow-account-switch only when the hand-off says the person moved the chat', async () => {
    const line = async (allowAccountSwitch?: boolean) => (await planLaunch({ cwd: '/proj', profileId: 'personal', launch: { type: 'claude-handoff', sessionId: 's' } } as never, { pauseChatForHandoff: async () => ({ cwd: '/proj', providerSessionId: 'abc-1', ...(allowAccountSwitch ? { allowAccountSwitch } : {}) }) })).launchLine
    expect(await line(true)).toContain('--resume abc-1 --allow-account-switch')
    expect(await line()).not.toContain('--allow-account-switch')
  })
})
