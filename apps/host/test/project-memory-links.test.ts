import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory } from '../src/search/project-memory.js';

// IDX-1366 (ports #1052, review P-4): project search follows links to other code (an external drive, a synced drive) but never to
// home, hidden or app-data home folders, system folders, or back above the project; loops end.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-${p}-`))); dirs.push(d); return d; };

function rig(proj: string, home: string, linkSystemRoots?: readonly string[]) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'alpha', ?, 'repo', 1, 1)").run(proj);
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES ('s1', 'p1', 'personal', 'claude', 'x', 'idle', 1, 1, 1, 0)").run();
  const memory = new ProjectMemory({ db, search: new ChatSearchIndex(db), embeddingsOn: () => false, home, ...(linkSystemRoots ? { linkSystemRoots } : {}) });
  return (q: string) => (memory.search('s1', { projectMemory: true }, { query: q, scope: 'files', limit: 50 }) as { files: Array<{ path: string; snippet: string }> }).files;
}

describe('IDX-1366 project search and links', () => {
  it('reads an external-drive link; refuses home, hidden and app-data home links and a link above the project; a loop ends', () => {
    const home = tmp('mem-home');
    const proj = join(home, 'code', 'proj');
    mkdirSync(proj, { recursive: true });
    const drive = tmp('mem-drive');
    writeFileSync(join(drive, 'design.md'), 'zebracode drive notes\n');
    mkdirSync(join(home, '.ssh'));
    writeFileSync(join(home, '.ssh', 'config.md'), 'zebracode sshsecret\n');
    mkdirSync(join(home, 'Library'));
    writeFileSync(join(home, 'Library', 'app.md'), 'zebracode appdata\n');
    writeFileSync(join(home, 'top.md'), 'zebracode homefile\n');
    writeFileSync(join(proj, 'NOTES.md'), 'zebracode inside note\n');
    mkdirSync(join(proj, 'docs'));
    writeFileSync(join(proj, 'docs', 'plan.md'), 'zebracode plan\n');
    symlinkSync(drive, join(proj, 'ext'));
    symlinkSync(join(home, '.ssh'), join(proj, 'ssh'));
    symlinkSync(join(home, 'Library'), join(proj, 'lib'));
    symlinkSync(home, join(proj, 'home'));
    symlinkSync(join(home, 'code'), join(proj, 'up'));
    symlinkSync(join(proj, 'docs'), join(proj, 'docs-alias'));
    symlinkSync(proj, join(proj, 'docs', 'loop'));
    symlinkSync(drive, join(drive, 'self')); // a loop on the drive
    const files = rig(proj, home, [])('zebracode'); // the temp folder is under /private, a system root: the test passes roots without it
    const text = JSON.stringify(files);
    expect(text).toContain('drive notes');
    for (const no of ['sshsecret', 'appdata', 'homefile']) expect(text, no).not.toContain(no);
    expect(files.filter((f) => f.snippet.includes('plan')).length).toBe(1);
    expect(files.filter((f) => f.snippet.includes('drive notes')).length).toBe(1);
    expect(JSON.stringify(rig(proj, home)('zebracode'))).not.toContain('drive notes'); // real roots: a /private target is refused
  });
});
