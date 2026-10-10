import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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
    // A write right after 'ready' can be dropped by macOS fs.watch (see files-watcher.ts), so keep creating
    // fresh files until one is reported; the assertion is about relative paths and ignore rules, not startup latency.
    let n = 0
    const poke = setInterval(() => {
      writeFileSync(join(root, 'node_modules', `y${n}.js`), 'x')
      writeFileSync(join(root, `new${n}.txt`), 'x')
      n++
    }, 200)
    try {
      await vi.waitFor(() => expect(events.flatMap((e) => e.changes).some((c) => c.type === 'add' && /^new\d+\.txt$/.test(c.path))).toBe(true), { timeout: 10_000 })
    } finally { clearInterval(poke) }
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

describe('FilesWatcher errors', () => {
  it('an unreadable subfolder never throws out of the host; watching continues and errors are surfaced', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-eacces-'))
    mkdirSync(join(root, 'locked')); writeFileSync(join(root, 'locked', 'f'), 'x'); chmodSync(join(root, 'locked'), 0o000)
    const uncaught: unknown[] = []
    const onUncaught = (e: unknown): void => { uncaught.push(e) }
    process.on('uncaughtException', onUncaught)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    try {
      w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m))
      expect(await w.set(root, true)).toEqual({ watching: true })
      let n = 0
      const poke = setInterval(() => { writeFileSync(join(root, `a${n++}.txt`), 'x') }, 200)
      try {
        await vi.waitFor(() => expect(events.flatMap((e) => e.changes).some((c) => c.type === 'add')).toBe(true), { timeout: 10_000 })
      } finally { clearInterval(poke) }
      expect(uncaught).toEqual([])
      for (const e of events.filter((x) => x.error !== undefined)) expect(e).toMatchObject({ root, changes: [] })
      expect(logs.length).toBe(events.filter((x) => x.error !== undefined).length)
    } finally {
      process.off('uncaughtException', onUncaught)
      chmodSync(join(root, 'locked'), 0o755)
    }
  }, 15_000)

  it('forwards a chokidar error event as files.changed { error }', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-watch-err-'))
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m))
    await w.set(root, true)
    w.injectErrorForTests(root, Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' }))
    expect(events).toEqual([{ root, changes: [], error: 'EACCES: permission denied, scandir' }])
    expect(logs).toEqual([`files watcher error under ${root}`])
  })
})
