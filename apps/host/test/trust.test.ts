import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { methods, OtherFileChange } from '@idx/protocol/schemas';
import { fullDiskAccess } from '../src/trust/macos.js';
import { QuietFiles } from '../src/trust/quiet-files.js';
import {
  applyClaudeTrust, applyGeminiTrust, claudeStatePath, geminiTrustPath, listAllowRules, planClaudeTrust, planGeminiTrust, removeAllowRule,
  revertClaudeTrust, revertGeminiTrust, type TrustPlan,
} from '../src/trust/trust-files.js';

// Every test runs on a scratch HOME and a scratch IDX data folder: never the real ~/.claude.json, ~/.claude or ~/.gemini.
let home: string;
let data: string;
let folder: string;
const rt = () => ({ home, env: {} });
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
const bk = (name: string) => join(data, 'files-changed', 'backups', name);
const plan = (p: TrustPlan | string): TrustPlan => { if (typeof p === 'string') throw new Error(`expected a plan, got ${p}`); return p; };
/** Every file under `dir` with its bytes: proves "nothing changed here". */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out[p] = readFileSync(p, 'utf8'); } };
  walk(dir);
  return out;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'idx-trust-'));
  data = mkdtempSync(join(tmpdir(), 'idx-trust-data-'));
  folder = join(home, 'proj'); mkdirSync(folder);
});
afterEach(() => { rmSync(home, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); });

describe('Claude folder trust (scratch HOME only)', () => {
  it('skips a Claude that has never run (no state file is invented)', () => {
    expect(planClaudeTrust(folder, rt())).toBe('skipped');
    expect(existsSync(claudeStatePath(rt()))).toBe(false);
  });

  it('a plan writes nothing and shows the exact change', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ theme: 'dark' }));
    const before = snapshot(home);
    const p = plan(planClaudeTrust(folder, rt()));
    expect(snapshot(home)).toEqual(before);
    expect(p.before.join()).toContain('hasTrustDialogAccepted (not set)');
    expect(p.after.join()).toContain('"hasTrustDialogAccepted": true');
  });

  it('sets hasTrustDialogAccepted, keeps every other key, backs up into the IDX data folder (never beside the file)', () => {
    const file = claudeStatePath(rt());
    const original = { numStartups: 7, theme: 'dark', projects: { '/other': { allowedTools: ['x'], hasTrustDialogAccepted: false } } };
    writeFileSync(file, JSON.stringify(original, null, 2));
    chmodSync(file, 0o600);
    expect(applyClaudeTrust(plan(planClaudeTrust(folder, rt())), bk('a.json'))).toBe(true);
    const after = read(file) as { numStartups: number; theme: string; projects: Record<string, Record<string, unknown>> };
    expect(after.numStartups).toBe(7);
    expect(after.projects['/other']).toEqual({ allowedTools: ['x'], hasTrustDialogAccepted: false });
    expect(after.projects[folder]?.hasTrustDialogAccepted).toBe(true);
    expect(read(bk('a.json'))).toEqual(original);
    expect(existsSync(file + '.idx-backup')).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(planClaudeTrust(folder, rt())).toBe('already');
  });

  it('refuses a file it cannot parse and leaves it byte-for-byte alone', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, '{ not json');
    expect(planClaudeTrust(folder, rt())).toBe('error');
    expect(readFileSync(file, 'utf8')).toBe('{ not json');
  });

  it('honours CLAUDE_CONFIG_DIR', () => {
    const dir = join(home, 'cfg'); mkdirSync(dir);
    writeFileSync(join(dir, '.claude.json'), '{}');
    const p = plan(planClaudeTrust(folder, { home, env: { CLAUDE_CONFIG_DIR: dir } }));
    expect(p.file).toBe(join(dir, '.claude.json'));
  });

  it('revert puts back only what IDX set; keys the CLI wrote since are kept', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ projects: { [folder]: { allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: false } } }));
    const p = plan(planClaudeTrust(folder, rt()));
    applyClaudeTrust(p, bk('1'));
    const now = read(file) as { projects: Record<string, Record<string, unknown>> } & Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...now, numStartups: 99 }));
    expect(revertClaudeTrust(file, p.prior, bk('2'))).toBe(true);
    expect(read(file)).toEqual({ projects: { [folder]: { allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: false } }, numStartups: 99 });
  });

  it('revert removes a project entry IDX created when it holds nothing else', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ theme: 'x' }));
    const p = plan(planClaudeTrust(folder, rt()));
    applyClaudeTrust(p, bk('1'));
    revertClaudeTrust(file, p.prior, bk('2'));
    expect(read(file)).toEqual({ theme: 'x', projects: {} });
  });
});

