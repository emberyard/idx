import { describe, expect, it } from 'vitest'
import { ScrollbackBuffer } from './scrollback.js'

describe('ScrollbackBuffer', () => {
  it('replays raw output byte-for-byte, ANSI included', () => {
    const b = new ScrollbackBuffer(10)
    b.append('\x1b[32mgreen\x1b[0m\r\nnext ')
    b.append('line')
    expect(b.snapshot()).toBe('\x1b[32mgreen\x1b[0m\r\nnext line')
  })
  it('keeps only the last maxLines complete lines plus the partial line', () => {
    const b = new ScrollbackBuffer(3)
    b.append('1\n2\n3\n4\n5\npartial')
    expect(b.snapshot()).toBe('3\n4\n5\npartial')
    expect(b.lineCount).toBe(4)
  })
  it('handles lines split across chunks', () => {
    const b = new ScrollbackBuffer(2)
    b.append('ab'); b.append('c\nde'); b.append('f\n')
    expect(b.snapshot()).toBe('abc\ndef\n')
  })
  it('caps a runaway partial line', () => {
    const b = new ScrollbackBuffer(2, 5)
    b.append('abcdefgh')
    expect(b.snapshot()).toBe('abcdefgh')
    b.append('\nx\ny\n')
    expect(b.snapshot()).toBe('x\ny\n')
  })
  it('clear empties it', () => {
    const b = new ScrollbackBuffer(2); b.append('a\n'); b.clear()
    expect(b.snapshot()).toBe('')
  })
})

describe('IDX-316 setMaxLines', () => {
  it('a smaller limit drops the oldest lines at once; a bigger one keeps more from then on', () => {
    const b = new ScrollbackBuffer(5)
    b.append('1\n2\n3\n4\n5\n')
    b.setMaxLines(2)
    expect(b.snapshot()).toBe('4\n5\n')
    b.setMaxLines(4)
    b.append('6\n7\n8\n')
    expect(b.snapshot()).toBe('5\n6\n7\n8\n')
  })
})
