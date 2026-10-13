// IDX-114 Pick projects from Yantra (temporary module). Fixtures copy the SHAPE of Yantra's real library.json and
// yantra-state.json (incl. fields the picker ignores) with synthetic paths; never his live files.
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { YANTRA_IMPORT } from '@idx/protocol/config';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectService } from '../src/projects/project-service.js';
import { methods } from '@idx/protocol/schemas';
import { registerYantraImport, YantraImport } from '../src/yantra-import/index.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv | undefined;
afterEach(() => {
  if (env) chmodTree(join(env.root, 'home'), true);
  env?.cleanup();
  env = undefined;
});

function chmodTree(dir: string, writable: boolean): void {
  try { statSync(dir); } catch { return; }
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) chmodTree(p, writable);
    chmodSync(p, e.isDirectory() ? (writable ? 0o755 : 0o555) : (writable ? 0o644 : 0o444));
  }
  chmodSync(dir, writable ? 0o755 : 0o555);
}

const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;

function setup() {
  env = makeTestEnv();
  const home = join(env.root, 'home');
  const data = join(home, YANTRA_IMPORT.dataDir);
  const repo = join(env.root, 'code', 'yt-metrics');
  const sbx = join(data, 'sandboxes', 'google-sheets-workings-1781463663283');
  const gone = join(data, 'sandboxes', 't1-1774035725442');
  const added = join(env.root, 'code', 'already');
  for (const d of [data, repo, sbx, added]) mkdirSync(d, { recursive: true });
  writeFileSync(join(repo, 'README.md'), 'keep');
  const snap = { terminals: [{ id: 't1', name: 'Claude 1', shell: '/bin/zsh', cwd: repo, isActive: true, claudeSessionId: 'x' }], openFiles: [], activePanel: 'terminal', dockviewLayout: {}, lastClaudeSessionId: 'x' };
  const library = [
    { normalizedPath: repo, name: 'yt-metrics', firstOpenedAt: iso(10 * DAY), lastOpenedAt: iso(300 * DAY), lastClosedAt: null, openCount: 381, isActive: true, savedSnapshot: snap, isSandbox: false, sourceURL: null, isArchived: false },
    { normalizedPath: sbx, name: 'Universal tool', firstOpenedAt: iso(20 * DAY), lastOpenedAt: iso(301 * DAY), openCount: 267, isActive: true, savedSnapshot: null, isSandbox: true, sourceURL: null, isArchived: false, pathExists: true },
    { normalizedPath: gone, name: 't1', firstOpenedAt: iso(DAY), lastOpenedAt: iso(2 * DAY), openCount: 1, isActive: false, savedSnapshot: null, isSandbox: true, sourceURL: null, isArchived: false },
    { normalizedPath: added, name: 'already', firstOpenedAt: iso(DAY), lastOpenedAt: iso(100 * DAY), openCount: 2, isActive: false, savedSnapshot: null, isSandbox: false, sourceURL: null, isArchived: false },
  ];
  const state = {
    projects: {
      [sbx]: { path: sbx, displayName: 'Universal tool', terminals: [], isSandbox: true },
      [repo]: { path: repo, displayName: 'Metrics (renamed)', terminals: [], isSandbox: false },
      [join(env.root, 'Downloads')]: { path: join(env.root, 'Downloads'), displayName: 'Downloads', terminals: [] }, // open tab, not in the library
    },
    groups: [], activeProjectPath: sbx, globalChat: { terminals: [] }, settings: {}, stateVersion: 7,
  };
  writeFileSync(join(data, 'library.json'), JSON.stringify(library));
  writeFileSync(join(data, 'yantra-state.json'), JSON.stringify(state));
  const projects = new ProjectService(env.deps);
  const y = new YantraImport({ projects, log: () => undefined, home, env: {} });
  return { y, projects, home, data, repo, sbx, gone, added, e: env };
}

