import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { OutputsService } from '../src/outputs/outputs-service.js';

// IDX-1411: `output.open` hands a path to the OS with no desktop open-guard. A link named like a report must not lead to a program.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const PROJECT = '11111111-1111-4111-8111-111111111111';

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1411-out-'))); dirs.push(root);
  const project = join(root, 'proj'); mkdirSync(project);
  const db = openDatabase(':memory:');
  const opened: string[] = [];
  const svc = new OutputsService({ db, dataDir: join(root, 'data'), now: () => 1, log: () => undefined, opener: async (p) => { opened.push(p); } });
  const ids = (): string[] => (db.prepare('SELECT id FROM chat_outputs').all() as Array<{ id: string }>).map((r) => r.id);
  return { root, project, svc, opened, ids, db };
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
    rmSync(f); writeFileSync(f, '#!/bin/sh\n'); chmodSync(f, 0o755);
    await expect(svc.open(ids()[0]!)).rejects.toThrow();
    expect(opened).toEqual([]);
  });
});
