import { describe, expect, it } from 'vitest'
import { aggregateChanges, classifyGeminiError, fileChanges, geminiToolName, lineDelta, permissionOutcome, presentTool, toolOutput, ACP_MODE } from './acp-map.js'

const OPTIONS = [
  { optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' as const },
  { optionId: 'proceed_always_and_save', name: 'Allow always', kind: 'allow_always' as const },
  { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' as const },
  { optionId: 'cancel', name: 'Reject', kind: 'reject_once' as const },
]

describe('ACP → IDX mapping', () => {
  it('names gemini tools like Claude so the chat shows the right icon and summary', () => {
    expect(geminiToolName('run_shell_command__run_shell_command_1791841438551_0')).toBe('run_shell_command')
    expect(presentTool({ toolCallId: 'run_shell_command__x_0', title: 'echo hi', kind: 'execute' })).toMatchObject({ name: 'Bash', input: { command: 'echo hi' } })
    expect(presentTool({ toolCallId: 'write_file__x_0', title: 'Writing to a.txt', kind: 'edit', content: [{ type: 'diff', path: '/p/a.txt', oldText: '', newText: 'x\n' }] }))
      .toMatchObject({ name: 'Write', input: { file_path: '/p/a.txt', content: 'x\n' } })
    expect(presentTool({ toolCallId: 'replace__x_0', kind: 'edit', content: [{ type: 'diff', path: '/p/a', oldText: 'a', newText: 'b' }] }))
      .toMatchObject({ name: 'Edit', input: { old_string: 'a', new_string: 'b' } })
    expect(presentTool({ toolCallId: 'mystery__1', title: 'Doing it' })).toMatchObject({ name: 'mystery', input: { title: 'Doing it' } })
  })

  it('counts changed lines and merges per path', () => {
    expect(lineDelta('', 'a\nb\n')).toEqual({ add: 2, del: 0 })
    expect(lineDelta('a\nb\nc', 'a\nB\nc')).toEqual({ add: 1, del: 1 })
    expect(fileChanges({ toolCallId: 't', content: [{ type: 'diff', path: '/p/src/x.ts', oldText: 'a', newText: 'a\nb' }] }, '/p')).toEqual([{ path: '/p/src/x.ts', add: 1, del: 0 }])
    expect(aggregateChanges([{ path: 'a', add: 1, del: 0 }, { path: 'a', add: 2, del: 1 }])).toEqual([{ path: 'a', add: 3, del: 1 }])
    expect(toolOutput([{ type: 'content', content: { type: 'text', text: 'ok' } }, { type: 'diff', path: 'f', newText: 'x' }])).toBe('ok\nf: +1 −0')
  })

  it('maps decisions onto the offered options (always is answered once; IDX keeps the rule)', () => {
    expect(permissionOutcome(OPTIONS, { decision: 'allow' })).toEqual({ outcome: 'selected', optionId: 'proceed_once' })
    // IDX remembers "always" itself; gemini's proceed_always fails in untrusted folders.
    expect(permissionOutcome(OPTIONS, { decision: 'always' })).toEqual({ outcome: 'selected', optionId: 'proceed_once' })
    expect(permissionOutcome(OPTIONS, { decision: 'deny' })).toEqual({ outcome: 'selected', optionId: 'cancel' })
    expect(permissionOutcome([OPTIONS[2]!], { decision: 'deny' })).toEqual({ outcome: 'cancelled' })
  })

  it('maps every IDX mode to a gemini mode, never a more permissive one', () => {
    expect(ACP_MODE.plan.modeId).toBe('plan')
    expect(ACP_MODE.bypass.modeId).toBe('yolo')
    expect(ACP_MODE.auto).toMatchObject({ modeId: 'autoEdit' })
    expect(ACP_MODE['dont-ask']).toMatchObject({ modeId: 'default' })
  })

  it('recognises the real auth, quota and network failures', () => {
    // Both strings recorded from gemini 0.63.0 (no key; 429 after its retries).
    expect(classifyGeminiError('Gemini API key is missing or not configured.', -32000)).toBe('not_signed_in')
    expect(classifyGeminiError('Resource has been exhausted (e.g. check quota).', 429)).toBe('quota')
    expect(classifyGeminiError('request to https://x failed, reason: getaddrinfo ENOTFOUND generativelanguage.googleapis.com')).toBe('network')
    expect(classifyGeminiError('Something else')).toBeUndefined()
  })
})
