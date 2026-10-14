import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { TRUST } from '@idx/protocol/config';

export type FullDiskState = 'granted' | 'denied' | 'unknown';

/**
 * IDX-170: whether this process has Full Disk Access, without a prompt: Full Disk Access is never prompted for, listing a
 * folder only it can read just fails with EPERM. `unknown` off macOS or when the probe folder is missing. The sandbox
 * flavour of this process (IDX and its child CLIs share the answer) is what the guide describes.
 */
export function fullDiskAccess(opts: { platform?: string | undefined; home?: string | undefined; list?: ((dir: string) => unknown) | undefined } = {}): FullDiskState {
  if ((opts.platform ?? process.platform) !== 'darwin') return 'unknown';
  try {
    (opts.list ?? readdirSync)(join(opts.home ?? homedir(), ...TRUST.fullDiskProbe));
    return 'granted';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'EPERM' || code === 'EACCES' ? 'denied' : 'unknown';
  }
}
