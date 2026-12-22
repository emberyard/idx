import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import type { Db } from './database.js';
import { backupsDir } from './recovery-files.js';

/**
 * IDX-1001: shorten old, large tool outputs and permission inputs. Message rows stay. Text and thinking parts are
 * copied through unchanged. Nothing here runs unless the caller has already taken a backup.
 */

const R = DB_SAFETY.retention;

export interface TrimResult { messages: number; permissions: number }

function shortenParts(raw: string, minBytes: number): string | null {
  let parts: unknown;
  try { parts = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(parts)) return null;
  let changed = false;
  const next = parts.map((part) => {
    if (!part || typeof part !== 'object') return part;
    const p = part as { type?: string; output?: unknown; input?: unknown };
    if (p.type === 'tool_result' && (p as { isError?: boolean }).isError === true) return part;
    if (p.type === 'tool_result' && typeof p.output === 'string' && p.output.length >= minBytes) {
      changed = true;
      return { ...p, output: R.placeholder };
    }
    if (p.type === 'tool_use' && p.input !== undefined && JSON.stringify(p.input).length >= minBytes) {
      changed = true;
      return { ...p, input: { shortened: true, note: R.placeholder } };
    }
    return part;
  });
  return changed ? JSON.stringify(next) : null;
}

/** Shorten large tool outputs and permission inputs older than `ageMs`. Never deletes a row or any text part. */
export function trimLargeBlobs(db: Db, o: { now: number; ageMs?: number; minBytes?: number }): TrimResult {
  const ageMs = o.ageMs ?? R.ageMs;
  const minBytes = o.minBytes ?? R.minBytes;
  const cutoff = o.now - ageMs;
  let messages = 0;
  let permissions = 0;
  // The newest tool row in each chat stays whole (you may still be looking at it). Older large ones shorten.
  const msgRows = db.prepare(
    `SELECT id, parts FROM messages WHERE ts < ? AND length(parts) >= ? AND (parts LIKE '%"tool_result"%' OR parts LIKE '%"tool_use"%')
       AND id NOT IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY ts DESC, rowid DESC) AS n
           FROM messages WHERE parts LIKE '%"tool_result"%' OR parts LIKE '%"tool_use"%'
         ) WHERE n = 1
       )`,
  ).all(cutoff, minBytes) as Array<{ id: string; parts: string }>;
  const upd = db.prepare('UPDATE messages SET parts = ? WHERE id = ?');
  const permRows = db.prepare(
    `SELECT id, input FROM permissions WHERE ts < ? AND length(input) >= ? AND resolved_as IS NOT NULL`,
  ).all(cutoff, minBytes) as Array<{ id: string; input: string }>;
  const updPerm = db.prepare('UPDATE permissions SET input = ? WHERE id = ?');
  db.transaction(() => {
    for (const row of msgRows) {
      const next = shortenParts(row.parts, minBytes);
      if (next === null) continue;
      upd.run(next, row.id);
      messages += 1;
    }
    for (const row of permRows) {
      updPerm.run(JSON.stringify({ shortened: true, note: R.placeholder }), row.id);
      permissions += 1;
    }
  })();
  return { messages, permissions };
}

/** True when no chat is in the middle of a turn. A quiet host may compact. */
export function hostIsQuiet(db: Db, now = Date.now()): boolean {
  const working = db.prepare(`SELECT 1 AS n FROM sessions WHERE status = 'working' LIMIT 1`).get() as { n: number } | undefined;
  if (working) return false;
  const recent = db.prepare(`SELECT MAX(last_event_at) AS t FROM sessions`).get() as { t: number | null };
  if (recent.t != null && now - recent.t < R.quietMs) return false;
  return true;
}

