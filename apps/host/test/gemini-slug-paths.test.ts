import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { moveGeminiStore } from '../src/projects/keep-stores.js';

// IDX-1366 class sweep: a slug read from Gemini's projects.json is a folder name; `..` must not reach a file above `.gemini/tmp`.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('IDX-1366 moveGeminiStore', () => {
  it('a slug of `..` re-points the registry but never rewrites a marker outside the slug folders', async () => {
    const g = realpathSync(mkdtempSync(join(tmpdir(), 'IDX-1366-gem-')));
    dirs.push(g);
    mkdirSync(join(g, 'tmp'));
    mkdirSync(join(g, 'history'));
    writeFileSync(join(g, '.project_root'), 'untouched'); // what `tmp/../.project_root` names
    writeFileSync(join(g, 'projects.json'), JSON.stringify({ projects: { '/old': '..' } }));
    await moveGeminiStore(g, '/old', '/new');
    expect(readFileSync(join(g, '.project_root'), 'utf8')).toBe('untouched');
  });
  it('a normal slug still moves and its markers follow', async () => {
    const g = realpathSync(mkdtempSync(join(tmpdir(), 'IDX-1366-gem-')));
    dirs.push(g);
    mkdirSync(join(g, 'tmp', 'proj'), { recursive: true });
    writeFileSync(join(g, 'tmp', 'proj', '.project_root'), '/old');
    writeFileSync(join(g, 'projects.json'), JSON.stringify({ projects: { '/old': 'proj' } }));
    expect(await moveGeminiStore(g, '/old', '/new')).toBe('proj');
    expect(readFileSync(join(g, 'tmp', 'proj', '.project_root'), 'utf8')).toBe('/new');
    expect(existsSync(join(g, 'history', 'proj'))).toBe(false);
  });
});
