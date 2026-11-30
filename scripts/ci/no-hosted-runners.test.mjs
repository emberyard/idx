// ticket 1386: the no-hosted-runners guard. Every rule fails on a small bad workflow, and the repo's own workflows are clean.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { RUNS_ON, checkDir, checkWorkflow } from './no-hosted-runners.mjs';

const ok = `name: x
on:
  pull_request:
    branches: [dev]
permissions:
  contents: read
jobs:
  gate:
    runs-on: ${RUNS_ON}
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v7
      - run: bash scripts/ci/mac-toolchain.sh
`;
const has = (text, re) => assert.ok(checkWorkflow(text).some((p) => re.test(p)), `expected ${re} in ${JSON.stringify(checkWorkflow(text))}`);

test('a self-hosted-only workflow is clean', () => {
  assert.deepEqual(checkWorkflow(ok), []);
});

test('any other runs-on fails: hosted labels, expressions, groups, block lists, a missing one', () => {
  for (const v of ['ubuntu-latest', 'macos-15', 'windows-latest', '[self-hosted, macOS]', '[self-hosted, macOS, ARM64, extra]', '${{ matrix.os }}', "${{ inputs.runner || 'ubuntu-latest' }}", '[self-hosted, linux, x64]', '']) {
    has(ok.replace(`runs-on: ${RUNS_ON}`, `runs-on: ${v}`), /is not exactly/);
  }
  has(ok.replace(`runs-on: ${RUNS_ON}`, 'runs-on:\n      group: big'), /is not exactly/);
  has(ok.replace(`    runs-on: ${RUNS_ON}\n`, ''), /no runs-on/);
});

test('a reusable workflow call fails: it picks its own runner', () => {
  has(ok.replace(`    runs-on: ${RUNS_ON}\n`, '    uses: org/repo/.github/workflows/build.yml@main\n'), /reusable workflow/);
  has(ok.replace(`    runs-on: ${RUNS_ON}\n`, '    uses: ./.github/workflows/local.yml\n'), /reusable workflow/);
});

test('a matrix that carries a runner fails', () => {
  for (const key of ['os', 'runs-on', 'runner', 'label']) {
    has(ok.replace('    steps:', `    strategy:\n      matrix:\n        ${key}: [ubuntu-latest]\n    steps:`), /matrix key/);
  }
  has(ok.replace('    steps:', '    strategy:\n      matrix:\n        include:\n          - os: ubuntu-latest\n    steps:'), /matrix key "os"/);
  assert.deepEqual(checkWorkflow(ok.replace('    steps:', '    strategy:\n      matrix:\n        shard: [1, 2]\n    steps:')), []);
});

test('storage, toolchain downloads, containers, pull_request_target, missing timeout or permissions fail', () => {
  has(ok.replace('      - run:', '      - uses: actions/upload-artifact@v4\n      - run:'), /artifact storage/);
  has(ok.replace('      - run:', '      - uses: actions/download-artifact@v4\n      - run:'), /artifacts are banned/);
  has(ok.replace('      - run:', '      - uses: actions/cache@v4\n      - run:'), /cache storage/);
  has(ok.replace('      - run:', '      - uses: actions/cache/restore@v4\n      - run:'), /cache storage/);
  has(ok.replace('      - run:', '      - uses: actions/setup-node@v7\n        with:\n          cache: pnpm\n      - run:'), /downloads a toolchain/);
  has(ok.replace('      - run:', '      - uses: actions/setup-node@v7\n        with:\n          cache: pnpm\n      - run:'), /actions cache is billed/);
  has(ok.replace('      - run:', '      - uses: pnpm/action-setup@v6\n      - run:'), /downloads pnpm/);
  has(ok.replace('    steps:', '    container: node:22\n    steps:'), /container/);
  has(ok.replace('    steps:', '    services:\n      db:\n        image: postgres\n    steps:'), /services/);
  has(ok.replace('  pull_request:', '  pull_request_target:'), /pull_request_target/);
  has(ok.replace('    timeout-minutes: 5\n', ''), /no timeout-minutes/);
  has(ok.replace('    timeout-minutes: 5\n', '    timeout-minutes: ${{ inputs.t }}\n'), /plain number/);
  has(ok.replace('permissions:\n  contents: read\n', ''), /no top-level permissions/);
});

test('comments do not count', () => {
  assert.deepEqual(checkWorkflow(ok.replace('    steps:', '    # runs-on: ubuntu-latest used to be here; actions/cache@v4 too\n    steps:')), []);
});

test('every workflow in this repo passes, and a bad file in a directory is reported with its name', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  assert.deepEqual(checkDir(join(root, '.github/workflows-mac')), []);
  const d = mkdtempSync(join(tmpdir(), 'no-hosted-'));
  writeFileSync(join(d, 'good.yml'), ok);
  writeFileSync(join(d, 'bad.yaml'), ok.replace(`runs-on: ${RUNS_ON}`, 'runs-on: ubuntu-latest'));
  const problems = checkDir(d);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /bad\.yaml: gate: runs-on ubuntu-latest/);
});

test('release, promote and nightly are manual only and stop unless confirm=run (releases are local scripts)', async () => {
  const { readFileSync } = await import('node:fs');
  const root = fileURLToPath(new URL('../..', import.meta.url));
  for (const f of ['release.yml', 'promote.yml', 'nightly.yml']) {
    const y = readFileSync(join(root, '.github/workflows-mac', f), 'utf8');
    const on = y.slice(y.indexOf('\non:\n'), y.indexOf('\npermissions:'));
    assert.match(on, /^\non:\n  workflow_dispatch:\n/, f);
    assert.doesNotMatch(on, /\n  (push|schedule|pull_request|workflow_run|repository_dispatch|release):/, f);
    assert.match(on, /confirm:\n[^\n]*\n        required: true\n        default: 'no'/, f);
    const steps = y.slice(y.indexOf('    steps:\n'));
    assert.match(steps, /^    steps:\n      - name: Confirmed by hand\n/, `${f}: the confirm step is the first step`);
    assert.ok(steps.includes('[ "$CONFIRM" = run ] ||'), f);
  }
});
