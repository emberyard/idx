import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { land, classifySuite, findPinnedDocTests, KNOWN_LOAD_FLAKES } from './land.mjs';

// IDX-1638: these tests check the live requirement itself, so the live switch is ON here; the off state is in packages/protocol/test/live-switch.test.ts.
process.env.IDX_LIVE_SUITES_REQUIRED = '1';
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const scratch = mkdtempSync(join(tmpdir(), 'idx-land-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
}

function fixture() {
  const repo = mkdtempSync(join(scratch, 'repo-'));
  const wtRoot = mkdtempSync(join(scratch, 'wt-'));
  git(repo, ['init', '-b', 'main']);
  git(repo, ['config', 'user.email', 'land-test@example.com']);
  git(repo, ['config', 'user.name', 'Land Test']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['commit', '-m', 'base']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  return { repo, wtRoot };
}

function branch(repo, name, files, message) {
  git(repo, ['checkout', '-b', name, 'main']);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), text);
    git(repo, ['add', '--', path]);
  }
  git(repo, ['commit', '-m', message]);
  git(repo, ['checkout', 'main']);
}

const baseLog = `export const CHANGELOG = [
  {
    version: 'NEXT',
    headlines: [
      'One',
    ],
    improved: [
      'kept',
    ],
  },
];
`;

function headlines(lines) {
  return `export const CHANGELOG = [
  {
    version: 'NEXT',
    headlines: [
${lines.map((l) => `      '${l}',`).join('\n')}
    ],
    improved: [
      'kept',
    ],
  },
];
`;
}

async function runLand(repo, wtRoot, prs, refs, extra = {}) {
  return land({
    repo,
    prs: prs.map(String),
    localRefs: Object.fromEntries(prs.map((n, i) => [String(n), refs[i]])),
    worktreeRoot: wtRoot,
    branch: extra.branch,
    checks: false,
    live: false,
    writeSummary: true,
    common: join(scratch, 'no-common.md'),
    sessionText: 'see https://claude.ai/code/session_test',
    ...extra,
  });
}