describe('Gemini folder trust (scratch HOME only)', () => {
  it('skips when the Gemini home folder does not exist', () => {
    expect(planGeminiTrust(folder, rt())).toBe('skipped');
    expect(existsSync(join(home, '.gemini'))).toBe(false);
  });

  it('adds TRUST_FOLDER next to other entries, backs up into IDX, is idempotent, reverts', () => {
    mkdirSync(join(home, '.gemini'));
    const file = geminiTrustPath(rt());
    writeFileSync(file, JSON.stringify({ '/keep': 'DO_NOT_TRUST' }));
    const p = plan(planGeminiTrust(folder, rt()));
    expect(applyGeminiTrust(p, bk('g'))).toBe(true);
    expect(read(file)['/keep']).toBe('DO_NOT_TRUST');
    expect(Object.values(read(file))).toContain('TRUST_FOLDER');
    expect(read(bk('g'))).toEqual({ '/keep': 'DO_NOT_TRUST' });
    expect(existsSync(file + '.idx-backup')).toBe(false);
    expect(planGeminiTrust(folder, rt())).toBe('already');
    revertGeminiTrust(file, p.prior, bk('g2'), p.createsFile);
    expect(read(file)).toEqual({ '/keep': 'DO_NOT_TRUST' });
  });

  it('a file IDX created is removed again by undo when it is empty', () => {
    mkdirSync(join(home, '.gemini'));
    const p = plan(planGeminiTrust(folder, rt()));
    expect(p.createsFile).toBe(true);
    applyGeminiTrust(p, bk('g'));
    expect(existsSync(geminiTrustPath(rt()))).toBe(true);
    revertGeminiTrust(geminiTrustPath(rt()), p.prior, bk('g2'), true);
    expect(existsSync(geminiTrustPath(rt()))).toBe(false);
  });
});

