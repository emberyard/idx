import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fullDiskAccess } from '../src/trust/macos.js';
import { claudeStatePath, geminiTrustPath, listAllowRules, removeAllowRule, trustClaudeFolder, trustGeminiFolder } from '../src/trust/trust-files.js';

let home: string;
let folder: string;
const rt = () => ({ home, env: {} });
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'idx-trust-')); folder = join(home, 'proj'); mkdirSync(folder); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('Claude folder trust (temp HOME only)', () => {
  it('skips a Claude that has never run (no state file is invented)', () => {
    expect(trustClaudeFolder(folder, rt())).toBe('skipped');
    expect(existsSync(claudeStatePath(rt()))).toBe(false);
  });

  it('sets hasTrustDialogAccepted, keeps every other key, backs up the old file, and is idempotent', () => {
    const file = claudeStatePath(rt());
    const original = { numStartups: 7, theme: 'dark', projects: { '/other': { allowedTools: ['x'], hasTrustDialogAccepted: false } } };
    writeFileSync(file, JSON.stringify(original, null, 2));
    chmodSync(file, 0o600);

    expect(trustClaudeFolder(folder, rt())).toBe('trusted');
    const after = read(file) as { numStartups: number; theme: string; projects: Record<string, Record<string, unknown>> };
    expect(after.numStartups).toBe(7);
    expect(after.theme).toBe('dark');
    expect(after.projects['/other']).toEqual({ allowedTools: ['x'], hasTrustDialogAccepted: false });
    expect(after.projects[folder]?.hasTrustDialogAccepted).toBe(true);
    expect(read(file + '.idx-backup')).toEqual(original);

    const bytes = readFileSync(file, 'utf8');
    expect(trustClaudeFolder(folder, rt())).toBe('already');
    expect(readFileSync(file, 'utf8')).toBe(bytes);
  });

  it('keeps existing per-project keys when the project already has an entry', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, JSON.stringify({ projects: { [folder]: { allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: false } } }));
    expect(trustClaudeFolder(folder, rt())).toBe('trusted');
    expect((read(file).projects as Record<string, unknown>)[folder]).toEqual({ allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: true });
  });

  it('refuses a file it cannot parse and leaves it byte-for-byte alone', () => {
    const file = claudeStatePath(rt());
    writeFileSync(file, '{ not json');
    expect(trustClaudeFolder(folder, rt())).toBe('error');
    expect(readFileSync(file, 'utf8')).toBe('{ not json');
    expect(existsSync(file + '.idx-backup')).toBe(false);
  });

  it('honours CLAUDE_CONFIG_DIR', () => {
    const dir = join(home, 'cfg'); mkdirSync(dir);
    writeFileSync(join(dir, '.claude.json'), '{}');
    expect(trustClaudeFolder(folder, { home, env: { CLAUDE_CONFIG_DIR: dir } })).toBe('trusted');
  });
});

describe('Gemini folder trust (temp HOME only)', () => {
  it('skips when the Gemini home folder does not exist', () => {
    expect(trustGeminiFolder(folder, rt())).toBe('skipped');
    expect(existsSync(join(home, '.gemini'))).toBe(false);
  });

  it('adds TRUST_FOLDER next to other entries, backs up, is idempotent', () => {
    mkdirSync(join(home, '.gemini'));
    const file = geminiTrustPath(rt());
    writeFileSync(file, JSON.stringify({ '/keep': 'DO_NOT_TRUST' }));
    expect(trustGeminiFolder(folder, rt())).toBe('trusted');
    const after = read(file);
    expect(after['/keep']).toBe('DO_NOT_TRUST');
    expect(Object.values(after)).toContain('TRUST_FOLDER');
    expect(read(file + '.idx-backup')).toEqual({ '/keep': 'DO_NOT_TRUST' });
    expect(trustGeminiFolder(folder, rt())).toBe('already');
  });

  it('creates trustedFolders.json when .gemini exists without it', () => {
    mkdirSync(join(home, '.gemini'));
    expect(trustGeminiFolder(folder, rt())).toBe('trusted');
    expect(existsSync(geminiTrustPath(rt()))).toBe(true);
  });
});

describe('Always-allow rules in .claude/settings.local.json', () => {
  it('lists and removes one rule, keeping the rest of the file', () => {
    mkdirSync(join(folder, '.claude'));
    const file = join(folder, '.claude', 'settings.local.json');
    writeFileSync(file, JSON.stringify({ env: { A: '1' }, permissions: { allow: ['Bash(npm test:*)', 'Edit'], deny: ['Read(.env)'] } }));
    expect(listAllowRules(folder)).toEqual(['Bash(npm test:*)', 'Edit']);
    expect(removeAllowRule(folder, 'Edit')).toBe(true);
    expect(read(file)).toEqual({ env: { A: '1' }, permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(.env)'] } });
    expect(removeAllowRule(folder, 'Edit')).toBe(false);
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
