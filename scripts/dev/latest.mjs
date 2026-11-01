/**
 * Ticket 773: `pnpm dev:latest`
 * Dedicated worktree ~/idx-dev-latest, detached at origin/main.
 * Does not checkout, reset or clean any other worktree.
 * `--print-plan` prints the plan and does not fetch, install, copy or start the app.
 * `--with-my-data` copies the newest installed-app backup into the IDX-dev data dir.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agePhrase, devAppRunning, installNeeded, pickNewestBackup, refusal } from './latest-plan.mjs';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const worktree = join(homedir(), 'idx-dev-latest');
const stateFile = join(homedir(), 'idx-dev-latest.state.json');
const realData = join(homedir(), 'Library/Application Support/IDX');
const devData = join(homedir(), 'Library/Application Support/IDX-dev');
const realBackups = join(realData, 'backups');

const args = process.argv.slice(2);
const printPlan = args.includes('--print-plan');
const withMyData = args.includes('--with-my-data');
const unknown = args.filter((a) => a !== '--print-plan' && a !== '--with-my-data');
if (unknown.length > 0) {
  console.error(`Unknown argument: ${unknown.join(' ')}`);
  process.exit(1);
}

function git(cwd, gitArgs) {
  return execFileSync('git', gitArgs, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function porcelain(cwd) {
  return git(cwd, ['status', '--porcelain']);
}

function isGitWorktree(dir) {
  try {
    git(dir, ['rev-parse', '--is-inside-work-tree']);
    return true;
  } catch {
    return false;
  }
}

function readState() {
  try {
    const j = JSON.parse(readFileSync(stateFile, 'utf8'));
    return typeof j.lockHash === 'string' ? j.lockHash : '';
  } catch {
    return '';
  }
}

function lockHash(dir) {
  const file = join(dir, 'pnpm-lock.yaml');
  if (!existsSync(file)) return '';
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function listBackupNames() {
  try {
    return readdirSync(realBackups);
  } catch {
    return [];
  }
}

function processLines() {
  try {
    return execFileSync('ps', ['-ax', '-o', 'command='], { encoding: 'utf8' }).split('\n');
  } catch {
    return [];
  }
}

const exists = existsSync(worktree);
const dirty = exists && isGitWorktree(worktree) ? porcelain(worktree) !== '' : false;
const notAWorktree = exists && !isGitWorktree(worktree);
const backup = withMyData ? pickNewestBackup(listBackupNames()) : null;
const running = withMyData ? devAppRunning(processLines()) : false;
const seedDest = join(devData, 'idx.db');
const writes = withMyData && backup ? [seedDest] : [];

const decision = refusal({
  worktreeExists: exists,
  dirty,
  notAWorktree,
  withMyData,
  devRunning: running,
  backup,
  realDataDir: realData,
  devDataDir: devData,
  writes,
});

let commit = '';
if (exists && !dirty && !notAWorktree) {
  try { commit = git(worktree, ['rev-parse', 'HEAD']); } catch { commit = ''; }
}
const hash = exists && !notAWorktree ? lockHash(worktree) : '';
const willInstall = !exists || installNeeded(readState(), hash);

const lines = [
  `commit: ${commit || '(after checkout of origin/main)'}`,
  `worktree: ${worktree}`,
  `fetch: origin main`,
  `checkout: origin/main`,
  `install: ${willInstall ? 'yes' : 'no'}`,
  'build: @idx/protocol @idx/host',
  `data: ${devData}`,
  withMyData && backup ? `seed: ${backup.name} (${agePhrase(Date.now() - backup.createdAt)})` : 'seed: no',
  'run: pnpm dev',
];
if (!decision.ok) lines.push(`refused: ${decision.reasons.join(' ')}`);
console.log(lines.join('\n'));
if (!decision.ok) process.exit(1);
if (printPlan) process.exit(0);

if (!exists) {
  git(repoRoot, ['fetch', 'origin', 'main']);
  git(repoRoot, ['worktree', 'add', '--detach', worktree, 'origin/main']);
} else {
  git(worktree, ['fetch', 'origin', 'main']);
  git(worktree, ['checkout', '--detach', 'origin/main']);
}

commit = git(worktree, ['rev-parse', 'HEAD']);
const short = git(worktree, ['rev-parse', '--short=7', 'HEAD']);
console.log(`commit ${commit} (${short})`);

const nextHash = lockHash(worktree);
if (installNeeded(readState(), nextHash)) {
  execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: worktree, stdio: 'inherit' });
  writeFileSync(stateFile, `${JSON.stringify({ lockHash: nextHash }, null, 2)}\n`);
}

execFileSync('pnpm', ['--filter', '@idx/protocol', '--filter', '@idx/host', 'build'], { cwd: worktree, stdio: 'inherit' });

if (withMyData && backup) {
  const age = agePhrase(Date.now() - backup.createdAt);
  console.log(`seed ${backup.name} (${age})`);
  mkdirSync(devData, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('.', '');
  for (const side of ['', '-wal', '-shm']) {
    const cur = `${seedDest}${side}`;
    if (existsSync(cur)) renameSync(cur, join(devData, `idx.db.replaced-${stamp}${side}`));
  }
  copyFileSync(join(realBackups, backup.name), seedDest);
  chmodSync(seedDest, 0o600);
}

const child = spawn('pnpm', ['dev'], {
  cwd: worktree,
  stdio: 'inherit',
  env: { ...process.env, IDX_DATA_DIR: devData },
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code, signal) => { process.exit(code ?? (signal ? 1 : 0)); });
