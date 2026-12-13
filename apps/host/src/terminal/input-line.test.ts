import { describe, expect, it } from 'vitest'
import { emptyLine, lineOpen, trackInputLine } from './input-line.js'

const run = (...chunks: string[]) => lineOpen(chunks.reduce(trackInputLine, emptyLine()))

describe('IDX-1675 the open input line', () => {
  it('typing opens it; Enter, Ctrl-C and Ctrl-U close it', () => {
    expect(run('!rm')).toBe(true)
    expect(run('!rm', '\r')).toBe(false)
    expect(run('!rm', '\x03')).toBe(false)
    expect(run('/he', '\x15')).toBe(false)
  })
  it('Backspace back to empty closes it only while every key was plain typing', () => {
    expect(run('ab', '\x7f', '\x7f')).toBe(false)
    expect(run('ab', '\x1b[D', '\x7f', '\x7f')).toBe(true) // the cursor moved: the count cannot be trusted
    expect(run('ab', '\x17')).toBe(true) // Ctrl-W: unknown effect
  })
  it('history recall counts as open; focus reports and paste markers do not change it', () => {
    expect(run('\x1b[A')).toBe(true)
    expect(run('\x1b[I', '\x1b[O')).toBe(false)
    expect(run('\x1b[200~hello\x1b[201~')).toBe(true)
  })
})
