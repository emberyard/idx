import { describe, expect, it } from 'vitest'
import { GEMINI_CLI_PATTERNS, GENERIC_PATTERNS } from './backends.js'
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
