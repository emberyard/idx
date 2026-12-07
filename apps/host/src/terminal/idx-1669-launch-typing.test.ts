import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { TerminalService, type TerminalServiceDeps } from './terminal-service.js'

const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const params = { terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 140, rows: 45 }
const handoff = { ...params, launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false } }
const hooks = { settingsPath: () => '/data/claude-hooks.json', tokenFor: () => 'tok', forget: () => {}, input: () => {} }

function make(over: Partial<TerminalServiceDeps> = {}, timings: Partial<NonNullable<TerminalServiceDeps['timings']>> = {}): TerminalService {
  return new TerminalService({
    spawn: FakePty.spawn, emit: () => {},
    profileEnv: async () => ({}),
    pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj' }),
    home: '/home/me', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true, now: () => 1_000,
    timings: { launchDelayMs: 5, launchSettleMs: 1, launchReadyMaxMs: 20, launchPollMs: 1, flushMs: 1, quickDeathMs: 50, ...timings },
    ...over,
  })
}

const allWritten = (): string[] => FakePty.spawned.flatMap((p) => p.written)

beforeEach(() => { FakePty.reset() })

describe('IDX-1669: the Claude line is typed once, when the shell is ready, and short', () => {
  it('a shell that dies at once and is started again does not get the launch line a second time', async () => {
    const svc = make()
    await svc.open(handoff)
    await vi.waitFor(() => expect(allWritten()).toHaveLength(1))
    FakePty.spawned[0]!.emitExit(1) // quick non-zero death: the tab starts a new shell
    expect(FakePty.spawned).toHaveLength(2)
    await new Promise((r) => setTimeout(r, 60))
    expect(allWritten()).toEqual(['command claude --resume prov-1\r'])
  })

  it('waits for the shell to be ready (bracketed paste on) instead of typing into a shell that is still starting', async () => {
    const svc = make({}, { launchReadyMaxMs: 2_000, launchSettleMs: 500 })
    await svc.open(handoff)
    const pty = FakePty.spawned[0]!
    pty.emitData('Last login: today\r\n') // the banner, and the shell keeps printing
    const chatter = setInterval(() => pty.emitData('.'), 2)
    await new Promise((r) => setTimeout(r, 80))
    expect(pty.written).toEqual([])
    clearInterval(chatter)
    pty.emitData('\x1b[?2004h% ')
    await vi.waitFor(() => expect(pty.written).toEqual(['command claude --resume prov-1\r']))
  })

  it('a long line goes into a launch file in IDX\'s folder; the tab shows one short line; the file goes with the tab', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-launch-')); tmpDirs.push(dir)
    const launchDir = join(dir, 'terminal-launch')
    const long = '/Users/someone/Library/Application Support/IDX/accounts/second-account-with-a-long-folder-name/and-another-level-of-folders/mcp.json'
    const svc = make({ launchDir, claudeMcpConfig: async () => long, claudeChrome: () => true })
    await svc.open(handoff)
    const file = join(launchDir, 't1.sh')
    await vi.waitFor(() => expect(allWritten()).toEqual([`. '${file}'\r`]))
    const body = readFileSync(file, 'utf8')
    expect(body).toContain('command claude --resume prov-1')
    expect(body).toContain('--chrome')
    svc.close('t1')
    expect(existsSync(file)).toBe(false)
  })

  it('reports a typed Claude line only where the hooks run (so the chat can say Starting, then started or failed)', async () => {
    const typed = vi.fn()
    await make({ hooks, onAgentTyped: typed }).open(handoff)
    await vi.waitFor(() => expect(typed).toHaveBeenCalledWith('t1'))
    FakePty.reset()
    const quiet = vi.fn()
    await make({ onAgentTyped: quiet }).open(handoff)
    await vi.waitFor(() => expect(allWritten()).toHaveLength(1))
    expect(quiet).not.toHaveBeenCalled()
  })
})
