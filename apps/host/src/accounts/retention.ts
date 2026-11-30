import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ACCOUNTS, DATA_PERMISSIONS } from '@idx/protocol/config';

/**
 * IDX-1508: chat retention for an IDX-made Claude account folder. Claude Code deletes transcripts older than `cleanupPeriodDays`, read
 * from the folder it runs in (30 days when no file sets it). Every IDX-made folder links `projects` to the person's own store, so a
 * folder without the person's value deletes the person's chats at 30 days. Rules, all tested:
 *  - the person's own settings file is only ever read;
 *  - a folder with NO settings file gets a new one holding the person's value (or `safeDays`), written with `wx` (never over a file);
 *  - a file the app wrote itself (that new file, or Share my setup's copy) is raised to that value when shorter;
 *  - a file the person (or the CLI) wrote is never changed here: a shorter value is reported (`short`), and only a Repair that asks
 *    first changes it, after moving the old file aside.
 */

const R = ACCOUNTS.claudeRetention;
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const lst = (p: string) => lstat(p).catch(() => undefined);
const readText = (p: string): Promise<string | undefined> => readFile(p, 'utf8').then((t) => t, () => undefined);

/** The whole-number value of the key in a settings object, when valid for the CLI (minimum 1); undefined = not set (or invalid). */
export function daysOf(json: unknown): number | undefined {
  if (!isObj(json)) return undefined;
  const v = json[R.key];
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined;
}

const parse = (text: string | undefined): Json | undefined => {
  if (text === undefined) return undefined;
  try { const j = JSON.parse(text) as unknown; return isObj(j) ? j : undefined; } catch { return undefined; }
};

/** The person's own value (their main Claude folder's settings file), undefined when they set none or the file cannot be read. */
export async function yourDays(sourceRoot: string): Promise<number | undefined> {
  return daysOf(parse(await readText(join(sourceRoot, R.file))));
}

/** The text the app writes into a new file. */
const newText = (days: number): string => `${JSON.stringify({ [R.key]: days }, null, 2)}\n`;

async function readRetentionMarker(folder: string): Promise<string | undefined> {
  const j = parse(await readText(join(folder, R.marker)));
  return j && typeof j.text === 'string' ? j.text : undefined;
}

/** A settings file the app wrote only to carry the retention value, unchanged since (Share my setup may replace it with your settings). */
export async function isRetentionOnly(folder: string): Promise<boolean> {
  const file = join(folder, R.file);
  const st = await lst(file);
  if (!st || st.isSymbolicLink()) return false;
  const written = await readRetentionMarker(folder);
  return written !== undefined && (await readText(file)) === written;
}

/** Share my setup's own copy of your settings (`.idx-share.json` lists `settings`). */
async function isShareCopy(folder: string): Promise<boolean> {
  const j = parse(await readText(join(folder, '.idx-share.json')));
  return !!j && Array.isArray(j.copied) && j.copied.includes('settings');
}

export interface RetentionFacts {
  file: string;
  /** A settings file (or link) is there. */
  exists: boolean;
  /** It is a link (Share my setup linked your own file): it reads your value, nothing to do. */
  link: boolean;
  /** The app wrote this file (retention-only, or Share my setup's copy). */
  idxOwned: boolean;
  /** The file parses as a settings object. An unreadable file pauses the CLI's sweep (vendor docs), so it is never "short". */
  readable: boolean;
  /** Days the CLI keeps chats for this folder (its default when the file sets none). */
  days: number;
  /** Days your own setup keeps them (the CLI default when you set none). */
  yours: number;
  /** What the app writes: your value, or `safeDays` when you set none. */
  target: number;
}

