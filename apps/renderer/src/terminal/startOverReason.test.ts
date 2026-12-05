import { describe, expect, it } from 'vitest'
import { startOverReason } from './startOverReason.js'

describe('startOverReason (ticket 375)', () => {
  it('recognises the CLI refusing a chat, through colour codes', () => {
    expect(startOverReason('Error: Session ID 0473749d-1bea-40bc-9b7d-d879e7a540a3 is already in use.')).toBe('inUse')
    expect(startOverReason('\x1b[31mNo conversation found with session ID: 0473749d-1bea-40bc-9b7d-d879e7a540a3\x1b[0m')).toBe('noConversation')
  })
  it('ignores ordinary output', () => {
    expect(startOverReason('$ ls\nfile.txt\n[process exited with code 0]')).toBeNull()
  })
})

describe('startOverReason: another account (IDX-1667)', () => {
  it('recognises Claude\'s "belongs to another account" screen', () => {
    expect(startOverReason('\x1b[1mThis session belongs to another account\x1b[0m')).toBe('otherAccount')
  })
})
