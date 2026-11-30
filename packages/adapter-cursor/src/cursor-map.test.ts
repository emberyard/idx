import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CURSOR_CLI } from '@idx/protocol/config'
import {
  autoApproves, blockedReply, classifyCursorError, classifySetup, cursorFailureText, isIncludedModel, launchArgs, lineDelta, permissionOutcome,
  describeModelOptions, fileChanges, isRouterModel, listModelsInline, parseCursorModelsList, parseModelId, pickIncludedModel, presentTool, resolvedChangePath, toModelOptions,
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
  it('modes: Ask asks, Accept edits answers edit kinds inside the chat folder, Bypass hands every request to the host (IDX-739 held list)', () => {
    const cwd = process.cwd()
    const inside = [`${cwd}/src/a.ts`]
    expect(autoApproves('ask', 'edit', cwd, inside)).toBe(false)
    expect(autoApproves('accept-edits', 'edit', cwd, inside)).toBe(true)
    expect(autoApproves('accept-edits', 'execute', cwd, inside)).toBe(false)
    expect(autoApproves('bypass', 'execute', cwd, inside)).toBe(false)
    expect(autoApproves('bypass', 'edit', cwd, inside)).toBe(false)
    expect(autoApproves('auto', 'edit', cwd, inside)).toBe(false) // no classifier: falls back to asking
    expect(autoApproves('dont-ask', 'execute', cwd, inside)).toBe(false)
  })
  it('IDX-1417: Accept edits asks for Git hooks, Claude settings, shell start-up files, outside paths and an edit with no path', () => {
    const cwd = process.cwd()
    for (const p of [`${cwd}/.git/hooks/pre-commit`, `${cwd}/.claude/settings.json`, `${cwd}/../outside.ts`, '/etc/hosts', `${process.env.HOME}/.zshrc`]) {
      expect(autoApproves('accept-edits', 'edit', cwd, [p]), p).toBe(false)
    }
    expect(autoApproves('accept-edits', 'edit', cwd, [])).toBe(false)
    expect(autoApproves('accept-edits', 'move', cwd, [`${cwd}/a.ts`, `${process.env.HOME}/.zshrc`])).toBe(false)
  })
})

describe('launch', () => {
  it('root flags go before acp; Plan is --mode plan; resume is --resume <chat id>; --force is never used', () => {
    expect(launchArgs('ask', undefined)).toEqual(['acp'])
    expect(launchArgs('plan', undefined)).toEqual(['--mode', 'plan', 'acp'])
    // IDX-711: Smart Auto is a root flag before `acp` (cursor-agent 2026.10.22 --help; `--auto-review acp` parses)
    expect(launchArgs('auto', undefined)).toEqual(['--auto-review', 'acp'])
    expect(autoApproves('auto', 'execute', process.cwd(), [])).toBe(false) // Cursor's classifier decides; IDX answers nothing on its own
    expect(launchArgs('bypass', '11111111-2222-3333-4444-555555555555')).toEqual(['--resume', '11111111-2222-3333-4444-555555555555', 'acp'])
    for (const m of ['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass'] as const) expect(launchArgs(m, undefined)).not.toContain('--force')
  })
})

