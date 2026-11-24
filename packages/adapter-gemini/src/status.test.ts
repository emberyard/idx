import { describe, expect, it } from 'vitest'
import { GEMINI_STATUS_MARKERS } from '@idx/protocol/config'
import { AGY_PATTERNS, agyBackend, compilePatterns, GEMINI_CLI_PATTERNS, GENERIC_PATTERNS, geminiCliBackend } from './backends.js'
import { GeminiStatusTracker } from './status.js'

const g = () => new GeminiStatusTracker(GEMINI_CLI_PATTERNS, 1500, 2048)

describe('GeminiStatusTracker (gemini CLI patterns)', () => {
  it('Enter starts a turn; spinner keeps it working; quiet + prompt ends it as done', () => {
    const t = g()
    expect(t.onInput('hello')).toBeNull()
    expect(t.onInput('\r')).toBe('working')
    expect(t.onOutput('\x1b[2m⠋ Thinking (esc to cancel, 3s)\x1b[0m', 1000)).toBeNull()
    expect(t.tick(2000)).toBeNull()
    expect(t.onOutput('Answer.\n> Type your message or @path/to/file', 2100)).toBeNull()
    expect(t.tick(3700)).toBe('done')
  })
  it('a confirmation box is needs_you; any key resumes working', () => {
    const t = g(); t.onInput('\r')
    expect(t.onOutput('Allow execution of: rm x?', 10)).toBe('needs_you')
    expect(t.tick(99_999)).toBeNull()
    expect(t.onInput('1')).toBe('working')
    expect(t.onOutput('esc to cancel', 20)).toBeNull()
  })
  it('matches strings split across chunks', () => {
    const t = g(); t.onInput('\r')
    t.onOutput('Waiting for user ', 1)
    expect(t.onOutput('confirmation', 2)).toBe('needs_you')
  })
  it('exit 0 is done, non-zero is error', () => {
    expect(g().onExit(0)).toBe('done')
    expect(g().onExit(2)).toBe('error')
  })
})

describe('GeminiStatusTracker (generic / agy)', () => {
  it('uses quiet time only', () => {
    const t = new GeminiStatusTracker(GENERIC_PATTERNS, 1500, 2048)
    t.onInput('\r'); t.onOutput('streaming', 100)
    expect(t.tick(1000)).toBeNull()
    expect(t.tick(1700)).toBe('done')
  })
})

describe('GeminiStatusTracker (agy patterns, strings from the agy 1.3.3 binary)', () => {
  const a = () => new GeminiStatusTracker(AGY_PATTERNS, 1500, 2048)
  it('the spinner line marks working; quiet time ends the turn as done', () => {
    const t = a()
    t.onInput('\r')
    expect(t.onOutput('\x1b[36m⠙\x1b[0m Thinking... (esc to cancel)', 100)).toBeNull()
    expect(t.tick(1000)).toBeNull()
    t.onOutput('Here is the plan.', 1200)
    expect(t.tick(2800)).toBe('done')
  })
  it('a spinner seen before Enter (e.g. a scheduled run) still flips to working', () => {
    const t = a()
    expect(t.onOutput('Press esc to interrupt generation.', 5)).toBe('working')
  })
  it('a working marker split across chunks still matches the window', () => {
    const t = a()
    expect(t.onOutput('Press esc to inter', 1)).toBeNull()
    expect(t.onOutput('rupt generation.', 2)).toBe('working')
  })
  it.each([
    'Run this command?\n  ls -la\n> Yes, allow tool call\n  No, cancel',
    'Allow creation of this file?\n src/a.ts\n Yes, allow creation\n No, deny creation',
    'Allow access to this URL?\nReason: outside workspace',
    'Do you want to proceed?\n Yes, accept this change\n No, reject this change',
    'Allow sandbox bypass for command execution?',
  ])('approval prompt is needs_you: %s', (screen) => {
    const t = a(); t.onInput('\r')
    expect(t.onOutput(`\x1b[1m${screen}\x1b[0m`, 10)).toBe('needs_you')
    expect(t.tick(99_999)).toBeNull()
    expect(t.onInput('y')).toBe('working')
  })
  it('ordinary output is not mistaken for a prompt', () => {
    const t = a(); t.onInput('\r')
    expect(t.onOutput('I ran the tests; all 12 passed.', 10)).toBeNull()
  })
})

describe('status markers come from config', () => {
  it('backends compile the config lists (case-insensitive) and agy no longer runs on quiet time alone', () => {
    expect(geminiCliBackend.prompts.needsYou.map((r) => r.source)).toEqual([...GEMINI_STATUS_MARKERS.gemini.needsYou])
    // IDX-275: agy is terminal-only and passive: no screen text is matched for it (status = alive / bell / exited).
    expect(agyBackend.prompts).toEqual({ needsYou: [], working: [], idlePrompt: [] })
    expect(compilePatterns({ needsYou: ['a\\?'], working: [], idlePrompt: [] }).needsYou[0]?.test('A?')).toBe(true)
  })
})
