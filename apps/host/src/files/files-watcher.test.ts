import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FilesChangedEvent } from '@idx/protocol'
import { FilesWatcher } from './files-watcher.js'

let w: FilesWatcher | undefined
afterEach(async () => { await w?.closeAll() })

describe('FilesWatcher', () => {
  it('emits batched relative changes and skips ignored paths', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-')); mkdirSync(join(root, 'node_modules'))
    const events: FilesChangedEvent[] = []
    w = new FilesWatcher((e) => events.push(e), 20)
    expect(await w.set(root, true)).toEqual({ watching: true })
    writeFileSync(join(root, 'node_modules', 'y.js'), 'x')
    writeFileSync(join(root, 'new.txt'), 'x')
    await vi.waitFor(() => expect(events.flatMap((e) => e.changes)).toContainEqual({ type: 'add', path: 'new.txt' }), { timeout: 10_000 })
    expect(events.every((e) => e.root === root)).toBe(true)
    expect(events.flatMap((e) => e.changes).some((c) => c.path.startsWith('node_modules'))).toBe(false)
  }, 15_000)
  it('is refcounted per root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-'))
    w = new FilesWatcher(() => {}, 20)
    await w.set(root, true); await w.set(root, true)
    expect(await w.set(root, false)).toEqual({ watching: true })
    expect(await w.set(root, false)).toEqual({ watching: false })
  })
})
