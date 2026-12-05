import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { FilesChangedEvent } from '@idx/protocol'

// IDX-512: fs.watch is wrapped so a test can make it fail with EMFILE after N handles, like a 256-handle GUI process does.
const gate = vi.hoisted(() => ({ failAfter: Number.POSITIVE_INFINITY, opened: 0, closed: 0 }))
vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>()
  return {
    ...real,
    watch: ((...args: Parameters<typeof real.watch>) => {
      if (gate.opened - gate.closed >= gate.failAfter) throw Object.assign(new Error('EMFILE: too many open files, watch'), { code: 'EMFILE' })
      const w = real.watch(...args)
      gate.opened++
      const close = w.close.bind(w)
      w.close = () => { gate.closed++; close() }
      return w
    }) as typeof real.watch,
  }
})
const { FilesWatcher } = await import('./files-watcher.js')

const tmpDirs: string[] = []
const mkTmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-watch512-')); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
let w: InstanceType<typeof FilesWatcher> | undefined
afterEach(async () => { await w?.closeAll(); gate.failAfter = Number.POSITIVE_INFINITY; gate.opened = 0; gate.closed = 0 })

const tree = (n: number): string => {
  const root = mkTmp()
  for (let i = 0; i < n; i++) mkdirSync(join(root, `d${String(i).padStart(3, '0')}`))
  return root
}
const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `d${String(i).padStart(3, '0')}`)

