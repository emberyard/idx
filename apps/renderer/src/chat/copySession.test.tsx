import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { SessionHeader } from './SessionHeader'
import { useSessionCopyPrefs } from './copySession'
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures'
import { renderWithIdx } from '../test/render'

/** ticket 304: Copy session as Markdown in the Chat menu (both views), built from the stored CLI transcript. */
const messages = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('first ask')], ts: 1 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }], ts: 2 }),
  makeMessage({ id: 'r1', sessionId: 's1', role: 'user', parts: [{ type: 'tool_result', id: 't1', output: 'a.txt', isError: false }], ts: 3 }),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('One file.')], ts: 4 }),
  makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('second ask')], ts: 5 }),
  makeMessage({ id: 'a3', sessionId: 's1', role: 'assistant', parts: [textPart('Done.')], ts: 6 }),
]
const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Sess', providerSessionId: 'prov-1', handoff: { since: 1 } })
const base = (session = s1) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: session }, messages: { s1: messages }, history: { s1: { hasMore: false, loading: false } },
  terminals: { p1: [{ id: 'tt1', launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false }, inChat: true as const }] },
})
const pick = async (user: ReturnType<typeof renderWithIdx>['user'], ...labels: RegExp[]) => {
  await user.click(screen.getByRole('button', { name: 'More chat actions' }))
  // ticket 632: Copy session as Markdown ▸ is inside Copy ▸ (both open in place).
  for (const l of [/^Copy$/, ...labels]) {
    const m = within(screen.getByRole('menu', { name: 'Chat' }))
    await user.click([...m.queryAllByRole('menuitem'), ...m.queryAllByRole('menuitemcheckbox')].find((e) => l.test(e.textContent ?? ''))!)
  }
}
beforeEach(() => { useSessionCopyPrefs.setState({ tools: false }) })

describe('ticket 304 Copy session as Markdown', () => {
  it('whole session: reads the CLI transcript first (a terminal holds the chat), then copies the conversation only', async () => {
    const { user, client } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy session as Markdown/, /Whole session/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\nfirst ask\n\n## Claude\n\nOne file.\n\n## You\n\nsecond ask\n\n## Claude\n\nDone.\n'))
    expect(client.calls.map((c) => c.method)).toContain('session.transcript')
  })
  it('last answer, last turn and last 3 turns', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy session as Markdown/, /Last answer/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('Done.'))
    await pick(user, /Copy session as Markdown/, /^Last turn/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\nsecond ask\n\n## Claude\n\nDone.\n'))
    await pick(user, /Copy session as Markdown/, /Last 3 turns/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('first ask'))
  })
  it('Include tool work is a remembered toggle; with it on the tool steps are in the copy', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy session as Markdown/, /Include tool work/)
    expect(useSessionCopyPrefs.getState().tools).toBe(true)
    expect(localStorage.getItem('idx.sessionCopy.tools')).toBe('1')
    await pick(user, /Copy session as Markdown/, /Whole session/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('**Bash**'))
  })
  it('a terminal chat is copied from the CLI transcript the host just read, not from the stored turns', async () => {
    const fromCli = [makeMessage({ id: 'x1', sessionId: 's1', role: 'user', parts: [textPart('typed in the CLI')], ts: 1 }), makeMessage({ id: 'x2', sessionId: 's1', role: 'assistant', parts: [textPart('CLI answer')], ts: 2 })]
    const { user, client } = renderWithIdx(<SessionHeader />, { state: base() as never })
    ;(client.handlers as Record<string, (p: unknown) => unknown>)['session.transcript'] = () => ({ available: true, messages: fromCli })
    await pick(user, /Copy session as Markdown/, /Whole session/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\ntyped in the CLI\n\n## Claude\n\nCLI answer\n'))
  })
  it('a chat that is not in a terminal does not ask the host for a transcript (the stored turns are the session)', async () => {
    const { user, client } = renderWithIdx(<SessionHeader />, { state: { ...base(makeSession({ id: 's1', projectId: 'p1', title: 'Sess', providerSessionId: 'prov-1' })), terminals: {} } as never })
    await pick(user, /Copy session as Markdown/, /Whole session/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('first ask'))
    expect(client.calls.map((c) => c.method)).not.toContain('session.transcript')
  })
})
