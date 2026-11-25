// IDX-1417: the public CI template stays safe for forks. Parses the YAML text only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const text = readFileSync(fileURLToPath(new URL('../../.github/public-ci/ci.yml', import.meta.url)), 'utf8');
const code = text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');

test('no pull_request_target, push trigger, secrets or self-hosted runner', () => {
  assert.doesNotMatch(code, /pull_request_target/);
  assert.doesNotMatch(code, /^\s*push\s*:/m);
  assert.doesNotMatch(code, /secrets\s*[.\[]/);
  assert.doesNotMatch(code, /self-hosted/i);
  assert.doesNotMatch(code, /github\.event\./); // no event text in run: steps (script injection)
  assert.doesNotMatch(code, /write-all|:\s*write\b/); // no write permission at any level
  for (const m of code.matchAll(/runs-on:\s*(.+)/g)) assert.equal(m[1].trim(), 'ubuntu-latest', `runs-on ${m[1]}`);
});

test('top-level permissions are contents: read and the trigger is pull_request', () => {
  assert.match(code, /^permissions:\n  contents: read\n/m);
  assert.match(code, /^on:\n  pull_request:/m);
  assert.match(code, /persist-credentials: false/);
  assert.match(code, /cancel-in-progress: true/);
  assert.match(code, /timeout-minutes: \d+/);
});

test('every uses: is pinned to a 40-hex commit SHA', () => {
  const uses = [...code.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 3);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, `${u} is not SHA pinned`);
});
