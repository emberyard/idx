import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAY_MS, DATA_PERMISSIONS, DRAFT_EDIT } from '@idx/protocol/config';
import type { Log } from '../context.js';
import { invalid } from '../errors.js';

/**
 * IDX-358: the files behind Ctrl+G. One markdown file per edit in `<data>/draft-edit/`, named by a random id (a window never sends a
 * path, so it can only ever read or delete these files). Owner-only, swept after `maxAgeDays`.
 */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class DraftEdit {
  private readonly dir: string;
  constructor(
    root: string,
    private readonly log: Log,
    private readonly now: () => number = Date.now,
    private readonly listDir: (dir: string) => string[] = readdirSync,
  ) {
    this.dir = join(root, DRAFT_EDIT.dir);
  }

  private file(id: string): string {
    if (!ID.test(id)) throw invalid('Not a draft file.');
    return join(this.dir, `${id}${DRAFT_EDIT.ext}`);
  }

  create(text: string): { id: string; path: string; mtimeMs: number } {
    mkdirSync(this.dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    this.sweep();
    const id = randomUUID();
    const path = this.file(id);
    writeFileSync(path, text, { mode: DATA_PERMISSIONS.fileMode });
    return { id, path, mtimeMs: statSync(path).mtimeMs };
  }

  read(id: string): { text: string; mtimeMs: number } | null {
    const path = this.file(id);
    try {
      return { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs };
    } catch {
      return null;
    }
  }

  discard(id: string): void {
    rmSync(this.file(id), { force: true });
  }

  private sweep(): void {
    let names: string[];
    try { names = this.listDir(this.dir); } catch (err) { this.log('draft-edit sweep failed', err); return; }
    // One file that cannot be stated (a broken symlink, a race) must not keep the older files.
    for (const name of names) {
      try {
        const path = join(this.dir, name);
        if (this.now() - statSync(path).mtimeMs > DRAFT_EDIT.maxAgeDays * DAY_MS) rmSync(path, { force: true });
      } catch (err) {
        this.log('draft-edit sweep failed', err);
      }
    }
  }
}
