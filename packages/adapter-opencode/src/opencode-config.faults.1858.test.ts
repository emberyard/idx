import { describe, expect, it } from 'vitest'
import { classifyOpenCodeError } from './opencode-config.js'

describe('IDX-1858: OpenCode error classes', () => {
  it('a disk quota from a tool is not a rate limit', () => {
    expect(classifyOpenCodeError('write failed: disk quota exceeded')).toBeUndefined()
  })
  it('the real provider failures still are', () => {
    expect(classifyOpenCodeError('Internal error: Payment Required: Insufficient USD or Diem balance to complete request.')).toBe('rate_limit')
    expect(classifyOpenCodeError('429 Too Many Requests')).toBe('rate_limit')
    expect(classifyOpenCodeError('API quota exceeded for this key')).toBe('rate_limit')
  })
})
