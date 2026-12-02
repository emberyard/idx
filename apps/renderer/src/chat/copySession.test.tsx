import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { SessionHeader } from './SessionHeader'
import { useSessionCopyPrefs } from './copySession'
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures'
import { openAll } from '../test/chatMenu'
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
const pick = async (user: ReturnType<typeof renderWithIdx>['user'], _group: RegExp, leaf: RegExp) => {
  await user.click(screen.getByRole('button', { name: 'More chat actions' }))
  // ticket 1600: Copy chat as Markdown and its choices are rows of the palette's chat actions ("Copy chat as Markdown: Whole chat").
  const all = await openAll(user)
  await user.click(await all.findByRole('option', { name: new RegExp(`^Copy chat as Markdown: ${leaf.source.replace(/^\^/, '')}`) }))
}
beforeEach(() => { useSessionCopyPrefs.setState({ tools: false }) })

describe('ticket 304 Copy chat as Markdown', () => {
  it('whole session: reads the agent transcript first (a terminal holds the chat), then copies the conversation only', async () => {
    const { user, client } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy chat as Markdown/, /Whole chat/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\nfirst ask\n\n## Claude\n\nOne file.\n\n## You\n\nsecond ask\n\n## Claude\n\nDone.\n'))
    expect(client.calls.map((c) => c.method)).toContain('session.transcript')
  })
  it('last answer, last reply and last 3 replies', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy chat as Markdown/, /Last answer/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('Done.'))
    await pick(user, /Copy chat as Markdown/, /^Last reply/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\nsecond ask\n\n## Claude\n\nDone.\n'))
    await pick(user, /Copy chat as Markdown/, /^Last 3 replies/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('first ask'))
  })
  it('Include tool work is a remembered toggle; with it on the tool steps are in the copy', async () => {
    const { user } = renderWithIdx(<SessionHeader />, { state: base() as never })
    await pick(user, /Copy chat as Markdown/, /Include tool work/)
    expect(useSessionCopyPrefs.getState().tools).toBe(true)
    expect(localStorage.getItem('idx.sessionCopy.tools')).toBe('1')
    await pick(user, /Copy chat as Markdown/, /Whole chat/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('**Bash**'))
  })
  it('a terminal chat is copied from the agent transcript the host just read, not from the stored replies', async () => {
    const fromCli = [makeMessage({ id: 'x1', sessionId: 's1', role: 'user', parts: [textPart('typed in the agent')], ts: 1 }), makeMessage({ id: 'x2', sessionId: 's1', role: 'assistant', parts: [textPart('agent answer')], ts: 2 })]
    const { user, client } = renderWithIdx(<SessionHeader />, { state: base() as never })
    ;(client.handlers as Record<string, (p: unknown) => unknown>)['session.transcript'] = () => ({ available: true, messages: fromCli })
    await pick(user, /Copy chat as Markdown/, /Whole chat/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('# Sess\n\n## You\n\ntyped in the agent\n\n## Claude\n\nagent answer\n'))
  })
  it('a chat that is not in a terminal does not ask the host for a transcript (the stored replies are the session)', async () => {
    const { user, client } = renderWithIdx(<SessionHeader />, { state: { ...base(makeSession({ id: 's1', projectId: 'p1', title: 'Sess', providerSessionId: 'prov-1' })), terminals: {} } as never })
    await pick(user, /Copy chat as Markdown/, /Whole chat/)
    await waitFor(async () => expect(await navigator.clipboard.readText()).toContain('first ask'))
    expect(client.calls.map((c) => c.method)).not.toContain('session.transcript')
  })
})
