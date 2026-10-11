import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { SECRETS } from '@idx/protocol/config';
import type { KeyFileIo } from './secret-key';

/** The wrapped data key file, owner-only. `create` never replaces an existing file (flag `wx`). */
export function keyFileIo(file: string): KeyFileIo {
  return {
    read: async () => {
      try { return await readFile(file); } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    create: (data) => writeFile(file, data, { mode: SECRETS.fileMode, flag: 'wx' }),
    replace: async (data) => {
      const tmp = `${file}.tmp`;
      await writeFile(tmp, data, { mode: SECRETS.fileMode });
      await rename(tmp, file);
    },
    remove: () => rm(file, { force: true }),
  };
}