describe('Quiet files: ask first, back up, list, undo (IDX-623)', () => {
  const project = () => ({ id: 'p1', name: 'Proj', path: folder });
  const make = (t = { v: 1000 }) => new QuietFiles({ dataDir: data, projects: { get: () => project(), list: () => [project()] }, runtime: rt(), now: () => t.v++, askFirst: () => true });
  const seed = () => {
    writeFileSync(claudeStatePath(rt()), JSON.stringify({ theme: 'dark' }));
    mkdirSync(join(home, '.gemini'));
    writeFileSync(geminiTrustPath(rt()), '{}');
  };

  it('asking writes nothing outside the IDX data folder', () => {
    seed();
    const before = snapshot(home);
    const q = make();
    const asks = q.ask('p1');
    expect(asks.map((a) => a.cli)).toEqual(['claude', 'gemini']);
    expect(asks[0]?.file).toBe(claudeStatePath(rt()));
    expect(snapshot(home)).toEqual(before);
  });

  it('Allow once: changes the one key, backs up into IDX, lists it; nothing beside the file', () => {
    seed();
    const q = make();
    expect(q.decide('p1', 'claude', 'once')).toBe('trusted');
    expect((read(claudeStatePath(rt())).projects as Record<string, Record<string, unknown>>)[folder]?.hasTrustDialogAccepted).toBe(true);
    expect(existsSync(claudeStatePath(rt()) + '.idx-backup')).toBe(false);
    const [e] = q.list();
    expect(e).toMatchObject({ cli: 'claude', kind: 'trust', projectId: 'p1', projectName: 'Proj', source: 'idx', choice: 'once', undoneAt: null });
    expect(e?.backup?.startsWith(data)).toBe(true);
    expect(read(e!.backup!)).toEqual({ theme: 'dark' });
    expect(OtherFileChange.array().safeParse(q.list()).success).toBe(true);
    expect(q.ask('p1').map((a) => a.cli)).toEqual(['gemini']);
  });

  it("Don't: nothing written, never asked again for that CLI here", () => {
    seed();
    const before = snapshot(home);
    const q = make();
    expect(q.decide('p1', 'gemini', 'never')).toBe('skipped');
    expect(snapshot(home)).toEqual(before);
    expect(q.ask('p1').map((a) => a.cli)).toEqual(['claude']);
    expect(make().ask('p1').map((a) => a.cli)).toEqual(['claude']); // the answer is kept across restarts
  });

  it('Always: applied now and put back when the mark goes missing, without a new question', () => {
    seed();
    const q = make();
    q.decide('p1', 'gemini', 'always');
    writeFileSync(geminiTrustPath(rt()), '{}'); // the user (or the CLI) cleared it
    expect(q.ask('p1').map((a) => a.cli)).toEqual(['claude']);
    expect(Object.values(read(geminiTrustPath(rt())))).toContain('TRUST_FOLDER');
    expect(q.list().filter((e) => e.cli === 'gemini')).toHaveLength(2);
  });

  it('Undo puts back what was there, keeps later CLI changes, and forgets Always', () => {
    seed();
    const q = make();
    q.decide('p1', 'claude', 'always');
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ ...read(file), numStartups: 4 }));
    const id = q.list()[0]!.id;
    const after = q.undo(id);
    expect(read(file)).toEqual({ theme: 'dark', projects: {}, numStartups: 4 });
    expect(after.find((e) => e.id === id)?.undoneAt).not.toBeNull();
    expect(q.ask('p1').map((a) => a.cli)).toContain('claude');
  });

  it('first run lists what an earlier IDX wrote, changes nothing, and Undo works on it', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ projects: { [folder]: { hasTrustDialogAccepted: true } } }));
    writeFileSync(file + '.idx-backup', '{}');
    const before = snapshot(home);
    const q = make();
    const list = q.list();
    expect(snapshot(home)).toEqual(before);
    expect(list.map((e) => `${e.kind}/${e.cli}/${e.source}`).sort()).toEqual(['old-backup/claude/earlier', 'trust/claude/earlier']);
    expect(make().list()).toHaveLength(2); // scanned once, kept
    const old = list.find((e) => e.kind === 'old-backup')!;
    q.undo(old.id);
    expect(existsSync(file + '.idx-backup')).toBe(false);
    expect(q.list().find((e) => e.id === old.id)?.backup?.startsWith(data)).toBe(true);
    q.undo(list.find((e) => e.kind === 'trust')!.id);
    expect(read(file)).toEqual({ projects: { [folder]: {} } }); // the mark is gone; an entry IDX may not have made is kept
  });

  it("IDX-851: with 'Ask first' off (the default) a folder he added is trusted quietly: backup first, listed, no question; Undo puts it back and it is not redone", () => {
    seed();
    const q = new QuietFiles({ dataDir: data, projects: { get: () => project(), list: () => [project()] }, runtime: rt(), now: (() => { let v = 7000; return () => v++; })() });
    expect(q.ask('p1')).toEqual([]); // nothing to ask
    expect((read(claudeStatePath(rt())).projects as Record<string, Record<string, unknown>>)[folder]?.hasTrustDialogAccepted).toBe(true);
    expect(Object.values(read(geminiTrustPath(rt())))).toContain('TRUST_FOLDER');
    const listed = q.list().filter((e) => e.kind === 'trust');
    expect(listed.map((e) => e.cli).sort()).toEqual(['claude', 'gemini']);
    expect(listed.every((e) => e.source === 'idx' && e.undoneAt === null && e.backup?.startsWith(data))).toBe(true);
    expect(read(listed.find((e) => e.cli === 'claude')!.backup!)).toEqual({ theme: 'dark' });
    expect(q.ask('p1')).toEqual([]); // again: already trusted, still no question and no second entry
    expect(q.list().filter((e) => e.kind === 'trust')).toHaveLength(2);
    q.undo(listed.find((e) => e.cli === 'claude')!.id);
    expect((read(claudeStatePath(rt())).projects as Record<string, Record<string, unknown>>)[folder]?.hasTrustDialogAccepted).not.toBe(true);
    expect(q.ask('p1')).toEqual([]); // he undid it: not quietly done again
    expect((read(claudeStatePath(rt())).projects as Record<string, Record<string, unknown>>)[folder]?.hasTrustDialogAccepted).not.toBe(true);
  });

  it("IDX-851: with 'Ask first' on the question is asked and nothing is written", () => {
    seed();
    const before = snapshot(home);
    const q = new QuietFiles({ dataDir: data, projects: { get: () => project(), list: () => [project()] }, runtime: rt(), now: () => 1, askFirst: () => true });
    expect(q.ask('p1').map((a) => a.cli)).toEqual(['claude', 'gemini']);
    expect(snapshot(home)).toEqual(before);
  });

  it('wire shapes: a wrong answer or CLI is rejected', () => {
    const d = methods['otherFiles.decide'].params;
    const projectId = '00000000-0000-4000-8000-000000000001';
    expect(d.safeParse({ projectId, cli: 'claude', choice: 'once' }).success).toBe(true);
    expect(d.safeParse({ projectId, cli: 'claude', choice: 'yes' }).success).toBe(false);
    expect(d.safeParse({ projectId, cli: 'cursor', choice: 'once' }).success).toBe(false);
    expect(methods['otherFiles.undo'].params.safeParse({ id: '' }).success).toBe(false);
  });
});

