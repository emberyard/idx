import { describe, expect, it } from 'vitest';
import {
  WORKTREE_TASK, copyWanted, effectivePatterns, parseIncludeText, pathMatches, skipDirectory, skippedPath,
} from '../src/config-worktree.js';

describe('copy wanted', () => {
  it('a worker always wants a copy; a new chat stays in the folder; an explicit choice wins', () => {
    expect(copyWanted({ worker: true })).toBe(true);
    expect(copyWanted({ worker: true, ownCopy: false, remembered: false })).toBe(true);
    expect(copyWanted({ worker: false })).toBe(false);
    expect(copyWanted({ worker: false, remembered: undefined })).toBe(false);
    expect(copyWanted({ worker: false, remembered: true })).toBe(true);
    expect(copyWanted({ worker: false, ownCopy: false })).toBe(false);
    expect(copyWanted({ worker: false, remembered: false })).toBe(false);
    expect(copyWanted({ worker: false, ownCopy: true, remembered: false })).toBe(true);
  });
});

describe('include list', () => {
  it('matches env files and leaves lookalikes and other paths out', () => {
    expect(pathMatches('.env', '.env')).toBe(true);
    expect(pathMatches('dir/.env', '.env')).toBe(true);
    expect(pathMatches('.env.local', '.env.*')).toBe(true);
    expect(pathMatches('.env', '.env.*')).toBe(false);
    expect(pathMatches('.environment', '.env.*')).toBe(false);
    expect(pathMatches('.environment', '.env')).toBe(false);
    expect(pathMatches('config/.env', 'config/.env')).toBe(true);
    expect(pathMatches('other/.env', 'config/.env')).toBe(false);
    expect(pathMatches('secrets/a', 'secrets/**')).toBe(true);
    expect(pathMatches('secrets/a/b', 'secrets/**')).toBe(true);
    expect(pathMatches('keys.json', '**/keys.json')).toBe(true);
    expect(pathMatches('a/keys.json', '**/keys.json')).toBe(true);
  });

  it('skips comments and blanks, and refuses a path that leaves the project', () => {
    expect(parseIncludeText('# note\n\n.env\n')).toEqual({ ok: true, patterns: ['.env'] });
    expect(parseIncludeText('').ok && (parseIncludeText('') as { patterns: string[] }).patterns).toEqual([]);
    expect(parseIncludeText('../etc').ok).toBe(false);
    expect(parseIncludeText('/etc/passwd').ok).toBe(false);
    expect(parseIncludeText(`${'a'.repeat(161)}`).ok).toBe(false);
    expect(parseIncludeText(`${Array.from({ length: 41 }, (_, i) => `f${i}`).join('\n')}`).ok).toBe(false);
    expect(effectivePatterns(null)).toEqual(WORKTREE_TASK.seed.defaults);
    expect(effectivePatterns('')).toEqual([]);
    expect(effectivePatterns('not a pattern\n..')).toEqual(WORKTREE_TASK.seed.defaults);
  });

  it('enters an install folder only when a pattern names that folder', () => {
    expect(skipDirectory('node_modules', '', ['.env'])).toBe(true);
    expect(skipDirectory('node_modules', '', ['node_modules/left.js'])).toBe(false);
    expect(skipDirectory('node_modules', 'other', ['node_modules/left.js'])).toBe(true);
    expect(skippedPath('node_modules/pkg/index.js', ['.env'])).toBe(true);
    expect(skippedPath('node_modules/left.js', ['node_modules/left.js'])).toBe(false);
    expect(skipDirectory('dist', '', ['**/left.js'])).toBe(true);
  });
});