describe('tools and errors', () => {
  it('names tools by kind, Claude-style', () => {
    expect(presentTool({ toolCallId: 'a', title: '`ls -la`', kind: 'execute' })).toMatchObject({ name: 'Bash', input: { command: 'ls -la' } })
    expect(presentTool({ toolCallId: 'a2', title: 'Execute `pwd`', kind: 'execute', rawInput: { command: 'pwd && ls' } })).toMatchObject({ name: 'Bash', input: { command: 'pwd && ls' } })
    expect(presentTool({ toolCallId: 'a3', title: 'Execute', kind: 'execute', rawInput: { command: ['git', 'status'] } })).toMatchObject({ name: 'Bash', input: { command: 'git status' } })
    expect(presentTool({ toolCallId: 'a4', title: 'Execute', kind: 'execute', rawInput: { command: ['echo', 'hello world'] } })).toMatchObject({ name: 'Bash', input: { command: "echo 'hello world'" } })
    expect(presentTool({ toolCallId: 'a5', title: 'Execute', kind: 'execute', rawInput: { command: ['echo', ''] } })).toMatchObject({ name: 'Bash', input: { command: "echo ''" } })
    expect(resolvedChangePath('/proj', 'src/a.ts')).toBe('/proj/src/a.ts')
    expect(fileChanges({ toolCallId: 'd', content: [{ type: 'diff', path: 'src/a.ts', oldText: '', newText: 'z\n' }] }, '/proj')[0]?.path).toBe('/proj/src/a.ts')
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

describe('IDX-515: the real 2026.10.22 session/new (captured 24 Oct 2026, cursor-agent 2026.10.22)', () => {
  const raw = (JSON.parse(readFileSync(new URL('./fixtures/cursor-2026.10.22-session-new.json', import.meta.url), 'utf8')) as { result: never }).result
  const setup = classifySetup(raw)
  const included = setup.models.filter((m) => isIncludedModel(m)).map((m) => parseModelId(m.id).base)

  it('reads 46 models from models.availableModels and agent / plan / ask as the real modes', () => {
    expect(setup.models).toHaveLength(46)
    expect(setup.currentModel).toBe('composer-2.5[fast=true]')
    expect(setup.modes).toEqual(['agent', 'plan', 'ask'])
    expect(setup.currentMode).toBe('agent')
    expect(setup.modelConfigId).toBe('model')
    expect(setup.modelMethods).toEqual(['session/set_config_option', 'session/set_model'])
  })
  it('the [..] suffix never decides: included = composer-* / grok-* by NAME (4 rows), everything else is billed, `default[]` is the router', () => {
    expect(included).toEqual(['grok-4.7', 'grok-4.6', 'composer-2.5', 'grok-4.5'])
    expect(isIncludedModel({ id: 'composer-2.5[fast=true]' })).toBe(true)
    for (const billed of ['claude-sonnet-5-5[context=300k,reasoning_effort=high]', 'gpt-5.5[context=272k,reasoning=medium,fast=false]', 'kimi-k3[reasoning=max]', 'glm-5.2[reasoning=high]']) {
      expect(setup.models.some((m) => m.id === billed)).toBe(true)
      expect(isIncludedModel({ id: billed })).toBe(false)
    }
    expect(isRouterModel('default[]')).toBe(true)
    expect(isIncludedModel({ id: 'default[]', name: 'Auto' })).toBe(false)
  })
  it('the full id (suffix included) is what is picked and kept for the switch call', () => {
    expect(pickIncludedModel(setup.models)).toBe('composer-2.5[fast=true]')
    expect(pickIncludedModel(setup.models.filter((m) => !m.id.startsWith('composer')))).toBe('grok-4.7[context=256k,reasoning_effort=high,fast=true]')
    expect(pickIncludedModel(setup.models.filter((m) => !isIncludedModel(m)))).toBeUndefined()
  })
  it('the picker lists no router row and shows the options beside the name, the plan badge last', () => {
    const o = toModelOptions(setup.models)
    expect(o).toHaveLength(45)
    expect(o.some((x) => x.value === 'default[]')).toBe(false)
    expect(o.find((x) => x.value.startsWith('grok-4.7['))).toMatchObject({ displayName: 'grok-4.7', description: `256k context · high effort · fast · ${CURSOR_CLI.copy.includedBadge}` })
    expect(o.find((x) => x.value.startsWith('kimi-k3['))!.description).toBe(`max effort · ${CURSOR_CLI.copy.meteredBadge}`)
  })
  it('a models block without a model select falls back to session/set_model only; a model select alone is enough', () => {
    const s = classifySetup({ models: { currentModelId: 'a[]', availableModels: [{ modelId: 'a[]', name: 'A' }] } })
    expect(s.modelMethods).toEqual(['session/set_model'])
    const c = classifySetup({ configOptions: [{ id: 'model', category: 'model', currentValue: 'b', options: [{ value: 'b', name: 'B' }] }] })
    expect(c.models.map((m) => m.id)).toEqual(['b'])
    expect(c.modelMethods).toEqual(['session/set_config_option'])
  })
})

describe('IDX-515: model id options', () => {
  it('splits the name from context / effort / fast / thinking, and leaves older ids alone', () => {
    expect(parseModelId('grok-4.7[context=256k,reasoning_effort=high,fast=true]')).toEqual({ base: 'grok-4.7', options: { context: '256k', effort: 'high', fast: true } })
    expect(parseModelId('claude-opus-5[thinking=true,context=300k,effort=high,fast=false]')).toEqual({ base: 'claude-opus-5', options: { thinking: true, context: '300k', effort: 'high', fast: false } })
    expect(parseModelId('gpt-5.5[context=272k,reasoning=medium]').options.effort).toBe('medium')
    expect(parseModelId('default[]')).toEqual({ base: 'default', options: {} })
    expect(parseModelId('cursor-grok-4.5-high-fast')).toEqual({ base: 'cursor-grok-4.5-high-fast', options: {} })
    expect(describeModelOptions({})).toBe('')
  })
})

describe('IDX-515: `cursor-agent models` (2026.10.22 text)', () => {
  const TEXT = '\u001b[2K\nAvailable models\n\nauto - Auto (default)\ngpt-5.2 - GPT-5.2\ncomposer-2.5 - Composer 2.5 (current)\ngrok-4.7-low-fast - Grok 4.7  Low Fast\u200b\u200b\ncursor-grok-4.5-high - Grok 4.5\n'
  it('reads id and name per line; header, ANSI, zero-width marks and (current) / (default) are dropped', () => {
    const l = parseCursorModelsList(TEXT)
    expect(l.map((m) => m.id)).toEqual(['auto', 'gpt-5.2', 'composer-2.5', 'grok-4.7-low-fast', 'cursor-grok-4.5-high'])
    expect(l.find((m) => m.id === 'composer-2.5')!.name).toBe('Composer 2.5')
    expect(l[0]!.name).toBe('Auto')
    expect(l[3]!.name).toBe('Grok 4.7  Low Fast')
    expect(pickIncludedModel(l)).toBe('composer-2.5')
  })
  it('a header-only answer is an empty list', () => { expect(parseCursorModelsList('Available models\n\n')).toEqual([]) })
  it('the inline list marks billed models and caps long lists', () => {
    const l = parseCursorModelsList(TEXT)
    expect(listModelsInline(l)).toBe('gpt-5.2 (billed), composer-2.5, grok-4.7-low-fast, cursor-grok-4.5-high')
    expect(listModelsInline(l, 2)).toBe('gpt-5.2 (billed), composer-2.5, +2 more')
  })
})
