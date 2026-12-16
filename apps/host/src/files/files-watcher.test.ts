import { EventEmitter } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FSWatcher, watch as fsWatch } from 'node:fs'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { FilesChangedEvent } from '@idx/protocol'
import { FilesWatcher, WatchRootError } from './files-watcher.js'
import { isIgnored, loadIgnore } from './ignore.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

let w: FilesWatcher | undefined

/** A fake platform watch: tests emit the events themselves, so nothing waits on macOS FSEvents. */
class FakeWatcher extends EventEmitter { closed = false; close(): void { this.closed = true } }
function fakeWatch(): { watch: typeof fsWatch; byPath: Map<string, FakeWatcher> } {
  const byPath = new Map<string, FakeWatcher>()
  const watch = ((p: string) => { const f = new FakeWatcher(); byPath.set(String(p), f); return f as unknown as FSWatcher }) as unknown as typeof fsWatch
  return { watch, byPath }
}
afterEach(async () => { await w?.closeAll() })

describe('FilesWatcher', { timeout: 30_000 }, () => {
  it('emits batched relative changes, flags ignored paths and never reports hidden ones (ticket 1782)', async () => {
    const root = mkTmp('idx-watch-'); mkdirSync(join(root, 'node_modules'))
    const events: FilesChangedEvent[] = []
    const fw = fakeWatch()
    w = new FilesWatcher((e) => events.push(e), 20, undefined, { watch: fw.watch })
    expect(await w.set(root, true)).toMatchObject({ watching: true })
    writeFileSync(join(root, 'node_modules', 'y.js'), 'x')
    writeFileSync(join(root, 'new.txt'), 'x')
    const rootWatch = fw.byPath.get(root)!
    rootWatch.emit('change', 'rename', 'new.txt')
    rootWatch.emit('change', 'rename', 'node_modules')
    await vi.waitFor(() => expect(events.flatMap((e) => e.changes).some((c) => c.type === 'add' && c.path === 'new.txt')).toBe(true), { timeout: 10_000 })
    expect(events.every((e) => e.root === root)).toBe(true)
    // An ignored entry in a watched folder is reported, flagged, so the tree can draw it dimmed; its folder is not watched.
    expect(events.flatMap((e) => e.changes).find((c) => c.path === 'new.txt')?.ignored).toBeUndefined()
    expect(events.flatMap((e) => e.changes).filter((c) => c.path.startsWith('node_modules')).every((c) => c.ignored === true)).toBe(true)
    expect(events.flatMap((e) => e.changes).some((c) => c.path.startsWith('node_modules/'))).toBe(false)
    expect(w.watchedCountForTests(root)).toBe(1)
  }, 30_000)
  it('is refcounted per root', async () => {
    const root = mkTmp('idx-watch-')
    w = new FilesWatcher(() => {}, 20)
    await w.set(root, true); await w.set(root, true)
    expect(await w.set(root, false)).toMatchObject({ watching: true })
    expect(await w.set(root, false)).toMatchObject({ watching: false })
  })
})

describe('FilesWatcher errors', { timeout: 30_000 }, () => {
  it('an unreadable subfolder never throws out of the host; watching continues and errors are surfaced', async () => {
    const root = mkTmp('idx-watch-eacces-')
    mkdirSync(join(root, 'locked')); writeFileSync(join(root, 'locked', 'f'), 'x'); chmodSync(join(root, 'locked'), 0o000)
    const uncaught: unknown[] = []
    const onUncaught = (e: unknown): void => { uncaught.push(e) }
    process.on('uncaughtException', onUncaught)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    try {
      const fw = fakeWatch()
      w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m), { watch: fw.watch })
      expect(await w.set(root, true)).toMatchObject({ watching: true })
      const rootWatch = fw.byPath.get(root)!
      writeFileSync(join(root, 'a0.txt'), 'x')
      rootWatch.emit('change', 'rename', 'a0.txt')
      // The unreadable subfolder: its watcher errors; the host must not throw and the root keeps working.
      rootWatch.emit('error', Object.assign(new Error('EACCES: permission denied, watch'), { code: 'EACCES' }))
      await vi.waitFor(() => expect(events.flatMap((e) => e.changes).some((c) => c.type === 'add')).toBe(true), { timeout: 10_000 })
      expect(uncaught).toEqual([])
      for (const e of events.filter((x) => x.error !== undefined)) expect(e).toMatchObject({ root, changes: [] })
      expect(logs.length).toBe(events.filter((x) => x.error !== undefined).length)
    } finally {
      process.off('uncaughtException', onUncaught)
      chmodSync(join(root, 'locked'), 0o755)
    }
  }, 30_000)

  it('forwards a chokidar error event as files.changed { error }', async () => {
    const root = mkTmp('idx-watch-err-')
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m))
    await w.set(root, true)
    w.injectErrorForTests(root, Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' }))
    expect(events).toEqual([{ root, changes: [], error: 'EACCES: permission denied, scandir' }])
    expect(logs).toEqual([`files watcher error under ${root}`])
  })
})

describe('FilesWatcher hostile roots (verifier round 2 crash)', () => {
  it('rejects a missing, relative, non-directory or unreadable root instead of watching its parent', async () => {
    const base = mkTmp('idx-watch-roots-')
    const file = join(base, 'f.txt'); writeFileSync(file, 'x')
    const locked = join(base, 'locked'); mkdirSync(locked); chmodSync(locked, 0o000)
    w = new FilesWatcher(() => {}, 20)
    try {
      await expect(w.set(join(base, 'missing'), true)).rejects.toBeInstanceOf(WatchRootError)
      await expect(w.set('relative/dir', true)).rejects.toBeInstanceOf(WatchRootError)
      await expect(w.set(file, true)).rejects.toBeInstanceOf(WatchRootError)
      await expect(w.set(locked, true)).rejects.toBeInstanceOf(WatchRootError)
      expect(await w.set(base, true)).toMatchObject({ watching: true }) // nothing half-registered by the failures
    } finally {
      chmodSync(locked, 0o755)
      rmSync(base, { recursive: true, force: true })
    }
  })
  it('isIgnored treats paths outside the root as ignored instead of throwing', async () => {
    const ig = await loadIgnore(mkTmp('idx-ign-'))
    expect(isIgnored(ig, '..', true)).toBe(true)
    expect(isIgnored(ig, '../x', false)).toBe(true)
    expect(isIgnored(ig, '/abs', false)).toBe(true)
    expect(isIgnored(ig, 'src/a.ts', false)).toBe(false)
    expect(isIgnored(ig, 'node_modules', true)).toBe(true)
  })
})