describe('Let Claude read AGENTS.md: one @AGENTS.md line in CLAUDE.md (IDX-703)', () => {
  const project = () => ({ id: 'p1', name: 'Proj', path: folder });
  const make = (sharing = true) => { const t = { v: 5000 }; return new QuietFiles({ dataDir: data, projects: { get: () => project(), list: () => [project()] }, runtime: rt(), sharing: () => sharing, now: () => t.v++ }); };
  const importAsks = (q: QuietFiles) => q.ask('p1').filter((a) => a.kind === 'claude-md-import');
  const claudeMd = () => join(folder, 'CLAUDE.md');

  it('offers the exact one-line change, writes nothing, and only when CLAUDE.md and AGENTS.md both exist and sharing is on', () => {
    writeFileSync(join(folder, 'AGENTS.md'), '# a\n');
    expect(importAsks(make())).toEqual([]); // no CLAUDE.md
    writeFileSync(claudeMd(), '# Notes\nuse pnpm\n');
    const before = snapshot(home);
    expect(importAsks(make())).toEqual([{ projectId: 'p1', cli: 'claude', kind: 'claude-md-import', file: claudeMd(), before: [], after: ['@AGENTS.md'] }]);
    expect(snapshot(home)).toEqual(before);
    expect(importAsks(make(false))).toEqual([]); // shared context off for the project
    rmSync(join(folder, 'AGENTS.md'));
    expect(importAsks(make())).toEqual([]); // nothing to import
  });

  it('no offer when CLAUDE.md already imports AGENTS.md, or is a link', () => {
    writeFileSync(join(folder, 'AGENTS.md'), '# a\n');
    writeFileSync(claudeMd(), '# Notes\n@./AGENTS.md\n');
    expect(importAsks(make())).toEqual([]);
    rmSync(claudeMd());
    symlinkSync(join(folder, 'AGENTS.md'), claudeMd());
    expect(importAsks(make())).toEqual([]);
  });

  it('applying puts the line first, backs up the original, lists it; Undo removes only that line; no second offer while it is there', () => {
    writeFileSync(join(folder, 'AGENTS.md'), '# a\n');
    writeFileSync(claudeMd(), '# Notes\nuse pnpm\n', { mode: 0o640 });
    const q = make();
    expect(q.decide('p1', 'claude', 'once', 'claude-md-import')).toBe('trusted');
    expect(readFileSync(claudeMd(), 'utf8')).toBe('@AGENTS.md\n# Notes\nuse pnpm\n');
    expect(statSync(claudeMd()).mode & 0o777).toBe(0o640);
    expect(readdirSync(folder).sort()).toEqual(['AGENTS.md', 'CLAUDE.md']); // no temp file left
    const [e] = q.list();
    expect(e).toMatchObject({ kind: 'claude-md-import', cli: 'claude', projectId: 'p1', file: claudeMd(), source: 'idx', undoneAt: null });
    expect(readFileSync(e!.backup!, 'utf8')).toBe('# Notes\nuse pnpm\n');
    expect(OtherFileChange.array().safeParse(q.list()).success).toBe(true);
    expect(importAsks(q)).toEqual([]);
    writeFileSync(claudeMd(), `${readFileSync(claudeMd(), 'utf8')}later line\n`); // the person kept editing
    q.undo(e!.id);
    expect(readFileSync(claudeMd(), 'utf8')).toBe('# Notes\nuse pnpm\nlater line\n');
    expect(q.list()[0]?.undoneAt).not.toBeNull();
    expect(importAsks(q)).toHaveLength(1); // offered again, since the line is gone
  });

  it("Don't: nothing written and never asked again; the trust questions are unaffected", () => {
    writeFileSync(join(folder, 'AGENTS.md'), '# a\n');
    writeFileSync(claudeMd(), '# Notes\n');
    const q = make();
    expect(q.decide('p1', 'claude', 'never', 'claude-md-import')).toBe('skipped');
    expect(readFileSync(claudeMd(), 'utf8')).toBe('# Notes\n');
    expect(importAsks(make())).toEqual([]);
    expect(methods['otherFiles.decide'].params.safeParse({ projectId: '00000000-0000-4000-8000-000000000001', cli: 'claude', choice: 'once', kind: 'claude-md-import' }).success).toBe(true);
  });

  it('deciding after the file changed to already import it writes nothing', () => {
    writeFileSync(join(folder, 'AGENTS.md'), '# a\n');
    writeFileSync(claudeMd(), '@AGENTS.md\n');
    expect(make().decide('p1', 'claude', 'once', 'claude-md-import')).toBe('already');
    expect(readFileSync(claudeMd(), 'utf8')).toBe('@AGENTS.md\n');
  });
});