describe('FilesWatcher budget (IDX-512)', { timeout: 30_000 }, () => {
  it('watches the root level only until folders are opened: one handle, not one per folder', async () => {
    const root = tree(50)
    w = new FilesWatcher(() => {}, 20)
    expect(await w.set(root, true)).toMatchObject({ watching: true, watched: 1, fallback: null })
    expect(w.watchedCountForTests(root)).toBe(1)
  })

  it('watches exactly the open folders, adds and drops them as the view changes', () => {
    return (async () => {
      const root = tree(10)
      w = new FilesWatcher(() => {}, 20)
      await w.set(root, true, 'v1')
      expect(w.setDirs(root, 'v1', ['d001', 'd002'])).toMatchObject({ watched: 3, fallback: null })
      expect(w.setDirs(root, 'v1', ['d002'])).toMatchObject({ watched: 2 })
      expect(w.setDirs(root, 'v1', [])).toMatchObject({ watched: 1 })
    })()
  })

  it('unions the open folders of several views and drops a view with its owner release', async () => {
    const root = tree(10)
    w = new FilesWatcher(() => {}, 20)
    await w.set(root, true, 'a'); await w.set(root, true, 'b')
    w.setDirs(root, 'a', ['d001']); w.setDirs(root, 'b', ['d001', 'd002'])
    expect(w.watchedCountForTests(root)).toBe(3)
    await w.set(root, false, 'b')
    expect(w.watchedCountForTests(root)).toBe(2)
  })

  it('never exceeds the budget; the rest fall back, once', async () => {
    const root = tree(60)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m), { budget: 10 })
    await w.set(root, true, 'v')
    const st = w.setDirs(root, 'v', names(60))
    expect(st).toMatchObject({ watched: 10, budget: 10, fallback: 'budget' })
    expect(w.watchedCountForTests(root)).toBe(10)
    w.setDirs(root, 'v', names(59)) // still over: nothing new said
    expect(events.filter((e) => e.fallback === 'budget')).toHaveLength(1)
    expect(logs).toHaveLength(1)
    expect(w.setDirs(root, 'v', names(3))).toMatchObject({ fallback: null }) // back under the budget
  })

  it('keeps the shallowest folders when over the budget', async () => {
    const root = mkTmp()
    mkdirSync(join(root, 'a', 'b', 'c'), { recursive: true }); mkdirSync(join(root, 'z'))
    w = new FilesWatcher(() => {}, 20, () => {}, { budget: 3 })
    await w.set(root, true, 'v')
    const st = w.setDirs(root, 'v', ['a/b/c', 'a/b', 'a', 'z'])
    expect(st).toMatchObject({ watched: 3, fallback: 'budget' }) // budget 3 = root + 'a' + 'z' (a/b and a/b/c are deeper)
  })

  it('on the first EMFILE: closes the folder watchers, switches to the fallback, tells the panel once and logs ONE line', async () => {
    const root = tree(100)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m), { budget: 1000 })
    gate.failAfter = 8 // the process runs out of handles after 8
    await w.set(root, true, 'v')
    const st = w.setDirs(root, 'v', names(100))
    expect(st.fallback).toBe('emfile')
    expect(w.watchedCountForTests(root)).toBe(1) // only the root level is kept, so the host has handles for terminals again
    expect(gate.opened - gate.closed).toBe(1)
    // A second and third request while exhausted: no more events, no more lines, no further watch() attempts.
    w.setDirs(root, 'v', names(100)); w.setDirs(root, 'v', names(90))
    expect(events.filter((e) => e.fallback === 'emfile')).toHaveLength(1)
    expect(events.filter((e) => e.error !== undefined)).toHaveLength(0)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatch(/out of file handles/)
  })

  it('an EMFILE error event from a live watcher does the same, and a burst of them logs once', async () => {
    const root = tree(5)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    let now = 0
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m), { now: () => now })
    await w.set(root, true, 'v'); w.setDirs(root, 'v', ['d001', 'd002'])
    const emfile = Object.assign(new Error('EMFILE: too many open files, watch'), { code: 'EMFILE' })
    for (let i = 0; i < 687; i++) { now += 85; w.injectErrorForTests(root, emfile) } // the real log: 687 warnings, one every ~85 ms
    expect(logs).toHaveLength(1)
    expect(events.filter((e) => e.fallback === 'emfile')).toHaveLength(1)
    expect(w.watchedCountForTests(root)).toBe(1)
  })

  it('other watcher errors are rate-limited too, and the next line says how many were held back', async () => {
    const root = tree(2)
    const events: FilesChangedEvent[] = []; const logs: string[] = []
    let now = 0
    w = new FilesWatcher((e) => events.push(e), 20, (m) => logs.push(m), { now: () => now, logMinIntervalMs: 60_000 })
    await w.set(root, true)
    const err = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    for (let i = 0; i < 100; i++) { now += 100; w.injectErrorForTests(root, err) }
    expect(logs).toHaveLength(1); expect(events.filter((e) => e.error !== undefined)).toHaveLength(1)
    now += 60_000; w.injectErrorForTests(root, err)
    expect(logs).toHaveLength(2); expect(logs[1]).toMatch(/99 similar warning/)
  })

  it('a change inside an open folder is reported with its project-relative path; a closed folder is silent', async () => {
    const root = tree(3)
    const events: FilesChangedEvent[] = []
    const fakes = new Map<string, EventEmitter>()
    const watch = ((p: string) => { const f = Object.assign(new EventEmitter(), { close: () => {} }); fakes.set(String(p), f); return f }) as unknown as typeof import('node:fs').watch
    w = new FilesWatcher((e) => events.push(e), 20, undefined, { watch })
    await w.set(root, true, 'v'); w.setDirs(root, 'v', ['d001'])
    writeFileSync(join(root, 'd001', 'f0.txt'), 'x'); writeFileSync(join(root, 'd002', 'g0.txt'), 'x')
    expect(fakes.has(join(root, 'd002'))).toBe(false) // a closed folder has no watcher at all
    fakes.get(join(root, 'd001'))!.emit('change', 'rename', 'f0.txt')
    await vi.waitFor(() => expect(events.flatMap((e) => e.changes).some((c) => c.path === 'd001/f0.txt')).toBe(true), { timeout: 10_000 })
    expect(events.flatMap((e) => e.changes).some((c) => c.path.startsWith('d002/'))).toBe(false)
  }, 30_000)
})
