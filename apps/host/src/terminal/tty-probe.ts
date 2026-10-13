import { execFile } from 'node:child_process'
import { sttyIsSecretInput } from '@idx/salvage-pty'
import { TERMINAL } from '@idx/protocol'
import type { TtyProbe } from './terminal-service.js'

type Run = (file: string, args: string[]) => Promise<string>

const run: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: TERMINAL.persistProbeTimeoutMs, encoding: 'utf8' }, (err, out) => (err ? reject(err) : resolve(out)))
})

/**
 * IDX-69, macOS: the shell's working directory (`lsof -d cwd`, so a tab reopens where the user had `cd`'d) and whether
 * its tty is reading a secret (`stty -a -f /dev/ttysNNN`: echo off in canonical mode is getpass / `read -s`, while vim
 * and other TUIs switch canonical mode off). Both are best-effort: a failure means "unknown", never a blocked save.
 */
export function createTtyProbe(exec: Run = run): TtyProbe {
  const ttys = new Map<number, string>()
  const tty = async (pid: number): Promise<string | null> => {
    const known = ttys.get(pid)
    if (known) return known
    const name = (await exec('/bin/ps', ['-o', 'tty=', '-p', String(pid)])).trim()
    const m = /^(?:tty)?(s?\d+)$/.exec(name)
    if (!m) return null
    const path = `/dev/tty${m[1]}`
    if (ttys.size > TERMINAL.persistMaxEntries) ttys.clear()
    ttys.set(pid, path)
    return path
  }
  return {
    async cwd(pid) {
      const out = await exec('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
      const line = out.split('\n').find((l) => l.startsWith('n/'))
      return line ? line.slice(1) : null
    },
    async foreground(pid) {
      // IDX-53: the tty's foreground process group differs from the shell's own while a command runs.
      const [tpgid, pgid] = (await exec('/bin/ps', ['-o', 'tpgid=,pgid=', '-p', String(pid)])).trim().split(/\s+/).map(Number)
      if (!tpgid || tpgid <= 0 || tpgid === pgid) return null
      const comm = (await exec('/bin/ps', ['-o', 'comm=', '-p', String(tpgid)]).catch(() => '')).trim()
      return comm ? (comm.split('/').at(-1) ?? comm).replace(/^-/, '') : 'a command'
    },
    async secretInput(pid) {
      const path = await tty(pid)
      if (!path) return false
      return sttyIsSecretInput(await exec('/bin/stty', ['-a', '-f', path]))
    },
  }
}