describe('IDX-768 batch land', () => {
  it('merges clean PRs in order in a fresh worktree', async () => {
    const { repo, wtRoot } = fixture();
    branch(repo, 'a', { 'a.txt': 'A\n' }, 'IDX-604 add a');
    branch(repo, 'b', { 'b.txt': 'B\n' }, 'IDX-611 add b');
    const result = await runLand(repo, wtRoot, [604, 611], ['a', 'b'], { branch: 'integ-clean' });
    assert.equal(result.failed, false);
    assert.match(result.wt, /W-batch-/);
    assert.equal(readFileSync(join(result.wt, 'a.txt'), 'utf8'), 'A\n');
    assert.equal(readFileSync(join(result.wt, 'b.txt'), 'utf8'), 'B\n');
    assert.match(result.summary, /604, 611/);
    assert.match(result.summary, /IDX-604/);
    assert.match(result.summary, /IDX-611/);
    assert.match(result.summary, /https:\/\/claude\.ai\/code\/session_test/);
    assert.match(result.summary, /git -C .+ push -u origin integ-clean/);
    assert.match(result.summary, /gh pr create/);
    assert.doesNotMatch(result.summary, /pr merge/);
    assert.equal(readFileSync(`/tmp/land-integ-clean.md`, 'utf8'), result.summary);
  });

  it('caps changelog headlines and moves the extra into improved', async () => {
    const { repo, wtRoot } = fixture();
    mkdirSync(join(repo, 'packages/protocol/src'), { recursive: true });
    writeFileSync(join(repo, 'packages/protocol/src/changelog.ts'), baseLog);
    git(repo, ['add', 'packages/protocol/src/changelog.ts']);
    git(repo, ['commit', '-m', 'changelog base']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    branch(repo, 'ha', { 'packages/protocol/src/changelog.ts': headlines(['One', 'From A']) }, 'IDX-1 headline A');
    branch(repo, 'hb', { 'packages/protocol/src/changelog.ts': headlines(['One', 'From B', 'Extra B']) }, 'IDX-2 headline B');
    const result = await runLand(repo, wtRoot, [1, 2], ['ha', 'hb'], { branch: 'integ-log' });
    assert.equal(result.failed, false, result.notes.join('\n') + result.summary);
    const text = readFileSync(join(result.wt, 'packages/protocol/src/changelog.ts'), 'utf8');
    assert.doesNotMatch(text, /<<<<<<</);
    assert.match(text, /headlines: \[\n      'One',\n      'From A',\n    \]/);
    assert.match(text, /improved: \[[\s\S]*'From B'[\s\S]*'Extra B'/);
    assert.match(result.summary, /improved/);
  });

  it('unions import names added on both sides', async () => {
    const { repo, wtRoot } = fixture();
    const file = 'src/mod.ts';
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, file), "import { a } from './x.js';\nexport const v = 1;\n");
    git(repo, ['add', file]);
    git(repo, ['commit', '-m', 'import base']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    branch(repo, 'ia', { [file]: "import { a, b } from './x.js';\nexport const v = 1;\n" }, 'IDX-3 import b');
    branch(repo, 'ib', { [file]: "import { a, c } from './x.js';\nexport const v = 1;\n" }, 'IDX-4 import c');
    const result = await runLand(repo, wtRoot, [3, 4], ['ia', 'ib'], { branch: 'integ-imp' });
    assert.equal(result.failed, false, result.summary);
    const text = readFileSync(join(result.wt, file), 'utf8');
    assert.doesNotMatch(text, /<<<<<<</);
    assert.match(text, /import \{ a, b, c \} from '\.\/x\.js';/);
  });

  it('stops when two PRs add the same migration version and does not renumber', async () => {
    const { repo, wtRoot } = fixture();
    const file = 'apps/host/src/db/migrations.ts';
    const base = `/** Append-only. Index i upgrades user_version i -> i+1. */\nexport const migrations: readonly string[] = [\n  \`\n  CREATE TABLE a (id TEXT);\n  \`,\n];\n`;
    const add = (col) => `/** Append-only. Index i upgrades user_version i -> i+1. */\nexport const migrations: readonly string[] = [\n  \`\n  CREATE TABLE a (id TEXT);\n  \`,\n  \`\n  ALTER TABLE a ADD COLUMN ${col} TEXT;\n  \`,\n];\n`;
    mkdirSync(join(repo, 'apps/host/src/db'), { recursive: true });
    writeFileSync(join(repo, file), base);
    git(repo, ['add', file]);
    git(repo, ['commit', '-m', 'mig base']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    branch(repo, 'ma', { [file]: add('from_a') }, 'IDX-5 mig a');
    branch(repo, 'mb', { [file]: add('from_b') }, 'IDX-6 mig b');
    const result = await runLand(repo, wtRoot, [5, 6], ['ma', 'mb'], { branch: 'integ-mig' });
    assert.equal(result.failed, true);
    const text = readFileSync(join(result.wt, file), 'utf8');
    assert.match(text, /<<<<<<</);
    assert.match(result.summary, /STOP/);
    assert.match(result.summary, /version \d+/);
    assert.match(result.summary, /Not renumbering/);
    assert.doesNotMatch(text, /from_a TEXT[\s\S]*from_b TEXT[\s\S]*from_a TEXT/);
  });

  it('refuses a dirty worktree', async () => {
    const { repo, wtRoot } = fixture();
    branch(repo, 'd', { 'd.txt': 'D\n' }, 'IDX-7 d');
    await assert.rejects(() => runLand(repo, wtRoot, [7], ['d'], {
      branch: 'integ-dirty',
      afterWorktree: (wt) => writeFileSync(join(wt, 'dirt.txt'), 'x\n'),
    }), /dirty worktree/);
  });

  it('classifies a load flake against a real failure with an injected runner', async () => {
    const { repo, wtRoot } = fixture();
    branch(repo, 'fa', { 'f.txt': 'F\n' }, 'IDX-8 f');
    const calls = [];
    const exec = async (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'git') return realGit(repo, args);
      const line = args.join(' ');
      if (line.includes('live:affected')) {
        return { code: 1, stdout: '', stderr: '  FAIL live:switch  3s\n  FAIL live:sidebar  2s\n  FAIL live:search  1s\n  ok   live:home  1s\n' };
      }
      if (line.includes('live:switch') || line.includes('live:sidebar')) return { code: 0, stdout: 'ok\n', stderr: '' };
      if (line.includes('live:search')) return { code: 1, stdout: '', stderr: 'still failing\n' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await land({
      repo, prs: ['8'], localRefs: { 8: 'fa' }, worktreeRoot: wtRoot, branch: 'integ-flake',
      checks: false, live: true, exec, sessionText: 'https://claude.ai/code/session_test',
      // IDX-1390: its own live-state folder, so a real live run on this Mac (its runner lock) never makes the tool refuse here.
      env: { ...process.env, IDX_LIVE_STATE_DIR: mkdtempSync(join(tmpdir(), 'idx-land-live-')) },
    });
    assert.equal(result.failed, true);
    const byName = Object.fromEntries(result.liveReport.map((r) => [r.name, r]));
    assert.equal(byName.switch.verdict, 'PASSES ALONE');
    assert.equal(byName.switch.kind, 'load flake');
    assert.equal(byName.sidebar.kind, 'load flake');
    assert.equal(byName.search.verdict, 'FAILS ALONE');
    assert.equal(byName.search.kind, 'real');
    assert.ok(calls.some((c) => c.includes('live:search')));
    assert.ok(calls.filter((c) => c.includes('live:switch')).length === 1);
    assert.match(result.summary, /suites 1\/4/);
    assert.deepEqual(KNOWN_LOAD_FLAKES, ['switch', 'modelmenu', 'sidebar']);
    assert.equal(classifySuite('modelmenu', 0).kind, 'load flake');
    assert.equal(classifySuite('search', 1).kind, 'real');
  });

  it('skips the live step with one plain line when the live switch is off (IDX-1638)', async () => {
    const { repo, wtRoot } = fixture();
    branch(repo, 'fb', { 'g.txt': 'G\n' }, 'IDX-9 g');
    const calls = [];
    const exec = async (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'git') return realGit(repo, args);
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await land({
      repo, prs: ['9'], localRefs: { 9: 'fb' }, worktreeRoot: wtRoot, branch: 'integ-liveoff',
      checks: false, live: true, liveRequired: false, exec, sessionText: 'https://claude.ai/code/session_test',
      env: { ...process.env },
    });
    assert.equal(result.failed, false);
    assert.ok(!calls.some((c) => c.includes('live:')));
    assert.ok(result.notes.includes('live suites are switched off (IDX-1638)'));
  });

  it('lists checked-in docs that a test compares to a generator', () => {
    const hits = findPinnedDocTests(repoRoot);
    const files = hits.map((h) => h.file);
    assert.ok(files.some((f) => f.endsWith('apps/renderer/src/settings/knowledgeTransfer.test.tsx')));
    assert.ok(files.some((f) => f.endsWith('packages/protocol/test/working-rules.test.ts')));
  });
});

function realGit(_repo, args) {
  // args already include -C from land(); run them as git received them.
  try {
    const stdout = execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout?.toString() ?? '', stderr: err.stderr?.toString() ?? '' };
  }
}
