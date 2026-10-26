import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { INTEL_POINTERS } from '@idx/protocol/config';
import { readIntelManifest } from '@idx/protocol/intel-manifest';
import { IntelService } from '../src/intel/intel-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

const { begin, end } = INTEL_POINTERS.markers;
let env: TestEnv;
afterEach(() => env.cleanup());

function setup(enabled = true) {
  env = makeTestEnv();
  const settings = new SettingsService(env.deps);
  const projects = new ProjectService(env.deps);
  const intel = new IntelService({ ...env.deps, settings, projects });
  if (enabled) settings.set({ intelFilesEnabled: true });
  const make = (name: string, files: Record<string, string> = {}) => {
    const dir = join(env.root, 'code', name);
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), '# readme\n');
    for (const [rel, text] of Object.entries(files)) writeFileSync(join(dir, rel), text);
    return projects.create({ path: dir });
  };
  return { settings, projects, intel, make };
}
/** Every file under the temp root except the db-free project folders: used to prove nothing lands anywhere unexpected. */
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const intelDir = () => join(env.deps.paths.root, INTEL_POINTERS.dataDir);

describe('opt-in pointer files', () => {
  it('is off by default: apply refuses and nothing is written; preview writes nothing either', () => {
    const { intel, make } = setup(false);
    const p = make('a');
    const before = walk(env.root).sort();
    expect(() => intel.apply(p.id)).toThrow(/switched off/);
    const pv = intel.preview(p.id);
    expect(pv.files[0]).toMatchObject({ where: 'project', path: 'AGENTS.md', action: 'create' });
    expect(pv.files[0]!.added[0]).toBe(begin);
    expect(pv.files[0]!.tokens).toBeGreaterThan(0);
    expect(walk(env.root).sort()).toEqual(before);
    expect(existsSync(intelDir())).toBe(false);
  });

  it('writes a new AGENTS.md block plus valid manifests and a root stub, and only those', () => {
    const { intel, make, settings } = setup();
    const p = make('a');
    const home = join(env.root, 'home');
    mkdirSync(join(home, '.claude'), { recursive: true });
    mkdirSync(join(home, '.gemini'), { recursive: true });
    writeFileSync(join(home, '.claude', 'settings.json'), '{"x":1}');
    writeFileSync(join(home, '.gemini', 'settings.json'), '{"y":2}');
    const before = new Set(walk(env.root));
    const pv = intel.apply(p.id);
    expect(pv.files.every((f) => f.action === 'unchanged')).toBe(true);
    const added = walk(env.root).filter((f) => !before.has(f)).map((f) => relative(env.root, f)).sort();
    expect(added).toEqual([join('code', 'a', 'AGENTS.md'), join('intel', 'ROOT.md'), join('intel', 'projects', `${p.id}.json`), join('intel', 'root.json')].sort());
    const agents = readFileSync(join(p.path, 'AGENTS.md'), 'utf8');
    expect(agents.startsWith(begin)).toBe(true);
    expect(agents).toContain('`README.md`');
    expect(agents).toContain('`docs/`');
    expect(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).toBe('{"x":1}');
    expect(readFileSync(join(home, '.gemini', 'settings.json'), 'utf8')).toBe('{"y":2}');
    expect(readIntelManifest(readFileSync(join(intelDir(), 'projects', `${p.id}.json`), 'utf8'))).toMatchObject({ ok: true, level: 'project' });
    const root = readIntelManifest(readFileSync(join(intelDir(), 'root.json'), 'utf8'));
    expect(root).toMatchObject({ ok: true, level: 'root' });
    expect(readFileSync(join(intelDir(), 'ROOT.md'), 'utf8')).toContain(p.path);
    expect(settings.get().intelFiles?.[p.id]).toMatchObject({ file: 'AGENTS.md', created: true });
  });

  it('never overwrites an existing AGENTS.md: appends a block, keeps the text, and remove restores it exactly', () => {
    const { intel, make, settings } = setup();
    const mine = '# My rules\n\nKeep this.\n';
    const p = make('a', { 'AGENTS.md': mine });
    const pv = intel.preview(p.id);
    expect(pv.files[0]).toMatchObject({ action: 'append', removed: [] });
    intel.apply(p.id);
    const after = readFileSync(join(p.path, 'AGENTS.md'), 'utf8');
    expect(after.startsWith(mine)).toBe(true);
    expect(after).toContain(begin);
    expect(settings.get().intelFiles?.[p.id]?.created).toBe(false);
    const r = intel.remove(p.id);
    expect(r.projects).toEqual([p.name]);
    expect(readFileSync(join(p.path, 'AGENTS.md'), 'utf8')).toBe(mine);
    expect(settings.get().intelFiles).toEqual({});
    expect(existsSync(intelDir())).toBe(false);
  });

  it('a second apply changes nothing; text added around the block survives an update', () => {
    const { intel, make } = setup();
    const p = make('a');
    intel.apply(p.id);
    const file = join(p.path, 'AGENTS.md');
    const m1 = statSync(file).mtimeMs;
    expect(intel.apply(p.id).files.every((f) => f.action === 'unchanged')).toBe(true);
    expect(statSync(file).mtimeMs).toBe(m1);
    writeFileSync(file, `Top note\n\n${readFileSync(file, 'utf8')}\nBottom note\n`);
    mkdirSync(join(p.path, 'tests'));
    const pv = intel.preview(p.id);
    expect(pv.files[0]!.action).toBe('update');
    expect(pv.files[0]!.removed[0]).toBe(begin);
    intel.apply(p.id);
    const t = readFileSync(file, 'utf8');
    expect(t.startsWith('Top note\n')).toBe(true);
    expect(t.endsWith('\nBottom note\n')).toBe(true);
    expect(t).toContain('`tests/`');
  });

  it('remove deletes a file it created, but keeps it when the person added text', () => {
    const { intel, make } = setup();
    const a = make('a');
    intel.apply(a.id);
    intel.remove(a.id);
    expect(existsSync(join(a.path, 'AGENTS.md'))).toBe(false);
    const b = make('b');
    intel.apply(b.id);
    writeFileSync(join(b.path, 'AGENTS.md'), `${readFileSync(join(b.path, 'AGENTS.md'), 'utf8')}\nMy own line\n`);
    const r = intel.remove(b.id);
    expect(readFileSync(join(b.path, 'AGENTS.md'), 'utf8')).toBe('My own line\n');
    expect(r.notes.join(' ')).toMatch(/kept/);
  });

  it('a link or unpaired markers block the write and leave everything untouched', () => {
    const { intel, make } = setup();
    const link = make('link');
    const target = join(env.root, 'elsewhere.md');
    writeFileSync(target, 'outside\n');
    symlinkSync(target, join(link.path, 'AGENTS.md'));
    expect(intel.preview(link.id)).toMatchObject({ blocked: true });
    expect(() => intel.apply(link.id)).toThrow(/Nothing written/);
    expect(readFileSync(target, 'utf8')).toBe('outside\n');
    const bad = make('bad', { 'AGENTS.md': `x\n${begin}\nno end\n` });
    expect(() => intel.apply(bad.id)).toThrow(/Nothing written/);
    expect(readFileSync(join(bad.path, 'AGENTS.md'), 'utf8')).toBe(`x\n${begin}\nno end\n`);
    expect(existsSync(intelDir())).toBe(false);
  });

  it('two projects share one root; removing one keeps the other; remove all clears the data folder', () => {
    const { intel, make } = setup();
    const a = make('a');
    const b = make('b');
    intel.apply(a.id);
    intel.apply(b.id);
    const names = () => (readIntelManifest(readFileSync(join(intelDir(), 'root.json'), 'utf8')) as { ok: true; manifest: { projects: { name: string }[] } }).manifest.projects.map((p) => p.name);
    expect(names()).toEqual(['a', 'b']);
    intel.remove(a.id);
    expect(names()).toEqual(['b']);
    expect(existsSync(join(a.path, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(b.path, 'AGENTS.md'))).toBe(true);
    expect(intel.remove().projects).toEqual(['b']);
    expect(existsSync(intelDir())).toBe(false);
  });

  it('rejects an id that is not a plain project id', () => {
    const { intel } = setup();
    expect(() => intel.preview('../etc')).toThrow(/Not a project id/);
    expect(() => intel.preview('missing')).toThrow(/Unknown project/);
  });

  it('settings reject a wrong shape for the new keys', () => {
    const { settings } = setup();
    expect(() => settings.set({ intelFiles: { x: { file: 5, created: 'yes', at: 'now' } } as never })).toThrow();
    expect(() => settings.set({ intelFilesEnabled: 'on' as never })).toThrow();
  });
});
