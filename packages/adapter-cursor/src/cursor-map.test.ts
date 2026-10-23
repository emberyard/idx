import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CURSOR_CLI } from '@idx/protocol/config'
import {
  autoApproves, blockedReply, classifyCursorError, classifySetup, cursorFailureText, isIncludedModel, launchArgs, lineDelta, permissionOutcome,
  pickIncludedModel, presentTool, toModelOptions,
} from './cursor-map.js'

const OPTIONS = [
  { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' as const },
  { optionId: 'allow-always', name: 'Allow always', kind: 'allow_always' as const },
  { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' as const },
]

describe('included models (plan caveat: Grok and Composer are bundled, the rest bill per token)', () => {
  it('matches Composer and Grok by id or name, nothing else', () => {
    expect(isIncludedModel({ id: 'composer-x-fast' })).toBe(true)
    expect(isIncludedModel({ id: 'x', name: 'Grok Y (Fast)' })).toBe(true)
    expect(isIncludedModel({ id: 'gpt-x-high' })).toBe(false)
    expect(isIncludedModel({ id: 'claude-x-fast' })).toBe(false)
    expect(isIncludedModel({ id: 'auto' })).toBe(false) // the router may pick a billed model
  })
  it('prefers Composer, then Grok, in the list\'s own order', () => {
    expect(pickIncludedModel([{ id: 'gpt-x' }, { id: 'grok-a' }, { id: 'composer-b' }])).toBe('composer-b')
    expect(pickIncludedModel([{ id: 'gpt-x' }, { id: 'grok-a' }])).toBe('grok-a')
    expect(pickIncludedModel([{ id: 'gpt-x' }, { id: 'claude-y' }])).toBeUndefined()
  })
  it('labels each model in the picker', () => {
    const o = toModelOptions([{ id: 'composer-a', name: 'Composer A', description: '' }, { id: 'gpt-a', name: 'GPT A', description: 'fast' }])
    expect(o[0]!.description).toBe(CURSOR_CLI.copy.includedBadge)
    expect(o[1]!.description).toContain(CURSOR_CLI.copy.meteredBadge)
  })
})

describe('the real model list (captured live from cursor-agent 2026.01.23, signed in)', () => {
  const lines = readFileSync(new URL('./fixtures/cursor-2026.01.23-signed-in-acp.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { result?: { modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string }> } } })
  const setup = classifySetup(lines[1]!.result as never)
  const ids = setup.models.map((m) => m.id)

  it('reads as models (the "modes" are the models), set with session/set_mode, starting on the router row', () => {
    expect(setup.modelMethod).toBe('session/set_mode')
    expect(setup.currentModel).toBe('default')
    expect(setup.models.find((m) => m.id === 'default')!.name).toBe('auto')
    expect(ids.length).toBeGreaterThan(60)
  })
  it('included = composer-* or any *grok* id (cursor-grok-4.5-*, grok-4.7-*); everything else is billed, and the router row never counts', () => {
    const included = ids.filter((id) => isIncludedModel({ id }))
    expect(included).toEqual(expect.arrayContaining(['composer-2.5', 'composer-2.5-fast', 'cursor-grok-4.5-high', 'cursor-grok-4.5-high-fast', 'grok-4.7-low', 'cursor-grok-4.6-medium']))
    expect(included.every((id) => /^composer/.test(id) || /grok/.test(id))).toBe(true)
    for (const billed of ['default', 'gpt-5.2', 'gpt-5.3-codex-high', 'claude-opus-5-thinking-high', 'claude-sonnet-5-thinking-high', 'gemini-3.7-flash-high']) {
      expect(ids).toContain(billed)
      expect(isIncludedModel({ id: billed })).toBe(false)
    }
  })
  it('IDX switches off the router to the plain Composer, not a -fast twin; without Composer, to the first plain Grok', () => {
    expect(pickIncludedModel(setup.models)).toBe('composer-2.5')
    expect(pickIncludedModel(setup.models.filter((m) => !m.id.startsWith('composer')))).toBe('cursor-grok-4.5-high')
    expect(pickIncludedModel(setup.models.filter((m) => /fast$/.test(m.id) && /grok/.test(m.id)))).toBe('cursor-grok-4.5-high-fast')
    expect(pickIncludedModel(setup.models.filter((m) => !isIncludedModel({ id: m.id })))).toBeUndefined()
  })
  it('the picker never lists the router row', () => {
    expect(toModelOptions(setup.models).some((o) => o.value === 'default')).toBe(false)
  })
})

describe('session/new setup', () => {
  it('2026.01.23 shape: the "modes" are the models and session/set_mode sets one', () => {
    const s = classifySetup({ modes: { currentModeId: 'm1', availableModes: [{ id: 'm1', name: 'Model 1' }, { id: 'm2', name: 'Model 2' }] } })
    expect(s.models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(s.currentModel).toBe('m1')
    expect(s.modelMethod).toBe('session/set_mode')
    expect(s.modes).toEqual([])
  })
  it('documented modes (agent / plan / ask) stay modes', () => {
    const s = classifySetup({ modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'Agent' }, { id: 'plan', name: 'Plan' }, { id: 'ask', name: 'Ask' }] } })
    expect(s.models).toEqual([])
    expect(s.modes).toEqual(['agent', 'plan', 'ask'])
    expect(s.modelMethod).toBeUndefined()
  })
  it('an ACP models block wins and uses session/set_model', () => {
    const s = classifySetup({ models: { currentModelId: 'a', availableModels: [{ modelId: 'a', name: 'A' }] }, modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'Agent' }] } })
    expect(s.modelMethod).toBe('session/set_model')
    expect(s.modes).toEqual(['agent'])
  })
})

