import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readResultFiles, suiteCommand } from './linux-trial.mjs';

test('a live script command appends the screenshot directory', () => {
  const cmd = suiteCommand('node --no-warnings scripts/live/guide-check.mjs', '/out/guide');
  assert.equal(cmd.cmd, process.execPath);
  assert.deepEqual(cmd.args, ['--no-warnings', 'scripts/live/guide-check.mjs', '/out/guide']);
  assert.throws(() => suiteCommand('pnpm live:guide', '/out'), /must start with node/);
});

test('live:affected is not given an output directory', () => {
  const cmd = suiteCommand('node scripts/live/select-suites.mjs --run', '/out/affected');
  assert.deepEqual(cmd.args, ['scripts/live/select-suites.mjs', '--run']);
});

test('report reads every shard results file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-linux-trial-'));
  try {
    writeFileSync(join(dir, 'results-1.json'), JSON.stringify([{ suite: 'search', ok: false, seconds: 2 }]));
    writeFileSync(join(dir, 'results-2.json'), JSON.stringify({ rows: [{ suite: 'guide', ok: true, seconds: 4 }] }));
    writeFileSync(join(dir, 'note.txt'), 'skip');
    assert.deepEqual(readResultFiles(dir).map((r) => r.suite), ['guide', 'search']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
