import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REVIEW } from '@idx/protocol/config-review';
import type { Log } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { insideFolder, PathRefused } from './safe-path.js';

/**
 * IDX-1166 lane B: what a revert replaced, kept so "Undo revert" can put it back byte for byte.
 *
 * A revert is a list of file changes (one file, or two for a rename). Before any is written, each file's current bytes and mode are
 * copied to `<turn-snapshots>/<session>/undo/<token>/` and a record of what the revert is about to write (a hash, or "absent") is
 * stored beside them. Undo runs only while every file still equals what the revert wrote; otherwise nothing is touched.
 *
 * Clean-up (never unbounded, never touching an open token's data from anywhere else):
 *  - a used token is deleted at once;
 *  - at most `REVIEW.undoCopiesPerChat` tokens per chat are kept: the oldest beyond that are deleted, and asking for one answers
 *    "no longer available" (nothing is half-restored);
 *  - the turn-copy prune (`TurnSnapshots.prune`) skips this folder by name, and the whole chat's data goes with the chat.
 */

export type Content = { kind: 'absent' } | { kind: 'file'; bytes: Buffer; mode?: number | undefined };

export const UNDO_DIR = 'undo';
const META = 'meta.json';
const TOKEN = /^[A-Za-z0-9-]{8,64}$/;

interface EntryMeta {
  /** Absolute path (inside the chat's folder, checked again on undo). */
  path: string;
  before: { kind: 'absent' } | { kind: 'file'; blob: string; mode: number };
  /** What the revert wrote: the file's hash, or absent. */
  wrote: { kind: 'absent' } | { kind: 'file'; sha: string };
}
interface Meta { token: string; at: number; folder: string; entries: EntryMeta[] }

export const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_');

/** Where this file stands on disk now. A symbolic link or anything that is not a plain file is `null` (never touched). */
export function readNow(path: string): Content | null {
  let st;
  try { st = lstatSync(path); } catch { return { kind: 'absent' }; }
  if (!st.isFile()) return null;
  return { kind: 'file', bytes: readFileSync(path), mode: st.mode & REVIEW.host.fileModeMask };
}

export const sameContent = (a: Content, b: Content): boolean => (a.kind === 'absent' ? b.kind === 'absent' : b.kind === 'file' && a.bytes.equals(b.bytes));

export class UndoStore {
  constructor(private readonly root: string, private readonly now: () => number, private readonly log: Log) {}

  private dir(sessionId: string): string { return join(this.root, safeName(sessionId), UNDO_DIR); }

  /** Saves what is about to be replaced. Throws (the revert must then not run) when the copy cannot be made. */
  put(sessionId: string, folder: string, entries: ReadonlyArray<{ path: string; before: Content; wrote: Content }>): string {
    const token = randomUUID();
    const dir = join(this.dir(sessionId), token);
    try {
      mkdirSync(dir, { recursive: true });
      const meta: Meta = { token, at: this.now(), folder, entries: [] };
      entries.forEach((e, i) => {
        let before: EntryMeta['before'] = { kind: 'absent' };
        if (e.before.kind === 'file') {
          const blob = `b${i}`;
          writeFileSync(join(dir, blob), e.before.bytes);
          before = { kind: 'file', blob, mode: e.before.mode ?? REVIEW.host.plainFileMode };
        }
        meta.entries.push({ path: e.path, before, wrote: e.wrote.kind === 'absent' ? { kind: 'absent' } : { kind: 'file', sha: sha(e.wrote.bytes) } });
      });
      writeFileSync(join(dir, META), JSON.stringify(meta));
    } catch (err) {
      rmSync(dir, { recursive: true, force: true });
      throw err;
    }
    this.prune(sessionId, token);
    return token;
  }

  /** Drops a token that was saved but whose revert then failed. */
  discard(sessionId: string, token: string): void {
    if (TOKEN.test(token)) rmSync(join(this.dir(sessionId), token), { recursive: true, force: true });
  }

