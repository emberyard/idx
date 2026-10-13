import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { nodePtySpawn } from '@idx/salvage-pty'
import { createTtyProbe } from './tty-probe.js'

/** Opt-in (IDX_LIVE=1): IDX-69 probes against a real zsh on this Mac (cwd after `cd`; getpass state during `read -s`). */
describe.skipIf(process.env.IDX_LIVE !== '1')('live tty probe', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-probe-')))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('sees cd and a secret read, but not a normal prompt', async () => {
    const pty = nodePtySpawn({ file: '/bin/zsh', args: ['-f'], cwd: tmpdir(), cols: 80, rows: 24, env: { PATH: '/bin:/usr/bin', HOME: dir } })
    try {
      const probe = createTtyProbe()
      pty.write(`cd ${dir}\r`)
      await vi.waitFor(async () => expect(await probe.cwd(pty.pid)).toBe(dir), { timeout: 5000 })
      expect(await probe.secretInput(pty.pid)).toBe(false)
      pty.write('read -s "?Code: " x\r')
      await vi.waitFor(async () => expect(await probe.secretInput(pty.pid)).toBe(true), { timeout: 5000 })
      pty.write('abc\r')
      await vi.waitFor(async () => expect(await probe.secretInput(pty.pid)).toBe(false), { timeout: 5000 })
      // IDX-53: a running command is in the foreground; back at the prompt there is none.
      expect(await probe.foreground!(pty.pid)).toBeNull()
      pty.write('sleep 30\r')
      await vi.waitFor(async () => expect(await probe.foreground!(pty.pid)).toBe('sleep'), { timeout: 5000 })
      pty.write('\x03')
      await vi.waitFor(async () => expect(await probe.foreground!(pty.pid)).toBeNull(), { timeout: 5000 })
    } finally {
      pty.kill()
    }
  })
})
