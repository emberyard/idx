import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DAY_MS, DRAFT_EDIT } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { DraftEdit } from '../src/composer/draft-edit.js';

const roots: string[] = [];
const make = () => { const root = mkdtempSync(join(tmpdir(), 'idx-draft-edit-')); roots.push(root); return { root, edit: new DraftEdit(root, () => undefined) }; };
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

describe('IDX-358 draft files for Ctrl+G', () => {
  it('writes the draft owner-only under the data folder, reads it back with its save time, and deletes it', () => {
    const { root, edit } = make();
    const { id, path } = edit.create('first draft');
    expect(path).toBe(join(root, DRAFT_EDIT.dir, `${id}${DRAFT_EDIT.ext}`));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(edit.read(id)?.text).toBe('first draft');
    writeFileSync(path, 'edited in the editor\n');
    const r = edit.read(id)!;
    expect(r.text).toBe('edited in the editor\n');
    expect(r.mtimeMs).toBeGreaterThan(0);
    edit.discard(id);
    expect(existsSync(path)).toBe(false);
    expect(edit.read(id)).toBeNull();
  });
  it('only ever touches its own files: a path or a made-up id is refused', () => {
    const { edit } = make();
    for (const bad of ['../../etc/passwd', '/etc/passwd', 'abc', '']) {
      expect(() => edit.read(bad)).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
      expect(() => edit.discard(bad)).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    }
  });
  it('old files are swept when a new one is made', () => {
    const { edit } = make();
    const old = edit.create('old');
    const when = (Date.now() - (DRAFT_EDIT.maxAgeDays + 1) * DAY_MS) / 1000;
    utimesSync(old.path, when, when);
    const fresh = edit.create('fresh');
    expect(existsSync(old.path)).toBe(false);
    expect(existsSync(fresh.path)).toBe(true);
  });
  it('one name that cannot be stated does not keep an older file', () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-draft-edit-'));
    roots.push(root);
    const dir = join(root, DRAFT_EDIT.dir);
    mkdirSync(dir);
    const old = join(dir, 'old.md');
    writeFileSync(old, 'x');
    const past = (Date.now() - (DRAFT_EDIT.maxAgeDays + 1) * DAY_MS) / 1000;
    utimesSync(old, past, past);
    const edit = new DraftEdit(root, () => undefined, () => Date.now(), () => ['broken', 'old.md']);
    edit.create('fresh');
    expect(existsSync(old)).toBe(false);
  });
});
