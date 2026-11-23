import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory } from '../src/search/project-memory.js';

// IDX-1366 (ports #1052): a CLI's project search reads only files whose real location is inside the project.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-${p}-`))); dirs.push(d); return d; };

describe('IDX-1366 project search stays inside the project folder', () => {
  it('does not follow a folder or file link out of the project; a link that stays inside is read once; a loop ends', () => {
    const proj = tmp('mem-proj');
    const outside = tmp('mem-out');
    writeFileSync(join(outside, 'secret.md'), 'zebracode outside secret\n');
    writeFileSync(join(outside, 'single.md'), 'zebracode single file outside\n');
    writeFileSync(join(proj, 'NOTES.md'), 'zebracode inside note\n');
    mkdirSync(join(proj, 'docs'));
    writeFileSync(join(proj, 'docs', 'plan.md'), 'zebracode plan\n');
    symlinkSync(outside, join(proj, 'escape'));
    symlinkSync(join(outside, 'single.md'), join(proj, 'single-link.md'));
    symlinkSync(join(proj, 'docs'), join(proj, 'docs-alias'));
    symlinkSync(proj, join(proj, 'docs', 'loop'));
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'alpha', ?, 'repo', 1, 1)").run(proj);
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES ('s1', 'p1', 'personal', 'claude', 'x', 'idle', 1, 1, 1, 0)").run();
    const memory = new ProjectMemory({ db, search: new ChatSearchIndex(db), embeddingsOn: () => false });
    const r = memory.search('s1', { projectMemory: true }, { query: 'zebracode', scope: 'files', limit: 50 }) as { files: Array<{ path: string; snippet: string }> };
    const text = JSON.stringify(r.files);
    expect(text).not.toContain('outside');
    expect(r.files.map((f) => f.path).sort()).toEqual(expect.arrayContaining(['NOTES.md']));
    expect(r.files.filter((f) => f.snippet.includes('plan')).length).toBe(1);
  });
});
