import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENV_DATA_DIR, ENV_FAKE_DRIVER } from '@idx/protocol/config';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { openDatabase } from '../src/db/database.js';

/**
 * IDX-549: the REAL host process (main.ts under tsx) on a damaged COPY. Before this ticket a damaged idx.db ended the host with
 * exit 0 after a log line that said it keeps running. Isolated: HOME and data dir are scratch folders, PATH holds only node and the
 * system tools, the fake driver is on, no chat is ever started and no CLI is run.
 */
const hostDir = join(dirname(fileURLToPath(import.meta.url)), '..');
let root: string;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-exit-'))); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function runHost(dataDir: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const tsx = join(hostDir, 'node_modules/.bin/tsx');
    const child = spawn(tsx, ['--conditions=@idx/source', 'src/main.ts'], {
      cwd: hostDir,
      env: { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, SHELL: '/bin/sh', [ENV_DATA_DIR]: dataDir, [ENV_FAKE_DRIVER]: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
    child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
    const kill = setTimeout(() => { child.kill('SIGKILL'); }, 40_000);
    child.on('exit', (code) => { clearTimeout(kill); resolve({ code, stdout, stderr }); });
  });
}

function golden(file: string): void {
  const db = openDatabase(file);
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p1', '/tmp/p1', 'repo', 1, 1)").run();
  db.close();
}

describe('the real host on a damaged database copy', () => {
  const cases: Array<[string, (f: string) => void, string]> = [
    ['zero-byte', (f) => truncateSync(f, 0), 'empty'],
    ['not a SQLite file', (f) => writeFileSync(f, Buffer.concat([Buffer.from('this is not a sqlite database at all '), Buffer.alloc(8192, 7)])), 'not-sqlite'],
    ['newer schema (v999)', (f) => { const d = new Database(f); d.pragma('user_version = 999'); d.close(); }, 'newer'],
  ];
  for (const [label, mutate, kind] of cases) {
    it(`${label}: exits ${DB_SAFETY.exitCode}, prints the report once, leaves db-problem.json, never says it keeps running`, async () => {
      const dir = join(root, 'data');
      mkdirSync(dir);
      const file = join(dir, 'idx.db');
      golden(file);
      mutate(file);
      const r = await runHost(dir);
      expect(r.code).toBe(DB_SAFETY.exitCode);
      const line = r.stdout.split('\n').find((l) => l.includes('"db-problem"'));
      expect(JSON.parse(line ?? '{}')).toMatchObject({ type: 'db-problem', report: { kind } });
      expect(JSON.parse(readFileSync(join(dir, DB_SAFETY.files.problem), 'utf8'))).toMatchObject({ kind });
      expect(r.stderr).not.toContain('keeps running');
      expect(existsSync(join(dir, 'host.json'))).toBe(false);
    }, 60_000);
  }

  it('a healthy copy still starts and prints ready (control)', async () => {
    const dir = join(root, 'data');
    mkdirSync(dir);
    golden(join(dir, 'idx.db'));
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const child = spawn(join(hostDir, 'node_modules/.bin/tsx'), ['--conditions=@idx/source', 'src/main.ts'], {
      cwd: hostDir, env: { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, SHELL: '/bin/sh', [ENV_DATA_DIR]: dir, [ENV_FAKE_DRIVER]: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = await new Promise<string>((resolve) => {
      let s = '';
      const t = setTimeout(() => { resolve(s); }, 40_000);
      child.stdout.on('data', (b: Buffer) => { s += b.toString(); if (s.includes('"ready"')) { clearTimeout(t); resolve(s); } });
    });
    child.kill('SIGTERM');
    await new Promise((r) => child.on('exit', r));
    expect(out).toContain('"type":"ready"');
  }, 60_000);

  // IDX-550: one unreadable row must degrade the host (skip + log + a quiet record), never leave it half-started (server up, no ready).
  it('IDX-550: windows rows with unreadable or wrong-shaped JSON: ready is still printed, the bad rows are logged and recorded, the raw values stay', async () => {
    const dir = join(root, 'data');
    mkdirSync(dir);
    const file = join(dir, 'idx.db');
    golden(file);
    const db = openDatabase(file);
    const ins = db.prepare('INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, 1)');
    ins.run('w-good', '{"x":1,"y":2,"width":900,"height":700}', '["p1"]', 'p1', '{}');
    ins.run('w-bad', 'this is {not json', '["p1"]', 'p1', '{}');
    ins.run('w-shape', '[1,2,3]', '{"a":1}', null, '{}');
    db.close();
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const child = spawn(join(hostDir, 'node_modules/.bin/tsx'), ['--conditions=@idx/source', 'src/main.ts'], {
      cwd: hostDir, env: { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, SHELL: '/bin/sh', [ENV_DATA_DIR]: dir, [ENV_FAKE_DRIVER]: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = await new Promise<string>((resolve) => {
      let s = '';
      const t = setTimeout(() => { resolve(s); }, 40_000);
      child.stdout.on('data', (b: Buffer) => { s += b.toString(); if (s.includes('"ready"')) { clearTimeout(t); resolve(s); } });
    });
    child.kill('SIGTERM');
    await new Promise((r) => child.on('exit', r));
    expect(out).toContain('"type":"ready"');
    const errors = readFileSync(join(dir, 'diagnostics', 'errors.jsonl'), 'utf8');
    expect(errors).toContain('"kind":"row"');
    expect(errors).toContain('w-bad');
    expect(errors).toContain('w-shape');
    // the raw values stay in the database, untouched
    const after = openDatabase(file);
    expect((after.prepare("SELECT bounds FROM windows WHERE id = 'w-bad'").get() as { bounds: string }).bounds).toBe('this is {not json');
    after.close();
  }, 60_000);
});
