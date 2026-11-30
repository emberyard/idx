// IDX-1423: the hosted-workflow guard. Each rule fails on a small bad workflow; the repo's own folders are clean.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkDir, checkHosted } from './hosted-workflows.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';
const ok = `name: x
on:
  pull_request:
    branches: [dev]
permissions:
  contents: read
concurrency:
  group: x-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  gate:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - env:
          T: \${{ github.event.pull_request.title }}
        run: echo "$T"
`;
const has = (text, re) => assert.ok(checkHosted(text).some((p) => re.test(p)), `expected ${re} in ${JSON.stringify(checkHosted(text))}`);

test('a fork-safe hosted workflow is clean', () => assert.deepEqual(checkHosted(ok), []));
test('pull_request_target, other triggers, secrets, self-hosted, write all fail', () => {
  has(ok.replace('pull_request:', 'pull_request_target:'), /pull_request_target/);
  has(ok.replace('  pull_request:', '  workflow_dispatch:\n  pull_request:'), /trigger workflow_dispatch/);
  has(ok.replace('echo "$T"', 'echo "$T"\n        # c\n      - run: x\n        env:\n          K: ${{ secrets.K }}'), /secrets/);
  has(ok.replace('ubuntu-latest', 'self-hosted'), /self-hosted/);
  has(ok.replace('contents: read', 'contents: write'), /write|permissions/);
});
test('runner, timeout, concurrency, permissions', () => {
  has(ok.replace('ubuntu-latest', 'macos-latest'), /runs-on "macos-latest"/);
  has(ok.replace('    timeout-minutes: 5\n', ''), /no timeout-minutes/);
  has(ok.replace(/concurrency:[\s\S]*cancel-in-progress: true\n/, ''), /concurrency/);
  has(ok.replace('permissions:\n  contents: read\n', ''), /permissions/);
});
test('actions: pinned to a full SHA with a version comment, allow-listed, checkout drops credentials', () => {
  has(ok.replace(SHA, 'v7'), /not pinned/);
  has(ok.replace(' # v7.0.1', ''), /version comment/);
  has(ok.replace('actions/checkout', 'pnpm/action-setup'), /allow-list/);
  has(ok.replace('persist-credentials: false', 'fetch-depth: 1'), /persist-credentials/);
});
test('an expression inside a run: script fails, inside env: passes', () => {
  has(ok.replace('echo "$T"', 'echo "${{ github.event.pull_request.title }}"'), /expression inside run/);
  has(ok.replace('run: echo "$T"', 'run: |\n          echo "${{ github.head_ref }}"'), /expression inside run/);
});
test('comments do not count', () => {
  assert.deepEqual(checkHosted(ok.replace('    steps:', '    # self-hosted pull_request_target secrets.X\n    steps:')), []);
});

test('the repo: .github/workflows is clean and holds checks.yml with exactly the two required job names', () => {
  assert.deepEqual(checkDir(join(root, '.github/workflows')), []);
  const y = readFileSync(join(root, '.github/workflows/checks.yml'), 'utf8');
  assert.deepEqual([...y.slice(y.indexOf('\njobs:')).matchAll(/^  ([a-z][a-z0-9-]*):\s*$/gm)].map((m) => m[1]).sort(), ['gate', 'ticket-key']);
  assert.doesNotMatch(y, /^    name:/m, 'a job name: override would change the check name');
  assert.match(y, /^on:\n  pull_request:\n    branches: \[dev, main\]\n/m);
  assert.match(y, /\n  push:\n    branches: \[dev, main\]\n/);
});

test('nothing in .github/workflows can reach the Mac, and every Mac workflow moved to workflows-mac', () => {
  const hosted = readdirSync(join(root, '.github/workflows'));
  assert.deepEqual(hosted.filter((f) => f !== 'checks.yml'), []);
  const mac = readdirSync(join(root, '.github/workflows-mac')).filter((f) => /\.ya?ml$/.test(f)).sort();
  assert.deepEqual(mac, ['ci-dev.yml', 'ci.yml', 'nightly.yml', 'promote.yml', 'release.yml']);
  assert.match(readFileSync(join(root, '.github/workflows-mac/README.md'), 'utf8'), /never reads this folder/);
});

test('checks.yml runs every command of the always set that can run on Linux (scripts/ci/test-tiers.json)', () => {
  const tiers = JSON.parse(readFileSync(join(root, 'scripts/ci/test-tiers.json'), 'utf8'));
  const y = readFileSync(join(root, '.github/workflows/checks.yml'), 'utf8');
  for (const c of tiers.always.commands) assert.ok(y.includes(c.join(' ')), `checks.yml does not run: ${c.join(' ')}`);
});
