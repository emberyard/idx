import { describe, expect, it, vi } from 'vitest'
import { revealPath } from './reveal.js'

describe('revealPath', () => {
  it('reveals in Finder with open -R', async () => {
    const exec = vi.fn(async () => {})
    await revealPath({ path: '/p/a.ts', app: 'finder' }, exec)
    expect(exec).toHaveBeenCalledWith('open', ['-R', '/p/a.ts'])
  })
  it('opens in Cursor with open -a', async () => {
    const exec = vi.fn(async () => {})
    await revealPath({ path: '/p', app: 'cursor' }, exec)
    expect(exec).toHaveBeenCalledWith('open', ['-a', 'Cursor', '/p'])
  })
  it('rejects relative paths', async () => {
    await expect(revealPath({ path: 'a.ts', app: 'finder' }, vi.fn())).rejects.toThrow(/absolute/)
  })
})
