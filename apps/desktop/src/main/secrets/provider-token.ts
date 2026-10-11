import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { writeFileSync, renameSync } from 'node:fs';
import { SECRETS } from '@idx/protocol/config';

/**
 * IDX-34: a new random provider token for each host spawn. Main writes it to the host's stdin (never its env) and keeps it
 * in an owner-only file (`SECRETS.providerTokenFile`) so a desktop that adopts this host after a crash can still
 * provide. Windows never get it: they only receive host.json's token. Never logged.
 */
export function issueProviderToken(file: string): string {
  const token = randomBytes(SECRETS.providerTokenBytes).toString('hex');
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, token, { mode: SECRETS.fileMode });
  renameSync(tmp, file);
  return token;
}

export async function readProviderToken(file: string): Promise<string | null> {
  try {
    const t = (await readFile(file, 'utf8')).trim();
    return t === '' ? null : t;
  } catch {
    return null;
  }
}

