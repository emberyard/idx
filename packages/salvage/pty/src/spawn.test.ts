import { describe, expect, it } from 'vitest'
import { nodePtySpawn, type PtyLike } from './spawn.js'

function run(args: string[], cols = 80, rows = 24, before?: (p: PtyLike) => void): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    const p = nodePtySpawn({ file: '/bin/sh', args, cwd: process.cwd(), cols, rows, env: { PATH: '/usr/bin:/bin' } })
    let out = ''
    p.onData((d) => { out += d })
    p.onExit((e) => resolve({ out, code: e.exitCode }))
    before?.(p)
  })
}

describe('nodePtySpawn (real PTY)', () => {
  it('streams output and reports the exit code', async () => {
    const r = await run(['-c', 'printf idx-ok; exit 3'])
    expect(r.out).toContain('idx-ok')
    expect(r.code).toBe(3)
  })
  it('is born at the requested size, not 80x24 (Yantra Bug #7)', async () => {
    expect((await run(['-c', 'stty size'], 200, 50)).out).toContain('50 200')
  })
  it('the child sees every resize (Yantra root-cause bug)', async () => {
    const r = await run(['-c', 'sleep 0.3; stty size'], 80, 24, (p) => p.resize(132, 41))
    expect(r.out).toContain('41 132')
  })
})
