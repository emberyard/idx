import { describe, expect, it } from 'vitest'
import { aggregateChanges, classifyGrokError, fileChanges, permissionOutcome, pickAuthMethod, presentTool, toolOutput, usageOf } from './grok-map.js'
import { detectGrokAuth, parseGrokVersion } from './grok-auth.js'

describe('pickAuthMethod', () => {
  it('prefers the default, then the saved login, then an API key', () => {
    expect(pickAuthMethod([{ id: 'xai.api_key' }, { id: 'cached_token' }], undefined)).toEqual({ id: 'cached_token' })
    expect(pickAuthMethod([{ id: 'xai.api_key' }, { id: 'cached_token' }], 'xai.api_key')).toEqual({ id: 'xai.api_key' })
    expect(pickAuthMethod([{ id: 'xai.api_key' }], undefined)).toEqual({ id: 'xai.api_key' })
  })
  it('never picks a browser sign-in', () => {
    expect(pickAuthMethod([{ id: 'grok.com' }], undefined)).toEqual({ needsLogin: true })
    expect(pickAuthMethod([{ id: 'oidc' }], 'oidc')).toEqual({ needsLogin: true })
    expect(pickAuthMethod([], undefined)).toEqual({ needsLogin: true })
  })
})

describe('presentTool', () => {
  it('names Grok tools like the chat UI expects', () => {
    expect(presentTool({ toolCallId: '1', title: 'Run command', kind: 'execute', rawInput: { command: 'ls -la' }, _meta: { toolName: 'run_terminal_cmd' } })).toMatchObject({ name: 'Bash', input: { command: 'ls -la' } })
    expect(presentTool({ toolCallId: '2', title: 'Read', kind: 'read', rawInput: { path: 'a.ts' } })).toMatchObject({ name: 'Read', input: { file_path: 'a.ts' } })
  })
  it('an edit with no old text is a Write, with old text an Edit', () => {
    const w = presentTool({ toolCallId: '3', kind: 'edit', content: [{ type: 'diff', path: '/p/a', oldText: null, newText: 'x' }] })
    expect(w).toMatchObject({ name: 'Write', input: { file_path: '/p/a', content: 'x' } })
    const e = presentTool({ toolCallId: '4', kind: 'edit', content: [{ type: 'diff', path: '/p/a', oldText: 'a', newText: 'b' }] })
    expect(e).toMatchObject({ name: 'Edit', input: { old_string: 'a', new_string: 'b' } })
  })
  it('falls back to the title for an unknown tool', () => {
    expect(presentTool({ toolCallId: '5', title: 'Mystery' }).name).toBe('Mystery')
  })
})

describe('results and counts', () => {
  it('counts diff lines and merges per file', () => {
    const c = { toolCallId: '1', content: [{ type: 'diff' as const, path: 'a.txt', oldText: 'one\n', newText: 'one\ntwo\n' }] }
    expect(fileChanges(c, '/w')).toEqual([{ path: '/w/a.txt', add: 1, del: 0 }])
    expect(aggregateChanges([{ path: '/a', add: 1, del: 2 }, { path: '/a', add: 3, del: 0 }])).toEqual([{ path: '/a', add: 4, del: 2 }])
    expect(toolOutput(c.content)).toBe('a.txt: +1 −0')
    expect(toolOutput(undefined, 'raw text')).toBe('raw text')
  })
  it('usage: camelCase inputTokens is the whole prompt (cache reads are a subset), snake_case adds them; cost comes from ticks; 0/0 is none', () => {
    // The real 1.0.67 numbers: total = input + output, so cachedReadTokens is already inside inputTokens.
    expect(usageOf({ inputTokens: 39384, outputTokens: 129, totalTokens: 39513, cachedReadTokens: 2176, reasoningTokens: 122, costUsdTicks: 762780000 })).toEqual({ input: 39384, output: 129, cacheRead: 2176, reasoning: 122, costUsd: 0.076278 })
    expect(usageOf({ input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 20 })).toEqual({ input: 120, output: 5, cacheRead: 20 })
    expect(usageOf({ input_tokens: 7, output_tokens: 1 })).toEqual({ input: 7, output: 1 })
    expect(usageOf({ inputTokens: 0, outputTokens: 0 })).toBeUndefined()
    expect(usageOf(undefined)).toBeUndefined()
  })
  it('permission outcome chooses among the options offered', () => {
    const o = [{ optionId: 'a', kind: 'allow_once' as const }, { optionId: 'r', kind: 'reject_once' as const }]
    expect(permissionOutcome(o, { decision: 'allow' })).toEqual({ outcome: 'selected', optionId: 'a' })
    expect(permissionOutcome(o, { decision: 'always' } as never)).toEqual({ outcome: 'selected', optionId: 'a' })
    expect(permissionOutcome(o, { decision: 'deny' } as never)).toEqual({ outcome: 'selected', optionId: 'r' })
    expect(permissionOutcome([], { decision: 'allow' })).toEqual({ outcome: 'cancelled' })
  })
})

describe('errors and auth', () => {
  it('classifies causes', () => {
    expect(classifyGrokError('Not signed in. Run `grok login`')).toBe('not_signed_in')
    expect(classifyGrokError('429 Too Many Requests')).toBe('quota')
    expect(classifyGrokError('getaddrinfo ENOTFOUND api.x.ai')).toBe('network')
    expect(classifyGrokError('something odd')).toBeUndefined()
  })
  it('detects sign-in without opening a credential', async () => {
    const seen: string[] = []
    const exists = async (p: string) => { seen.push(p); return p.endsWith('/.grok/auth.json') }
    expect(await detectGrokAuth({ hostEnv: { XAI_API_KEY: 'x' }, home: '/h', exists })).toMatchObject({ auth: 'api-key' })
    expect(seen).toEqual([])
    expect(await detectGrokAuth({ hostEnv: {}, home: '/h', exists })).toMatchObject({ auth: 'login' })
    expect(seen).toEqual(['/h/.grok/auth.json'])
    expect(await detectGrokAuth({ hostEnv: { GROK_HOME: '/g' }, home: '/h', exists })).toEqual({ auth: 'none' })
  })
  it('reads a version from CLI output', () => {
    expect(parseGrokVersion('grok 0.2.99 (fake)\n')).toBe('0.2.99')
    expect(parseGrokVersion('nothing')).toBeUndefined()
  })
})
