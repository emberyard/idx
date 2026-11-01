import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SHARED_INSTRUCTIONS as S } from '@idx/protocol/config-shared-instructions';
import { SharedInstructionsService } from '../src/instructions/shared-instructions-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { QuietFiles } from '../src/trust/quiet-files.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
/** Every file except IDX's own change list (opening it for the first time creates an empty ledger). */
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])).filter((f) => !f.includes('files-changed'));

function setup() {
  env = makeTestEnv();
  const home = join(env.root, 'home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  const projects = new ProjectService(env.deps);
  const quiet = new QuietFiles({ dataDir: env.root, projects, now: () => 1_000, runtime: { home } as never });
  const svc = new SharedInstructionsService({ home, projects, quiet, now: () => 1_000 });
  const make = (name: string, files: Record<string, string> = {}) => {
    const dir = join(env.root, 'code', name);
    mkdirSync(dir, { recursive: true });
    for (const [rel, text] of Object.entries(files)) { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); }
    return projects.create({ path: dir });
  };
  return { home, svc, quiet, make };
}
const row = (v: ReturnType<SharedInstructionsService['status']>, cli: string) => v.rows.find((r) => r.cli === cli)!;

describe('IDX-736 shared instructions (host, real files)', () => {
  it('status and preview write nothing, and the source is never touched', () => {
    const { svc, make } = setup();
    const p = make('a', { 'CLAUDE.md': '# Rules\nUse pnpm.\n' });
    const before = walk(env.root).sort();
    const src = sha(join(p.path, 'CLAUDE.md'));
    const v = svc.status({ scope: 'project', projectId: p.id });
    expect(v.source?.rel).toBe('CLAUDE.md');
    expect(row(v, 'gemini').status).toBe('not-set-up');
    expect(row(v, 'grok').status).toBe('in-sync');
    expect(row(v, 'cursor').status).toBe('not-set-up');
    const pv = svc.preview({ scope: 'project', projectId: p.id, cli: 'gemini' });
    expect(pv.action).toBe('create');
    expect(pv.added.join('\n')).toContain('@./CLAUDE.md');
    expect(walk(env.root).sort()).toEqual(before);
    expect(sha(join(p.path, 'CLAUDE.md'))).toBe(src);
  });

  it('apply adds the block after the person\'s own GEMINI.md text, lists it, and Undo puts the file back exactly', () => {
    const { svc, quiet, make } = setup();
    const mine = '# My Gemini notes\nAnswer in British English.\n';
    const p = make('b', { 'CLAUDE.md': '# Rules\n', 'GEMINI.md': mine });
    const scope = { scope: 'project' as const, projectId: p.id };
    const v = svc.apply({ ...scope, cli: 'gemini' });
    expect(row(v, 'gemini').status).toBe('in-sync');
    expect(row(v, 'antigravity').status).toBe('in-sync'); // shares the Gemini file
    const text = readFileSync(join(p.path, 'GEMINI.md'), 'utf8');
    expect(text.startsWith(mine)).toBe(true);
    expect(text).toContain(S.markers.begin);
    expect(quiet.list().filter((e) => e.kind === S.kind)).toHaveLength(1);
    const id = row(v, 'gemini').undoId!;
    expect(id).toBeTruthy();
    quiet.undo(id);
    expect(readFileSync(join(p.path, 'GEMINI.md'), 'utf8')).toBe(mine);
    expect(row(svc.status(scope), 'gemini').status).toBe('not-set-up');
  });

  it('creates a missing GEMINI.md and Undo removes the file it made', () => {
    const { svc, quiet, make } = setup();
    const p = make('c', { 'CLAUDE.md': 'x\n' });
    const id = row(svc.apply({ scope: 'project', projectId: p.id, cli: 'gemini' }), 'gemini').undoId!;
    expect(existsSync(join(p.path, 'GEMINI.md'))).toBe(true);
    quiet.undo(id);
    expect(existsSync(join(p.path, 'GEMINI.md'))).toBe(false);
  });

  it('a source that changes makes the block out of date, then Apply updates it in place', () => {
    const { svc, make } = setup();
    const p = make('e', { 'AGENTS.md': 'x\n' });
    const scope = { scope: 'project' as const, projectId: p.id };
    svc.apply({ ...scope, cli: 'gemini' });
    writeFileSync(join(p.path, 'AGENTS.md'), 'y\n');
    expect(row(svc.status(scope), 'gemini').status).toBe('in-sync');
    // add CLAUDE.md: the source changes, the old block now points at AGENTS.md
    writeFileSync(join(p.path, 'CLAUDE.md'), 'z\n');
    expect(row(svc.status(scope), 'gemini').status).toBe('out-of-date');
    const v = svc.apply({ ...scope, cli: 'gemini' });
    expect(row(v, 'gemini').status).toBe('in-sync');
    expect(readFileSync(join(p.path, 'GEMINI.md'), 'utf8')).toContain('@./CLAUDE.md');
  });

  it('Cursor gets its own rule file; one the person wrote is never replaced', () => {
    const { svc, quiet, make } = setup();
    const p = make('f', { 'CLAUDE.md': 'x\n' });
    const scope = { scope: 'project' as const, projectId: p.id };
    const v = svc.apply({ ...scope, cli: 'cursor' });
    const rule = join(p.path, '.cursor/rules/idx-shared-instructions.mdc');
    expect(readFileSync(rule, 'utf8')).toContain('alwaysApply: true');
    expect(row(v, 'cursor').status).toBe('in-sync');
    quiet.undo(row(v, 'cursor').undoId!);
    expect(existsSync(rule)).toBe(false);
    writeFileSync(rule, 'my own rule\n');
    expect(row(svc.status(scope), 'cursor').status).toBe('not-available');
    expect(() => svc.apply({ ...scope, cli: 'cursor' })).toThrow(/Nothing written/);
    expect(readFileSync(rule, 'utf8')).toBe('my own rule\n');
  });

  it('never writes through a link', () => {
    const { svc, make } = setup();
    const p = make('g', { 'CLAUDE.md': 'x\n' });
    writeFileSync(join(env.root, 'elsewhere.md'), 'other\n');
    symlinkSync(join(env.root, 'elsewhere.md'), join(p.path, 'GEMINI.md'));
    expect(() => svc.apply({ scope: 'project', projectId: p.id, cli: 'gemini' })).toThrow(/link/);
    expect(readFileSync(join(env.root, 'elsewhere.md'), 'utf8')).toBe('other\n');
  });

  it('a source that looks like a secret blocks Apply and the secret is never shown', () => {
    const { svc, make } = setup();
    const p = make('h', { 'CLAUDE.md': 'token: sk-abcdefghijklmnopqrstuvwxyz0123456789\n' });
    const v = svc.status({ scope: 'project', projectId: p.id });
    expect(v.secrets).toEqual(['an API key']);
    expect(row(v, 'gemini').canApply).toBe(false);
    expect(JSON.stringify(v)).not.toContain('sk-abcdef');
    expect(() => svc.apply({ scope: 'project', projectId: p.id, cli: 'gemini' })).toThrow(/Nothing written/);
    expect(existsSync(join(p.path, 'GEMINI.md'))).toBe(false);
  });

  it('a project with no CLAUDE.md or AGENTS.md has nothing to follow', () => {
    const { svc, make } = setup();
    const p = make('i');
    const v = svc.status({ scope: 'project', projectId: p.id });
    expect(v.source).toBeNull();
    expect(v.rows.every((r) => !r.canApply)).toBe(true);
    expect(row(v, 'gemini').status).toBe('not-set-up');
  });

  it('user scope: ~/.claude/CLAUDE.md is the source, ~/.gemini/GEMINI.md gets the block, Grok and Cursor are not offered', () => {
    const { home, svc, quiet } = setup();
    writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# Me\n');
    const v = svc.status({ scope: 'user' });
    expect(row(v, 'grok').status).toBe('not-available');
    expect(row(v, 'cursor').status).toBe('not-available');
    expect(row(v, 'grok').canApply).toBe(false);
    const after = svc.apply({ scope: 'user', cli: 'gemini' });
    const file = join(home, '.gemini', 'GEMINI.md');
    expect(readFileSync(file, 'utf8')).toContain(`@${join(home, '.claude', 'CLAUDE.md')}`);
    expect(row(after, 'gemini').status).toBe('in-sync');
    expect(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe('# Me\n');
    quiet.undo(row(after, 'gemini').undoId!);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses to write for a CLI that has nothing to write', () => {
    const { svc, make } = setup();
    const p = make('j', { 'CLAUDE.md': 'x\n' });
    expect(() => svc.apply({ scope: 'project', projectId: p.id, cli: 'grok' })).toThrow();
    expect(() => svc.apply({ scope: 'project', projectId: p.id, cli: 'antigravity' })).not.toThrow(); // writes the Gemini file it shares
  });
});
