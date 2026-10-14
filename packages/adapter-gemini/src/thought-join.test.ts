import { describe, expect, it } from 'vitest'
import { thoughtSeparator } from './thought-join.js'

describe('thoughtSeparator (IDX-154)', () => {
  it('puts a paragraph break before a chunk that opens with a heading', () => {
    expect(thoughtSeparator('I read the general summary.', '**Assessing Core Competencies**')).toBe('\n\n')
    expect(thoughtSeparator('line\n', '**H**')).toBe('\n')
    expect(thoughtSeparator('para\n\n', '**H**')).toBe('')
  })
  it('leaves everything else alone', () => {
    expect(thoughtSeparator('', '**H**')).toBe('')
    expect(thoughtSeparator('abc', 'def')).toBe('')
    expect(thoughtSeparator('**Open head', '**')).toBe('') // closes a bold span from the previous token
  })
})