describe('permissions', () => {
  it('allow answers allow-once, deny answers reject-once', () => {
    expect(permissionOutcome(OPTIONS, { decision: 'allow' })).toEqual({ outcome: 'selected', optionId: 'allow-once' })
    expect(permissionOutcome(OPTIONS, { decision: 'deny' })).toEqual({ outcome: 'selected', optionId: 'reject-once' })
  })
  it('"always" is held by IDX and answered once: Cursor\'s allow-always would edit the user\'s Cursor permissions file', () => {
    expect(permissionOutcome(OPTIONS, { decision: 'always' })).toEqual({ outcome: 'selected', optionId: 'allow-once' })
  })
  it('cancels when no fitting option exists', () => {
    expect(permissionOutcome([], { decision: 'allow' })).toEqual({ outcome: 'cancelled' })
  })
  it('modes: Ask asks, Accept edits answers edit kinds, Bypass answers everything', () => {
    expect(autoApproves('ask', 'edit')).toBe(false)
    expect(autoApproves('accept-edits', 'edit')).toBe(true)
    expect(autoApproves('accept-edits', 'execute')).toBe(false)
    expect(autoApproves('bypass', 'execute')).toBe(true)
    expect(autoApproves('auto', 'edit')).toBe(false) // no classifier: falls back to asking
    expect(autoApproves('dont-ask', 'execute')).toBe(false)
  })
})

describe('launch', () => {
  it('root flags go before acp; Plan is --mode plan; resume is --resume <chat id>; --force is never used', () => {
    expect(launchArgs('ask', undefined)).toEqual(['acp'])
    expect(launchArgs('plan', undefined)).toEqual(['--mode', 'plan', 'acp'])
    expect(launchArgs('bypass', '11111111-2222-3333-4444-555555555555')).toEqual(['--resume', '11111111-2222-3333-4444-555555555555', 'acp'])
    for (const m of ['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass'] as const) expect(launchArgs(m, undefined)).not.toContain('--force')
  })
})

describe('tools and errors', () => {
  it('names tools by kind, Claude-style', () => {
    expect(presentTool({ toolCallId: 'a', title: '`ls -la`', kind: 'execute' })).toMatchObject({ name: 'Bash', input: { command: 'ls -la' } })
    expect(presentTool({ toolCallId: 'b', title: 'Edit `a.ts`', kind: 'edit', content: [{ type: 'diff', path: '/p/a.ts', oldText: 'x', newText: 'y' }] }))
      .toMatchObject({ name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' } })
    expect(presentTool({ toolCallId: 'c', title: 'Write b.ts', kind: 'edit', content: [{ type: 'diff', path: '/p/b.ts', oldText: null, newText: 'z' }] }).name).toBe('Write')
  })
  it('counts changed lines', () => { expect(lineDelta('a\nb\n', 'a\nc\nd\n')).toEqual({ add: 2, del: 1 }) })
  it('the real signed-out error becomes the sign-in hint naming the binary', () => {
    const real = JSON.parse(readFileSync(new URL('./fixtures/cursor-2026.01.23-signed-out-acp.jsonl', import.meta.url), 'utf8').trim().split('\n')[1]!) as { error: { message: string } }
    expect(classifyCursorError(real.error.message)).toBe('not_signed_in')
    expect(cursorFailureText(real.error.message, 'cursor-agent').text).toBe(CURSOR_CLI.signInHint('cursor-agent'))
    expect(cursorFailureText(real.error.message, 'cursor-agent').text).toContain('`cursor-agent login`')
  })
  it('recognises the blocked-account replies Cursor sends as normal text', () => {
    expect(blockedReply('Done.\n\nPlease sign in to continue')).toBe('Please sign in to continue')
    expect(blockedReply('All good')).toBeUndefined()
  })
})
