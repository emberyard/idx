import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECRETS } from '@idx/protocol/config';

/**
 * IDX_INSECURE_SECRETS=1 only (tests, CLI without the desktop): the raw data key in a 0600 file next to idx.db.
 * Anyone who can read the data folder can read the secrets, which is why the app never uses it.
 */
export function loadInsecureKey(root: string): Buffer {
  const file = join(root, SECRETS.insecureKeyFile);
  if (existsSync(file)) {
    const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
    if (key.length !== SECRETS.keyBytes) throw new Error(`${file} is not a ${SECRETS.keyBytes}-byte base64 key`);
    return key;
  }
  const key = randomBytes(SECRETS.keyBytes);
  writeFileSync(file, key.toString('base64'), { mode: SECRETS.fileMode, flag: 'wx' });
  return key;
}