  /** Puts back every file of the token. Conflict (nothing written) when a file changed since the revert; NotFound when the token is gone. */
  undo(sessionId: string, token: string): { path: string; paths: string[] } {
    if (typeof token !== 'string' || !TOKEN.test(token)) throw invalid('Not an undo token');
    const dir = join(this.dir(sessionId), token);
    let meta: Meta;
    try { meta = JSON.parse(readFileSync(join(dir, META), 'utf8')) as Meta; } catch { throw notFound('undo', 'that revert can no longer be undone'); }
    const checked = meta.entries.map((e) => {
      let path: string;
      try { path = insideFolder(meta.folder, e.path); } catch (err) {
        if (err instanceof PathRefused) throw invalid(err.message);
        throw err;
      }
      const now = readNow(path);
      if (now === null) throw conflict(`${e.path} changed since that revert; it is left as it is`);
      const same = e.wrote.kind === 'absent' ? now.kind === 'absent' : now.kind === 'file' && sha(now.bytes) === e.wrote.sha;
      if (!same) throw conflict(`${e.path} changed since that revert; it is left as it is`);
      return { e, path };
    });
    // Everything still equals what the revert wrote: put every file back.
    const done: Array<{ path: string; was: Content }> = [];
    try {
      for (const { e, path } of checked) {
        const was = readNow(path) ?? { kind: 'absent' as const };
        if (e.before.kind === 'absent') rmSync(path, { force: true });
        else {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, readFileSync(join(dir, e.before.blob)));
          chmodSync(path, e.before.mode);
        }
        done.push({ path, was });
      }
    } catch (err) {
      for (const d of done.reverse()) { // best effort: leave the files as the revert left them
        try { if (d.was.kind === 'file') writeFileSync(d.path, d.was.bytes); else rmSync(d.path, { force: true }); } catch { /* reported below */ }
      }
      this.log(`undo of revert ${token} failed`, err);
      throw conflict('The files could not be put back; they were left as they are');
    }
    rmSync(dir, { recursive: true, force: true });
    return { path: meta.entries[0]?.path ?? '', paths: meta.entries.map((e) => e.path) };
  }

  /** Tokens of a chat, newest first. */
  list(sessionId: string): Array<{ token: string; at: number }> {
    const dir = this.dir(sessionId);
    if (!existsSync(dir)) return [];
    const out: Array<{ token: string; at: number }> = [];
    for (const name of readdirSync(dir)) {
      if (!TOKEN.test(name)) continue;
      try {
        const m = JSON.parse(readFileSync(join(dir, name, META), 'utf8')) as Meta;
        out.push({ token: name, at: m.at });
      } catch {
        // No readable record: it can never be used. A half-written folder (a crash mid-save) is removed.
        rmSync(join(dir, name), { recursive: true, force: true });
      }
    }
    return out.sort((a, b) => b.at - a.at || (a.token < b.token ? 1 : -1));
  }

  /** Keeps the newest `undoCopiesPerChat` (the token just saved always stays). */
  prune(sessionId: string, keep?: string): void {
    const all = this.list(sessionId);
    for (const old of all.slice(REVIEW.undoCopiesPerChat)) {
      if (old.token === keep) continue;
      rmSync(join(this.dir(sessionId), old.token), { recursive: true, force: true });
    }
  }

  removeSession(sessionId: string): void { rmSync(this.dir(sessionId), { recursive: true, force: true }); }

  /** Bytes the chat's undo copies use (tests, diagnostics). */
  size(sessionId: string): number {
    const dir = this.dir(sessionId);
    if (!existsSync(dir)) return 0;
    let n = 0;
    for (const t of readdirSync(dir)) for (const f of readdirSync(join(dir, t))) n += statSync(join(dir, t, f)).size;
    return n;
  }

  /** Removes undo folders of chats that no longer exist (the chat's own data dir is removed with it; this catches leftovers). */
  sweep(existing: ReadonlySet<string>): void {
    if (!existsSync(this.root)) return;
    for (const name of readdirSync(this.root)) {
      if (existing.has(name) || name.startsWith('pending-')) continue;
      try { if (existsSync(join(this.root, name, UNDO_DIR))) rmSync(join(this.root, name, UNDO_DIR), { recursive: true, force: true }); } catch (err) { this.log('undo sweep failed', err); }
    }
  }
}
