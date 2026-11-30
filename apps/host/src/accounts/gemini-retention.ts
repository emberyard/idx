import { readFile, rename, writeFile } from 'node:fs/promises';
import { DATA_PERMISSIONS } from '@idx/protocol/config';

/**
 * IDX-1508: Gemini CLI deletes saved sessions by `general.sessionRetention` (docs/cli/session-management.md, read 26 Nov 2026: enabled
 * by default, `maxAge` "30d"), read from the home it runs in. An app-made Gemini home links `.gemini/tmp` to your own store, so a home
 * whose settings do not carry your retention sweeps your chats at 30 days. With Share my setup the whole settings file is rebuilt from
 * yours (retention included); for the other homes this copies ONLY your `general.sessionRetention` into the account's own file, and only
 * when that file sets none itself. With no retention of yours, nothing is written (the account then keeps chats as long as you do).
 * Your own settings file is only read.
 */
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const read = async (p: string): Promise<Json | undefined> => {
  try { const j = JSON.parse(await readFile(p, 'utf8')) as unknown; return isObj(j) ? j : undefined; } catch { return undefined; }
};
const retentionOf = (j: Json | undefined): Json | undefined => {
  const g = j && isObj(j.general) ? j.general : undefined;
  return g && isObj(g.sessionRetention) ? g.sessionRetention : undefined;
};

/** Returns true when the account's file was changed. A file that cannot be parsed is left alone. */
export async function carryGeminiRetention(accountFile: string, yourFile: string, now: number): Promise<boolean> {
  const yours = retentionOf(await read(yourFile));
  if (!yours) return false;
  let cur: Json = {};
  try { const j = JSON.parse(await readFile(accountFile, 'utf8')) as unknown; if (!isObj(j)) return false; cur = j; } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false; // unreadable: never rewritten
  }
  if (retentionOf(cur)) return false; // the account set its own: kept
  const general = isObj(cur.general) ? cur.general : {};
  const tmp = `${accountFile}.idx-tmp-${process.pid}-${now}`;
  await writeFile(tmp, `${JSON.stringify({ ...cur, general: { ...general, sessionRetention: yours } }, null, 2)}\n`, { mode: DATA_PERMISSIONS.fileMode });
  await rename(tmp, accountFile);
  return true;
}