/** Read only. Undefined for the person's own folder (nothing to compare). */
export async function inspectRetention(i: { folder: string; sourceRoot: string }): Promise<RetentionFacts | undefined> {
  if (resolve(i.folder) === resolve(i.sourceRoot)) return undefined;
  const file = join(i.folder, R.file);
  const mine = await yourDays(i.sourceRoot);
  const st = await lst(file);
  const json = st ? parse(await readText(file)) : undefined;
  const idxOwned = st !== undefined && !st.isSymbolicLink() && ((await isRetentionOnly(i.folder)) || (await isShareCopy(i.folder)));
  return {
    file, exists: st !== undefined, link: st?.isSymbolicLink() === true, idxOwned,
    readable: st === undefined || json !== undefined,
    days: daysOf(json) ?? R.cliDefaultDays,
    yours: mine ?? R.cliDefaultDays,
    target: mine ?? R.safeDays,
  };
}

/** Whether the folder keeps chats shorter than your own setup does (the Diagnose finding). A link reads your own file: never short. */
export const isShort = (f: RetentionFacts): boolean => !f.link && f.readable && f.days < f.yours;

async function writeAtomic(file: string, text: string, now: number, backupOld: boolean): Promise<void> {
  const tmp = `${file}.idx-tmp-${process.pid}-${now}`;
  await writeFile(tmp, text, { mode: DATA_PERMISSIONS.fileMode });
  if (backupOld) await rename(file, `${file}.idx-backup-${now}`).catch(async (e: unknown) => { await unlink(tmp).catch(() => undefined); throw e; });
  await rename(tmp, file);
}

const withDays = (json: Json, days: number): string => `${JSON.stringify({ ...json, [R.key]: days }, null, 2)}\n`;

export type RetentionAction = 'wrote' | 'raised' | 'ok' | 'short' | 'skipped';

/**
 * At account creation, migration, Repair and every launch (idempotent, two small reads when nothing is to do). Never writes a file the
 * person wrote and never the person's own folder.
 */
export async function ensureRetention(i: { folder: string; sourceRoot: string; now: number }): Promise<{ action: RetentionAction; facts?: RetentionFacts | undefined }> {
  const f = await inspectRetention(i);
  if (!f) return { action: 'skipped' };
  if (!f.exists) {
    const text = newText(f.target);
    const made = await writeFile(f.file, text, { mode: DATA_PERMISSIONS.fileMode, flag: 'wx' }).then(() => true, () => false);
    if (!made) return { action: 'skipped', facts: f }; // something appeared meanwhile: it is not ours, leave it
    await writeFile(join(i.folder, R.marker), JSON.stringify({ text, at: i.now }), { mode: DATA_PERMISSIONS.fileMode });
    return { action: 'wrote', facts: { ...f, exists: true, idxOwned: true, days: f.target } };
  }
  if (f.link || !f.readable) return { action: 'ok', facts: f };
  if (f.idxOwned && f.days < f.target) {
    const json = parse(await readText(f.file)) ?? {};
    const retentionOnly = await isRetentionOnly(i.folder);
    const text = withDays(json, f.target);
    await writeAtomic(f.file, text, i.now, false);
    if (retentionOnly) await writeFile(join(i.folder, R.marker), JSON.stringify({ text, at: i.now }), { mode: DATA_PERMISSIONS.fileMode });
    return { action: 'raised', facts: { ...f, days: f.target } };
  }
  return { action: isShort(f) ? 'short' : 'ok', facts: f };
}

/**
 * The Diagnose Repair (asked first in the window): a missing file is written as above; a file of the person's is moved aside to
 * `settings.json.idx-backup-<time>` and written again with only the retention key changed.
 */
export async function repairRetention(i: { folder: string; sourceRoot: string; now: number }): Promise<RetentionFacts | undefined> {
  const f = await inspectRetention(i);
  if (!f || f.link || !f.readable) return f;
  if (!f.exists || f.idxOwned) { await ensureRetention(i); return inspectRetention(i); }
  const json = parse(await readText(f.file)) ?? {};
  await writeAtomic(f.file, withDays(json, f.target), i.now, true);
  return inspectRetention(i);
}