/** Its own connection in its own thread: VACUUM INTO and the integrity check never run on the host's event loop. */
const COPY_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const Database = require(workerData.sqlite);
try {
  const db = new Database(workerData.file, { fileMustExist: true });
  try { db.exec("VACUUM INTO '" + workerData.partial.replaceAll("'", "''") + "'"); } finally { db.close(); }
  const check = new Database(workerData.partial, { readonly: true, fileMustExist: true });
  try {
    const rows = check.pragma('integrity_check(1)');
    const first = rows[0] ? String(Object.values(rows[0])[0]) : '';
    if (first !== 'ok') throw new Error(first);
  } finally { check.close(); }
  parentPort.postMessage({ ok: true });
} catch (err) { parentPort.postMessage({ error: String(err && err.message ? err.message : err) }); }
`;

function copyOffThread(file: string, partial: string): Promise<void> {
  const sqlite = createRequire(import.meta.url).resolve('better-sqlite3');
  return new Promise((resolve, reject) => {
    const w = new Worker(COPY_WORKER, { eval: true, workerData: { file, partial, sqlite } });
    w.once('message', (m: { error?: string }) => { if (m.error === undefined) resolve(); else reject(new Error(m.error)); void w.terminate(); });
    w.once('error', reject);
    w.once('exit', (code) => { if (code !== 0) reject(new Error(`copy thread ended with ${code}`)); });
  });
}

/**
 * Write a compacted copy with VACUUM INTO and check it. The live database is not swapped out: replacing an open
 * file under WAL is how a chats file gets damaged. The copy is the maintenance spare.
 */
export async function vacuumInto(db: Db, dataDir: string, rename: (from: string, to: string) => void = renameSync): Promise<string | null> {
  const dir = backupsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  const dest = join(dir, R.maintenanceFile);
  const partial = `${dest}.partial`;
  rmSync(partial, { force: true });
  try {
    await copyOffThread(db.name, partial);
    chmodSync(partial, DATA_PERMISSIONS.fileMode);
    // Rename replaces a spare in the same directory. Deleting it first would lose the last good copy if the rename throws.
    rename(partial, dest);
    return dest;
  } catch {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${partial}${suffix}`, { force: true });
    return null;
  }
}

/** Incremental vacuum when this file was created with auto_vacuum. No effect on older files (mode 0). */
export function incrementalVacuum(db: Db): void {
  const mode = db.pragma('auto_vacuum', { simple: true }) as number;
  if (mode === 2) db.pragma('incremental_vacuum(64)');
}

export interface MaintenanceNote { at: number; messages: number; permissions: number; compact: boolean }

const noteFile = (dataDir: string): string => join(dataDir, 'db-maintenance.json');

export function readMaintenanceNote(dataDir: string): MaintenanceNote | null {
  try {
    const v = JSON.parse(readFileSync(noteFile(dataDir), 'utf8')) as Partial<MaintenanceNote>;
    if (typeof v.at !== 'number' || typeof v.messages !== 'number' || typeof v.permissions !== 'number' || typeof v.compact !== 'boolean') return null;
    return { at: v.at, messages: v.messages, permissions: v.permissions, compact: v.compact };
  } catch {
    return null;
  }
}

export function writeMaintenanceNote(dataDir: string, note: MaintenanceNote): void {
  const file = noteFile(dataDir);
  writeFileSync(file, `${JSON.stringify(note)}\n`, { mode: DATA_PERMISSIONS.fileMode });
  try { chmodSync(file, DATA_PERMISSIONS.fileMode); } catch { /* the write mode is enough */ }
}

export function maintenanceIsDue(dataDir: string, now: number, gapMs = R.vacuumGapMs): boolean {
  // ticket 1867: a pass that trimmed nothing writes no copy, so the note counts as well as the copy's time.
  let last = readMaintenanceNote(dataDir)?.at ?? Number.NEGATIVE_INFINITY;
  try { last = Math.max(last, statSync(join(backupsDir(dataDir), R.maintenanceFile)).mtimeMs); } catch { /* no copy yet */ }
  return now - last >= gapMs;
}
