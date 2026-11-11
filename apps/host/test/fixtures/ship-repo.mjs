// IDX-1166 lane C: the scratch repository every ship test and live check uses. Nothing here ever talks to a network or to the real GitHub.
//   <scratch>/repo         git init, branch main, 2 commits, `.gitattributes` with one `linguist-generated` file, an untracked `.env` and an untracked `notes.txt`
//   <scratch>/remote.git   a LOCAL bare repository; `origin` = file://<scratch>/remote.git; origin/HEAD -> main
//   <scratch>/bin/gh       a tiny wrapper that runs apps/host/test/fixtures/fake-gh.mjs with FAKE_GH_DIR=<scratch> (put it in the host as the gh program)
//   <scratch>/gh-state.json, <scratch>/gh-calls.jsonl   the fake gh's answers and the record of every call it got
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The environment every fixture git command (and the host under test) runs with: no global or system git settings, no signing, no prompts. */
export const gitEnv = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: '2026-11-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T10:00:00Z' };

/**
 * @param {{ scratch?: string, identity?: boolean }} [opts]  `identity: false` leaves the repository with no user name and email.
 * @returns {{ scratch: string, repo: string, remote: string, bin: string, ghBinary: string, statePath: string, callsPath: string, env: Record<string,string>,
 *   git: (args: string[], cwd?: string) => string, gh: (patch: Record<string, unknown>) => void, ghCalls: () => Array<{ argv: string[], cwd: string, stdin: string }>, cleanup: () => void }}
 */
export function makeShipRepo(opts = {}) {
  const scratch = realpathSync(opts.scratch ?? mkdtempSync(join(tmpdir(), 'idx-ship-')));
  const repo = join(scratch, 'repo');
  const remote = join(scratch, 'remote.git');
  const env = { ...process.env, ...gitEnv };
  const git = (args, cwd = repo) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  mkdirSync(repo, { recursive: true });
  git(['init', '-q', '-b', 'main'], repo);
  if (opts.identity !== false) { git(['config', 'user.name', 'Ship Fixture']); git(['config', 'user.email', 'ship@example.com']); }
  git(['config', 'commit.gpgsign', 'false']);
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, 'gen'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), '# Ship fixture\n');
  writeFileSync(join(repo, 'src', 'a.txt'), 'one\ntwo\nthree\n');
  writeFileSync(join(repo, 'src', 'b.txt'), 'alpha\nbeta\n');
  writeFileSync(join(repo, 'gen', 'out.js'), '// generated\n');
  writeFileSync(join(repo, '.gitattributes'), 'gen/out.js linguist-generated\n');
  // The setup commits carry their own author, so a repository left with no name and email of its own (`identity: false`) can still be made.
  const commit = (message) => git(['-c', 'user.name=Ship Fixture', '-c', 'user.email=ship@example.com', 'commit', '-q', '-m', message]);
  git(['add', '.']);
  commit('First commit');
  writeFileSync(join(repo, 'README.md'), '# Ship fixture\n\nA scratch repository.\n');
  git(['add', '.']);
  commit('Second commit');
  git(['init', '-q', '--bare', '-b', 'main', remote], scratch);
  git(['remote', 'add', 'origin', `file://${remote}`]);
  git(['push', '-q', '-u', 'origin', 'main']);
  git(['fetch', '-q', 'origin']);
  git(['remote', 'set-head', 'origin', 'main']);
  // Not from the chat, not committed: the files the T3 lesson is about.
  writeFileSync(join(repo, '.env'), 'API_TOKEN=placeholder-not-a-real-secret\n');
  writeFileSync(join(repo, 'notes.txt'), 'my own notes\n');

  const bin = join(scratch, 'bin');
  mkdirSync(bin, { recursive: true });
  const ghBinary = join(bin, 'gh');
  writeFileSync(ghBinary, `#!/bin/sh\nFAKE_GH_DIR='${scratch}' exec '${process.execPath}' '${join(here, 'fake-gh.mjs')}' "$@"\n`);
  chmodSync(ghBinary, 0o755);
  const statePath = join(scratch, 'gh-state.json');
  const callsPath = join(scratch, 'gh-calls.jsonl');
  writeFileSync(statePath, `${JSON.stringify({ auth: true, visibility: 'private', pr: null, checks: [], logs: {}, nextPr: 894 }, null, 2)}\n`);
  writeFileSync(callsPath, '');

  return {
    scratch, repo, remote, bin, ghBinary, statePath, callsPath, env, git,
    /** Change what the fake gh answers (shallow merge into gh-state.json). */
    gh: (patch) => { writeFileSync(statePath, `${JSON.stringify({ ...JSON.parse(readFileSync(statePath, 'utf8')), ...patch }, null, 2)}\n`); },
    ghCalls: () => (existsSync(callsPath) ? readFileSync(callsPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    cleanup: () => { rmSync(scratch, { recursive: true, force: true }); },
  };
}
