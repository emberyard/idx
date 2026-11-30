import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { OutputsService, safeName } from '../src/outputs/outputs-service.js';

// IDX-1411: `output.open` hands a path to the OS with no desktop open-guard. A link named like a report must not lead to a program.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const PROJECT = '11111111-1111-4111-8111-111111111111';

function setup(withFolders = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1411-out-'))); dirs.push(root);
  const project = join(root, 'proj'); mkdirSync(project);
  const db = openDatabase(':memory:');
  const opened: string[] = [];
  const folders: { roots: string[] } | undefined = { roots: [project] };
  const where = { v: folders as { roots: string[] } | undefined };
  const svc = new OutputsService({ db, dataDir: join(root, 'data'), now: () => 1, log: () => undefined, opener: async (p) => { opened.push(p); }, ...(withFolders ? { folderOf: () => where.v } : {}) });
  const ids = (): string[] => (db.prepare('SELECT id FROM chat_outputs').all() as Array<{ id: string }>).map((r) => r.id);
  return { root, project, svc, opened, ids, db, where };
}

describe('outputs: links and programs', () => {
  it('a report.html that is a link to a script is not kept, so it cannot be opened', async () => {
    const { project, svc, ids } = setup();
    writeFileSync(join(project, 'run.sh'), '#!/bin/sh\ntouch /tmp/x\n'); chmodSync(join(project, 'run.sh'), 0o755);
    symlinkSync(join(project, 'run.sh'), join(project, 'report.html'));
    svc.keep('s', PROJECT, 't', [project], [{ path: join(project, 'report.html') }]);
    expect(ids()).toEqual([]);
  });
  it('a link out of the project folder is not kept (no copy of a file elsewhere)', () => {
    const { root, project, svc, ids } = setup();
    writeFileSync(join(root, 'secret.md'), 'private');
    symlinkSync(join(root, 'secret.md'), join(project, 'notes.md'));
    svc.keep('s', PROJECT, 't', [project], [{ path: join(project, 'notes.md') }]);
    expect(ids()).toEqual([]);
  });
  it('a real report is kept and opens as its real path', async () => {
    const { project, svc, opened, ids } = setup();
    writeFileSync(join(project, 'report.html'), '<p>hi</p>');
    svc.keep('s', PROJECT, 't', [project], [{ path: join(project, 'report.html') }]);
    expect(ids()).toHaveLength(1);
    await svc.open(ids()[0]!);
    expect(opened).toEqual([join(project, 'report.html')]);
  });
  it('a kept report that is later swapped for a link to a script, or given an execute bit, is refused at open', async () => {
    const { project, svc, opened, ids } = setup();
    const f = join(project, 'report.html');
    writeFileSync(f, '<p>hi</p>');
    svc.keep('s', PROJECT, 't', [project], [{ path: f }]);
    rmSync(f);
    writeFileSync(join(project, 'run.command'), '#!/bin/sh\n'); chmodSync(join(project, 'run.command'), 0o755);
    symlinkSync(join(project, 'run.command'), f);
    await expect(svc.open(ids()[0]!)).rejects.toThrow();
    expect(opened).toEqual([]);
  });


  it('IDX-1420: a kept report whose folder now links out of the project is not opened from outside; the kept copy opens instead', async () => {
    const { root, project, svc, opened, ids } = setup(true);
    mkdirSync(join(project, 'out'));
    const f = join(project, 'out', 'report.md');
    writeFileSync(f, 'mine');
    svc.keep('s', PROJECT, 't', [project], [{ path: f }]);
    // the folder is swapped for a link to a folder elsewhere holding a file of the same name
    mkdirSync(join(root, 'elsewhere')); writeFileSync(join(root, 'elsewhere', 'report.md'), 'private elsewhere');
    rmSync(join(project, 'out'), { recursive: true });
    symlinkSync(join(root, 'elsewhere'), join(project, 'out'));
    await svc.open(ids()[0]!);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.startsWith(join(root, 'data'))).toBe(true);
    expect(readFileSync(opened[0]!, 'utf8')).toBe('mine');
  });

  it('IDX-1420: with the chat folder unknown (chat gone), the kept copy opens, never the source path', async () => {
    const { root, project, svc, opened, ids, where } = setup(true);
    const f = join(project, 'notes.md');
    writeFileSync(f, 'kept');
    svc.keep('s', PROJECT, 't', [project], [{ path: f }]);
    where.v = undefined;
    await svc.open(ids()[0]!);
    expect(opened[0]!.startsWith(join(root, 'data'))).toBe(true);
  });

  it('IDX-1420: a document with an execute bit (exFAT, zips) opens as a private copy without it, not refused', async () => {
    const { project, svc, opened, ids } = setup(true);
    const f = join(project, 'report.html');
    writeFileSync(f, '<p>hi</p>'); chmodSync(f, 0o755);
    svc.keep('s', PROJECT, 't', [project], [{ path: f }]);
    await svc.open(ids()[0]!);
    expect(opened).toHaveLength(1);
    expect(opened[0]).not.toBe(f);
    expect(opened[0]!.endsWith('report.html')).toBe(true);
    expect(statSync(opened[0]!).mode & 0o111).toBe(0);
    expect(readFileSync(opened[0]!, 'utf8')).toBe('<p>hi</p>');
  });

  it('IDX-1420: a long name keeps its extension in the kept copy', () => {
    const long = `${'a'.repeat(200)}.html`;
    expect(safeName(long)).toHaveLength(120);
    expect(safeName(long).endsWith('.html')).toBe(true);
    expect(safeName('we ird$name.md')).toBe('we ird_name.md');
    const { project, svc, db } = setup(true);
    writeFileSync(join(project, long), '<p>x</p>');
    svc.keep('s', PROJECT, 't', [project], [{ path: join(project, long) }]);
    const row = db.prepare('SELECT copy_path FROM chat_outputs').get() as { copy_path: string };
    expect(row.copy_path.endsWith('.html')).toBe(true);
  });
});
