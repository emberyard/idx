// IDX-868: what a remote box receives, built WITHOUT touching the agent's real index or branch.
// The worktree (tracked changes plus untracked, not-ignored files) is staged into a TEMPORARY index and written as a git tree.
// That one tree hash names exactly what was tested; the ledger records it with the commit, so every run is auditable.
// From the tree we make either a full tarball (upload transport) or a binary patch against a snapshot's base tree (snapshot transport).
// Excluded paths (big doc images) and secret-looking files are removed from the temporary index first.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const gitIn = (root, args, { env, input, buffer } = {}) =>
  execFileSync('git', ['-C', root, ...args], {
    env: { ...process.env, ...env },
    input,
    encoding: buffer ? undefined : 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

/** Pathspecs that drop excluded and secret-looking files. Globs use git's :(glob) magic. */
export function dropSpecs(cfg) {
  return [...cfg.excludeGlobs, ...cfg.secretFileGlobs].map((g) => `:(glob)${g}`);
}

/**
 * Stage `source` into a temporary index and return its tree hash.
 * source = 'worktree' (tracked edits + untracked files, .gitignore respected) or any commit-ish (e.g. origin/main).
 */
export function stageTree(root, cfg, source = 'worktree') {
  const dir = mkdtempSync(join(tmpdir(), 'idx-remote-index-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    gitIn(root, ['read-tree', source === 'worktree' ? 'HEAD' : source], { env });
    if (source === 'worktree') gitIn(root, ['add', '-A', '--', '.'], { env });
    gitIn(root, ['rm', '-r', '--cached', '--quiet', '--ignore-unmatch', '--', ...dropSpecs(cfg)], { env });
    const tree = gitIn(root, ['write-tree'], { env }).trim();
    const files = gitIn(root, ['ls-files'], { env }).split('\n').filter(Boolean).length;
    return { tree, files };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Raw tar of a tree (git archive takes a tree). */
export function tarOfTree(root, tree) {
  return gitIn(root, ['archive', '--format=tar', tree], { buffer: true });
}

/** Binary-safe patch from one tree to another (renames off so `git apply` needs no history). */
export function patchBetween(root, fromTree, toTree) {
  return gitIn(root, ['diff', '--binary', '--full-index', '--no-renames', '--no-color', '--no-ext-diff', fromTree, toTree], { buffer: true });
}

export function changedFiles(root, fromTree, toTree) {
  return gitIn(root, ['diff', '--name-only', '--no-renames', fromTree, toTree]).split('\n').filter(Boolean);
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** True if any secret appears verbatim in the bytes. Used on the uncompressed tar and on the patch before anything leaves the Mac. */
export function containsSecret(buf, secrets) {
  return secrets.some((s) => s && s.length >= 8 && buf.indexOf(Buffer.from(s)) !== -1);
}

/** Everything the upload transport needs: the gzip of the worktree tree, plus its hashes. */
export function buildUpload(root, cfg, secrets) {
  const t0 = Date.now();
  const { tree, files } = stageTree(root, cfg, 'worktree');
  const tar = tarOfTree(root, tree);
  if (containsSecret(tar, secrets)) throw new Error('refusing to upload: a secret appears inside the worktree files. Remove it first.');
  const gz = gzipSync(tar, { level: 6 });
  return { tree, files, bytes: gz, rawBytes: tar.length, sha256: sha256(gz), packMs: Date.now() - t0 };
}

/** The snapshot transport: patch from the snapshot's base tree to the worktree tree. */
export function buildPatch(root, cfg, secrets, baseTree) {
  const t0 = Date.now();
  const { tree, files } = stageTree(root, cfg, 'worktree');
  const tar = tarOfTree(root, tree);
  if (containsSecret(tar, secrets)) throw new Error('refusing to upload: a secret appears inside the worktree files. Remove it first.');
  const patch = patchBetween(root, baseTree, tree);
  if (containsSecret(patch, secrets)) throw new Error('refusing to upload: a secret appears inside the patch.');
  const changed = changedFiles(root, baseTree, tree);
  const gz = gzipSync(patch, { level: 6 });
  return { tree, files, baseTree, bytes: gz, rawBytes: patch.length, sha256: sha256(patch), changed, lockfileChanged: changed.includes('pnpm-lock.yaml'), packMs: Date.now() - t0 };
}

/** Hidden-ref transport (measured, not the default): a commit of the worktree tree pushed to refs/idx/check/<run>; no branch, no CI. */
export function commitTree(root, tree, parent, message) {
  return gitIn(root, ['commit-tree', tree, '-p', parent, '-m', message], {
    env: { GIT_AUTHOR_NAME: 'idx remote', GIT_AUTHOR_EMAIL: 'remote@idx.invalid', GIT_COMMITTER_NAME: 'idx remote', GIT_COMMITTER_EMAIL: 'remote@idx.invalid' },
  }).trim();
}

export function repoInfo(root) {
  const g = (...a) => { try { return gitIn(root, a).trim(); } catch { return ''; } };
  const remote = g('remote', 'get-url', 'origin');
  return {
    branch: g('rev-parse', '--abbrev-ref', 'HEAD'),
    commit: g('rev-parse', 'HEAD'),
    originMain: g('rev-parse', 'origin/main'),
    repo: remote.replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '') || remote,
    dirty: g('status', '--porcelain').length > 0,
  };
}
