#!/usr/bin/env node
// IDX-2063: a few work copies that agents reuse, instead of a new git worktree per ticket that nobody removes.
//   node scripts/dev/copy.mjs take feat/IDX-123-name   a free copy on that branch (made from the newest origin/dev, or the branch as it is)
//   node scripts/dev/copy.mjs done <folder>            frees it once everything is committed; the branch and its commits stay
//   node scripts/dev/copy.mjs list                     who holds which copy
// Copies are <root>/work-1 .. work-5 (IDX_COPIES_ROOT, IDX_COPIES_MAX). A copy is never deleted, reset or cleaned here: one with
// unsaved files is never handed out or freed. Installed packages stay in place, so the next ticket starts faster.
// Exit 0 done, 1 refused (with the reason), 2 usage.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.IDX_COPIES_ROOT || join(homedir(), 'idx-wt');
const MAX = Number(process.env.IDX_COPIES_MAX) || 5;
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
const refuse = (message, code = 1) => { console.error(message); process.exit(code); };

const LEASES = join(resolve(HERE, git(HERE, 'rev-parse', '--git-common-dir')), 'idx-copies');
const slots = Array.from({ length: MAX }, (_, i) => ({ name: `work-${i + 1}`, path: join(ROOT, `work-${i + 1}`), lease: join(LEASES, `work-${i + 1}.json`) }));
const holder = (slot) => { try { return JSON.parse(readFileSync(slot.lease, 'utf8')); } catch { return null; } };
const unsaved = (path) => { const out = tryGit(path, 'status', '--porcelain'); return out === null ? ['(git could not read it)'] : out.split('\n').filter(Boolean); };

function list() {
  for (const slot of slots) {
    const held = existsSync(slot.lease);
    const lease = holder(slot);
    const state = held ? `in use  ${lease?.branch ?? 'unknown'}  since ${lease?.at ?? 'unknown'}` : 'free';
    const left = existsSync(slot.path) ? unsaved(slot.path).length : 0;
    console.log(`${slot.name}  ${state}${left ? `  ${left} unsaved file(s)` : ''}`);
  }
}

function take(branch) {
  if (!/^[a-z]+\/IDX-\d+[\w.-]*$/.test(branch)) refuse('Usage: copy.mjs take feat/IDX-123-name', 2);
  const mine = slots.find((slot) => holder(slot)?.branch === branch);
  if (mine) refuse(`${branch} is already open in ${mine.path}`);
  mkdirSync(LEASES, { recursive: true });
  mkdirSync(ROOT, { recursive: true });
  git(HERE, 'fetch', '-q', 'origin', 'dev');
  for (const slot of slots) {
    // 'wx' fails when the file is there, so two agents asking at once never get the same copy.
    try { writeFileSync(slot.lease, JSON.stringify({ branch, at: new Date().toISOString() }), { flag: 'wx' }); } catch { continue; }
    try {
      if (!existsSync(slot.path)) git(HERE, 'worktree', 'add', '-q', '--detach', slot.path, 'origin/dev');
      else if (unsaved(slot.path).length) { rmSync(slot.lease); console.error(`${slot.name} has unsaved files, left alone`); continue; }
      if (tryGit(slot.path, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`)) git(slot.path, 'switch', '-q', branch);
      else git(slot.path, 'switch', '-q', '--no-track', '-c', branch, 'origin/dev');
    } catch (e) {
      rmSync(slot.lease, { force: true });
      refuse(`Could not open ${branch} in ${slot.path}: ${String(e.stderr || e.message).trim()}`);
    }
    console.log(slot.path);
    console.error('Run `pnpm install --frozen-lockfile` there first. When the work is merged or parked: node scripts/dev/copy.mjs done <folder>');
    return;
  }
  list();
  refuse(`All ${MAX} copies are in use or hold unsaved files. Finish or free one; do not make another.`);
}

function done(folder) {
  if (!folder) refuse('Usage: copy.mjs done <folder>', 2);
  const top = tryGit(resolve(folder), 'rev-parse', '--show-toplevel');
  const slot = top && slots.find((s) => existsSync(s.path) && realpathSync(s.path) === realpathSync(top));
  if (!slot) refuse(`${folder} is not one of the shared work copies; nothing changed.`);
  const left = unsaved(slot.path);
  if (left.length) refuse(`${slot.name} has unsaved files, so it stays yours:\n${left.slice(0, 20).join('\n')}`);
  // Commits made with no branch would be lost from sight when the copy moves on.
  if (!tryGit(slot.path, 'symbolic-ref', '-q', 'HEAD') && !git(slot.path, 'for-each-ref', '--contains', 'HEAD', '--count=1')) refuse(`${slot.name} has commits on no branch. Name them first: git switch -c <branch>`);
  git(slot.path, 'switch', '-q', '--detach');
  rmSync(slot.lease, { force: true });
  console.log(`${slot.name} is free`);
}

const [command, value] = process.argv.slice(2);
if (command === 'take') take(value ?? '');
else if (command === 'done') done(value);
else if (command === 'list') list();
else refuse('Usage: copy.mjs take <branch> | done <folder> | list', 2);
