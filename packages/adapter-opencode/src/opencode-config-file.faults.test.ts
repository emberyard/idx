import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const watchers: Array<EventEmitter & { close: () => void }> = []

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
  return {
    ...actual,
    writeFileSync: (p: import('node:fs').PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, enc?: import('node:fs').WriteFileOptions) => {
      const path = String(p)
      if (path.endsWith('.tmp')) throw new Error('disk full')
      actual.writeFileSync(p, 'TORN', enc)
      throw new Error('disk full')
    },
    watch: () => {
      const ee = new EventEmitter() as EventEmitter & { close: () => void }
      ee.close = () => { ee.emit('close') }
      watchers.push(ee)
      return ee
    },
  }
})

import { saveCustomProvider, watchOpenCodeConfig } from './opencode-config-file.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('OpenCode config faults', () => {
  it('a failed write leaves the previous file and no temp', async () => {
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'idx-oc-fault-'))
    dirs.push(dir)
    const file = join(dir, 'opencode.json')
    const before = '{"provider":{"keep":true}}\n'
    actual.writeFileSync(file, before)
    const r = saveCustomProvider(file, { id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:9/v1', modelId: 'coder' })
    expect(r.ok).toBe(false)
    expect(actual.readFileSync(file, 'utf8')).toBe(before)
    expect(actual.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('a watcher error re-arms and does not throw', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-oc-watch-'))
    dirs.push(dir)
    const stop = watchOpenCodeConfig(() => undefined, { XDG_CONFIG_HOME: dir })
    expect(watchers.length).toBeGreaterThan(0)
    expect(() => watchers[0]!.emit('error', new Error('gone'))).not.toThrow()
    expect(watchers.length).toBeGreaterThan(1)
    stop()
    expect(() => watchers.at(-1)!.emit('error', new Error('late'))).not.toThrow()
  })
})
