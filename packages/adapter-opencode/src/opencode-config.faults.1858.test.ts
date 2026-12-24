import { describe, expect, it } from 'vitest'
import { openCodeFailureText } from './opencode-config.js'

describe('IDX-1858: OpenCode error classes', () => {
  it('a disk quota from a tool is not a rate limit', () => {
    expect(openCodeFailureText('write failed: disk quota exceeded', 'opencode').cause).toBeUndefined()
  })
  it('the real provider failures still are', () => {
    expect(openCodeFailureText('Internal error: Payment Required: Insufficient USD or Diem balance to complete request.', 'opencode').cause).toBe('billing_error')
    expect(openCodeFailureText('429 Too Many Requests', 'opencode').cause).toBe('server_error')
    expect(openCodeFailureText('API quota exceeded for this key', 'opencode').cause).toBe('billing_error')
  })
})