describe('IDX-114 Pick projects from Yantra', () => {
  it('detects Yantra data; nothing found without it', async () => {
    const { y, e } = setup();
    expect(y.detect()).toEqual({ found: true });
    const none = new YantraImport({ projects: new ProjectService(e.deps), log: () => undefined, home: join(e.root, 'nobody'), env: {} });
    expect(none.detect()).toEqual({ found: false });
    expect(await none.projects()).toEqual({ found: false, projects: [] });
  });

  it('lists Yantra labels, paths, sandboxes and last-opened time, newest first; missing folders and IDX projects marked', async () => {
    const { y, projects, repo, sbx, gone, added } = setup();
    const held = projects.create({ path: added });
    const r = await y.projects();
    expect(r.found).toBe(true);
    expect(r.projects).toEqual([
      { path: sbx, name: 'Universal tool', customName: true, sandbox: true, lastOpenedAt: 301 * DAY, missing: false },
      { path: repo, name: 'Metrics (renamed)', customName: true, sandbox: false, lastOpenedAt: 300 * DAY, missing: false },
      { path: added, name: 'already', customName: false, sandbox: false, lastOpenedAt: 100 * DAY, missing: false, inIdx: held.id },
      { path: gone, name: 't1', customName: true, sandbox: true, lastOpenedAt: 2 * DAY, missing: true },
    ]);
  });

  it('adds picked folders as normal projects named with the Yantra label; idempotent; missing and unknown paths skipped', async () => {
    const { y, projects, repo, sbx, gone, e } = setup();
    const r = await y.add([sbx, repo, gone, join(e.root, 'not-in-yantra')]);
    expect(r.added.map((p) => [p.name, p.path, p.kind])).toEqual([['Universal tool', sbx, 'repo'], ['Metrics (renamed)', repo, 'repo']]);
    expect(r.skipped).toEqual([{ path: gone, reason: 'Folder missing' }, { path: join(e.root, 'not-in-yantra'), reason: "Not in Yantra's project list" }]);
    const again = await y.add([sbx, repo]);
    expect(again.added).toEqual([]);
    expect(again.already.map((p) => p.path)).toEqual([sbx, repo]);
    expect(projects.list().filter((p) => p.path === sbx)).toHaveLength(1);
    expect((await y.projects()).projects.filter((p) => p.inIdx).map((p) => p.path).sort()).toEqual([repo, sbx].sort());
  });

  it('is strictly read-only on Yantra and never writes inside a linked folder', async () => {
    const { y, home, repo, sbx } = setup();
    const snap = (dir: string): Record<string, string> => {
      const out: Record<string, string> = {};
      const walk = (d: string) => {
        for (const f of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, f.name);
          if (f.isDirectory()) { out[p] = 'dir'; walk(p); } else out[p] = `${statSync(p).mtimeMs}:${readFileSync(p, 'utf8')}`;
        }
      };
      walk(dir);
      return out;
    };
    const before = { home: snap(home), repo: snap(repo) };
    chmodTree(home, false); // any write into Yantra's folder (or the linked sandbox inside it) would now throw
    const r = await y.add([sbx, repo]);
    expect(r.added).toHaveLength(2);
    chmodTree(home, true);
    expect(snap(home)).toEqual(before.home);
    expect(snap(repo)).toEqual(before.repo);
  });

  it('reads the list from its newest backup while Yantra is mid-way through rewriting it', async () => {
    const { y, data } = setup();
    writeFileSync(join(data, 'library.json.bak.1'), readFileSync(join(data, 'library.json')));
    writeFileSync(join(data, 'library.json'), '[{"normalizedPath": ');
    expect((await y.projects()).projects).toHaveLength(4);
  });

  it('honours the data-dir override (the scratch live check points it at a copy)', () => {
    const { data, projects, e } = setup();
    const y = new YantraImport({ projects, log: () => undefined, home: join(e.root, 'elsewhere'), env: { [YANTRA_IMPORT.envDir]: data } });
    expect(y.detect().found).toBe(true);
  });

  it('its one entry point registers every yantra.* method', () => {
    const { projects } = setup();
    const names: string[] = [];
    registerYantraImport({ handle: ((m: string) => { names.push(m); }) as never }, { projects, log: () => undefined });
    expect(names.sort()).toEqual(Object.keys(methods).filter((m) => m.startsWith('yantra.')).sort());
  });
});
