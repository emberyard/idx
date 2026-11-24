import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Log } from '../context.js';
import { insideFolder, PathRefused } from './safe-path.js';
import { type Content, readNow, sameContent, type UndoStore } from './undo-store.js';

/**
 * IDX-1166 lane B: the only code that changes the owner's files for a revert.
 *
 * `applyOps` is all or nothing. It reads every file as it is NOW, checks each against what the caller expects (`expect`), saves the
 * undo copy, and only then writes. A file that is not what the caller expected, one that is not a plain file, or one outside the chat's
 * folder stops everything with nothing written.
 */

export interface FileOp {
  /** Absolute path. */
  path: string;
  /** What the file must be right now (`'any'` = whatever it is: the revert of a file against HEAD replaces what is there). */
  expect: Content | 'any';
  /** What it becomes. A `mode` applies to a file that is created. */
  target: Content;
}

export type ApplyResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'changed' | 'outside' | 'no-undo' | 'io'; path?: string };

export function applyOps(
  folder: string, ops: readonly FileOp[], undo: UndoStore, sessionId: string, log: Log,
): ApplyResult {
  const now: Array<{ op: FileOp; path: string; was: Content }> = [];
  for (const op of ops) {
    let path: string;
    try { path = insideFolder(folder, op.path); } catch (err) {
      if (err instanceof PathRefused) return { ok: false, reason: 'outside', path: op.path };
      throw err;
    }
    const was = readNow(path);
    if (was === null) return { ok: false, reason: 'changed', path: op.path }; // a directory or other non-file is never replaced
    if (op.expect !== 'any' && !sameContent(op.expect, was)) return { ok: false, reason: 'changed', path: op.path };
    now.push({ op, path, was });
  }
  let token: string;
  try {
    token = undo.put(sessionId, folder, now.map((n) => ({ path: n.path, before: n.was, wrote: n.op.target })));
  } catch (err) {
    log('saving the undo copy of a revert failed; nothing was changed', err);
    return { ok: false, reason: 'no-undo' };
  }
  const applied: typeof now = [];
  try {
    for (const n of now) {
      if (n.op.target.kind === 'absent') rmSync(n.path, { force: true });
      else {
        mkdirSync(dirname(n.path), { recursive: true });
        const existed = n.was.kind === 'file';
        writeFileSync(n.path, n.op.target.bytes); // an existing file is written in place: owner, mode and links stay
        if (!existed && n.op.target.mode !== undefined) chmodSync(n.path, n.op.target.mode);
      }
      applied.push(n);
    }
  } catch (err) {
    log('a revert failed half way; putting the files back', err);
    // The op that threw may already have written bytes (chmod after writeFile). Roll that file back too.
    const touched = applied.length < now.length ? [...applied, now[applied.length]!] : applied;
    let restored = true;
    for (const n of [...touched].reverse()) {
      try {
        if (n.was.kind === 'absent') rmSync(n.path, { force: true });
        else { writeFileSync(n.path, n.was.bytes); if (n.was.mode !== undefined) chmodSync(n.path, n.was.mode); }
      } catch (e2) { restored = false; log(`could not put ${n.path} back`, e2); }
    }
    if (restored) undo.discard(sessionId, token);
    return { ok: false, reason: 'io' };
  }
  return { ok: true, token };
}
