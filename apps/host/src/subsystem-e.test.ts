import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { registerSubsystemE, type RpcRegistrar, type SubsystemE } from './subsystem-e.js'

class FakeRpc implements RpcRegistrar {
  handlers = new Map<string, (p: unknown) => Promise<unknown>>()
  emitted: Array<[string, unknown]> = []
  handle(m: string, h: (p: unknown) => Promise<unknown>): void { this.handlers.set(m, h) }
  emit(e: string, p: unknown): void { this.emitted.push([e, p]) }
  call(m: string, p: unknown): Promise<unknown> { const h = this.handlers.get(m); if (!h) throw new Error(m); return h(p) }
}

let sub: SubsystemE | undefined
afterEach(async () => { await sub?.dispose(); FakePty.reset() })
const profilesPath = () => join(mkdtempSync(join(tmpdir(), 'idx-h-')), 'p.json')

describe('registerSubsystemE', () => {
  it('registers every spec §5 method for this subsystem', () => {
    const rpc = new FakeRpc()
    sub = registerSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: profilesPath() })
    expect([...rpc.handlers.keys()].sort()).toEqual([
      'files.read', 'files.reveal', 'files.tree', 'files.watch', 'profile.list',
      'terminal.close', 'terminal.open', 'terminal.resize', 'terminal.write',
    ])
  })
  it('terminal round trip emits terminal.data', async () => {
    const rpc = new FakeRpc(); const dir = mkdtempSync(join(tmpdir(), 'idx-h-'))
    sub = registerSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(dir, 'p.json') })
    const r = await rpc.call('terminal.open', { terminalId: 't1', projectId: 'p', cwd: dir, cols: 100, rows: 30 }) as { terminalId: string }
    expect(r.terminalId).toBe('t1')
    await rpc.call('terminal.write', { terminalId: 't1', data: 'ls\r' })
    expect(FakePty.spawned[0]?.written).toEqual(['ls\r'])
    await rpc.call('terminal.resize', { terminalId: 't1', cols: 90, rows: 20 })
    expect(FakePty.spawned[0]?.sizes).toEqual([[90, 20]])
    FakePty.spawned[0]?.emitData('out')
    await vi.waitFor(() => expect(rpc.emitted).toContainEqual(['terminal.data', { terminalId: 't1', offset: 0, data: 'out' }]))
  })
  it('provides the gemini driver factory for the host DriverRegistry', () => {
    const rpc = new FakeRpc()
    sub = registerSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: profilesPath() })
    expect(Object.keys(sub.drivers)).toEqual(['gemini'])
    expect(sub.drivers.gemini?.('s9').kind).toBe('gemini')
  })
  it('validates params', async () => {
    const rpc = new FakeRpc()
    sub = registerSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: profilesPath() })
    await expect(rpc.call('terminal.resize', { terminalId: 't1', cols: 0, rows: 1 })).rejects.toThrow()
  })
  it('files.tree, files.read and profile.list work end to end', async () => {
    const rpc = new FakeRpc(); const dir = mkdtempSync(join(tmpdir(), 'idx-h-')); writeFileSync(join(dir, 'a.txt'), 'hi')
    sub = registerSubsystemE({ rpc, pauseChatForHandoff: vi.fn(), spawn: FakePty.spawn, profilesPath: join(dir, 'p.json') })
    expect(await rpc.call('files.tree', { root: dir })).toMatchObject({ entries: [{ path: 'a.txt' }] })
    expect(await rpc.call('files.read', { root: dir, path: 'a.txt' })).toMatchObject({ content: 'hi' })
    expect(((await rpc.call('profile.list', {})) as { profiles: Array<{ id: string }> }).profiles.map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini'])
  })
})