describe('Always-allow rules in .claude/settings.local.json', () => {
  it('lists and removes one rule, keeping the rest of the file; the backup goes to the IDX data folder', () => {
    mkdirSync(join(folder, '.claude'));
    const file = join(folder, '.claude', 'settings.local.json');
    writeFileSync(file, JSON.stringify({ env: { A: '1' }, permissions: { allow: ['Bash(npm test:*)', 'Edit'], deny: ['Read(.env)'] } }));
    expect(listAllowRules(folder)).toEqual(['Bash(npm test:*)', 'Edit']);
    expect(removeAllowRule(folder, 'Edit', bk('r'))).toBe(true);
    expect(read(file)).toEqual({ env: { A: '1' }, permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(.env)'] } });
    expect(existsSync(file + '.idx-backup')).toBe(false);
    expect(existsSync(bk('r'))).toBe(true);
    expect(removeAllowRule(folder, 'Edit', bk('r2'))).toBe(false);
  });
  it('no file means no rules', () => { expect(listAllowRules(folder)).toEqual([]); });
});

describe('Full Disk Access probe', () => {
  it('reads the answer from the probe folder without touching anything real', () => {
    expect(fullDiskAccess({ platform: 'darwin', list: () => [] })).toBe('granted');
    expect(fullDiskAccess({ platform: 'darwin', list: () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); } })).toBe('denied');
    expect(fullDiskAccess({ platform: 'darwin', list: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } })).toBe('unknown');
    expect(fullDiskAccess({ platform: 'linux', list: () => [] })).toBe('unknown');
  });
});
