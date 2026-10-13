import { describe, expect, it } from 'vitest'
import { createTtyProbe } from './tty-probe.js'

describe('tty probe foreground (IDX-53)', () => {
  const probeWith = (out: Record<string, string | Error>) => createTtyProbe(async (_file, args) => {
    const v = out[args.join(' ')]
    if (v instanceof Error || v === undefined) throw v ?? new Error('no such process')
    return v
  })
  it('names the foreground command while one runs, and nothing at the prompt', async () => {
    expect(await probeWith({ '-o tpgid=,pgid= -p 10': ' 10    10\n' }).foreground!(10)).toBeNull()
    expect(await probeWith({ '-o tpgid=,pgid= -p 10': ' 42 10\n', '-o comm= -p 42': '/usr/local/bin/npm\n' }).foreground!(10)).toBe('npm')
    // The group leader is already gone: still running, named generically.
    expect(await probeWith({ '-o tpgid=,pgid= -p 10': '42 10' }).foreground!(10)).toBe('a command')
  })
})
