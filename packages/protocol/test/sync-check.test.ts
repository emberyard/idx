import { describe, expect, it } from 'vitest';
import { LABS, finishedLab } from '../src/config.js';
import { SYNC_CHECK } from '../src/config-sync-check.js';
import { chatMissesPr, githubBase, gitLogArgs, keysIn, lacksKey, mergedKeys, parseGitLog, prNumberOf, undocumentedCode, type SyncCommit } from '../src/sync-check.js';

const RS = '\u001e';
const FS = '\u001f';
const c = (subject: string, files: string[] = [], at = 1_000): SyncCommit => ({ sha: 'a'.repeat(40), at, subject, files });

describe('Sync check rules (IDX-520)', () => {
  it('is finished, so it is not a Labs switch', () => {
    expect(finishedLab(SYNC_CHECK.labId)).toBe(true);
    expect(LABS.features.find((f) => f.id === SYNC_CHECK.labId)).toBeUndefined();
  });

  it('asks git for first-parent history only, with a since date and a cap', () => {
    const a = gitLogArgs('origin/main', Date.UTC(2026, 9, 1));
    expect(a).toContain('--first-parent');
    expect(a).toContain('--name-only');
    expect(a).toContain(`--max-count=${SYNC_CHECK.maxCommits}`);
    expect(a.join(' ')).toContain('--since=2026-10-01T00:00:00.000Z');
    expect(a.some((x) => /^(push|commit|merge|reset|checkout|fetch)$/.test(x))).toBe(false);
  });

  it('parses a git log with files, without files, and drops a record of the wrong shape', () => {
    const out = [
      `${RS}${'a'.repeat(40)}${FS}1700000000${FS}IDX-1: one (#12)\n\napps/host/a.ts\ndocs/x.md\n`,
      `${RS}${'b'.repeat(40)}${FS}1700000100${FS}no files\n`,
      `${RS}not-a-sha${FS}1700000200${FS}bad\n`,
      `${RS}${'c'.repeat(40)}${FS}notatime${FS}bad time\n`,
      `${RS}garbage`,
    ].join('');
    const r = parseGitLog(out);
    expect(r.map((x) => x.subject)).toEqual(['IDX-1: one (#12)', 'no files']);
    expect(r[0]).toMatchObject({ at: 1_700_000_000_000, files: ['apps/host/a.ts', 'docs/x.md'] });
    expect(r[1]!.files).toEqual([]);
    expect(parseGitLog('')).toEqual([]);
  });

  it('IDX-1715: keeps a SHA-256 (64 hex) commit id and drops a 65-hex one', () => {
    const out = `${RS}${'d'.repeat(64)}${FS}1700000000${FS}IDX-2: sha256${RS}${'e'.repeat(65)}${FS}1700000100${FS}too long\n`;
    expect(parseGitLog(out).map((x) => x.sha)).toEqual(['d'.repeat(64)]);
  });

  it('finds ticket keys on word boundaries only', () => {
    expect(keysIn('IDX-520: x (ROS-12, #7) and idx-9 and XIDX-1y and ABC-0')).toEqual(['IDX-520', 'ROS-12']);
    expect(keysIn('Merge pull request #5 from o/feat/IDX-520-sync')).toEqual(['IDX-520']);
  });

  it('reads the pull request number of a squash or merge subject', () => {
    expect(prNumberOf('IDX-1: x (#504)')).toBe(504);
    expect(prNumberOf('Merge pull request #77 from a/b')).toBe(77);
    expect(prNumberOf('IDX-1: mentions (#5) mid-line and more')).toBeNull();
    expect(prNumberOf('plain')).toBeNull();
  });

  it('builds a GitHub base only for github.com remotes and drops credentials', () => {
    expect(githubBase('https://github.com/emberyard/idx.git')).toBe('https://github.com/emberyard/idx');
    expect(githubBase('git@github.com:emberyard/idx.git')).toBe('https://github.com/emberyard/idx');
    expect(githubBase('https://user:tok@github.com/emberyard/idx')).toBe('https://github.com/emberyard/idx');
    expect(githubBase('https://gitlab.com/a/b.git')).toBeNull();
    expect(githubBase(null)).toBeNull();
    expect(githubBase('https://evil.example/github.com/a/b')).toBeNull();
  });

  it('commit-no-key: flags a subject with no key, leaves a branch sync and the first commit alone', () => {
    expect(lacksKey(c('fix the sidebar (#9)'))).toBe(true);
    expect(lacksKey(c('IDX-9: fix the sidebar (#9)'))).toBe(false);
    expect(lacksKey(c('Merge pull request #5 from o/feat/IDX-520-x'))).toBe(false);
    expect(lacksKey(c("Merge branch 'main' into feat/x"))).toBe(false);
    expect(lacksKey(c('Initial commit'))).toBe(false);
  });

  it('docs-missing: code under apps/ with no docs or changelog fires; tests, Markdown, docs, changelog and non-behaviour types do not', () => {
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/src/a.ts', 'apps/renderer/src/b.tsx']))).toBe(2);
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/src/a.ts', 'apps/host/src/a.test.ts']))).toBe(1);
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/test/a.ts', 'apps/renderer/README.md']))).toBe(0);
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/src/a.ts', 'docs/DEVELOPING.md']))).toBe(0);
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/src/a.ts', 'packages/protocol/changelog.d/IDX-1.json']))).toBe(0);
    expect(undocumentedCode(c('IDX-1: feature', ['apps/host/src/a.ts', 'packages/protocol/src/changelog.ts']))).toBe(0);
    expect(undocumentedCode(c('IDX-1: feature', ['packages/protocol/src/a.ts', 'scripts/live/x.mjs']))).toBe(0);
    expect(undocumentedCode(c('chore: bump', ['apps/host/src/a.ts']))).toBe(0);
    expect(undocumentedCode(c('IDX-1: docs: reword', ['apps/host/src/a.ts']))).toBe(0);
    expect(undocumentedCode(c("Merge branch 'main' into x", ['apps/host/src/a.ts']))).toBe(0);
  });

  it('chat-no-pr: needs a key, changed files, no PR, not working, and quiet long enough', () => {
    const now = 10 * SYNC_CHECK.chatQuietMs;
    const base = { ticketKey: 'IDX-1', filesChanged: 2, hasPr: false, working: false, lastActivityAt: now - SYNC_CHECK.chatQuietMs };
    expect(chatMissesPr(base, now)).toBe(true);
    expect(chatMissesPr({ ...base, ticketKey: null }, now)).toBe(false);
    expect(chatMissesPr({ ...base, filesChanged: 0 }, now)).toBe(false);
    expect(chatMissesPr({ ...base, hasPr: true }, now)).toBe(false);
    expect(chatMissesPr({ ...base, working: true }, now)).toBe(false);
    expect(chatMissesPr({ ...base, lastActivityAt: now - SYNC_CHECK.chatQuietMs + 1 }, now)).toBe(false);
  });

  it('lists each merged ticket key once, with the newest commit that carries it', () => {
    const r = mergedKeys([c('IDX-1: a', [], 10), c('IDX-2 and IDX-1: b', [], 30), c('no key', [], 20)]);
    expect(r.map((x) => [x.key, x.commit.at])).toEqual([['IDX-2', 30], ['IDX-1', 30]]);
  });
});
