// Ticket 1863: the launchd log is cut back at the start of a run, in place, so launchd's append handle keeps working.
//   node --test scripts/nightly/log-trim.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LIMITS } from './limits.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'update.mjs');
const HOME = mkdtempSync(join(tmpdir(), 'IDX-1863-home-'));
const CH = join(HOME, 'Library/Caches/idx-nightly');
const LOG = join(CH, 'launchd.log');
after(() => rmSync(HOME, { recursive: true, force: true }));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && k !== 'IDX_NIGHTLY_RUN_LOG'));

describe('update.mjs trims launchd.log', () => {
  it('keeps the newest lines, the same file, and an append handle opened before still writes at the end', () => {
    mkdirSync(CH, { recursive: true });
    const lines = Array.from({ length: 60_000 }, (_, i) => `line ${i} ${'x'.repeat(60)}`);
    writeFileSync(LOG, `${lines.join('\n')}\n`);
    const ino = statSync(LOG).ino;
    const held = openSync(LOG, 'a'); // as launchd holds it
    const r = spawnSync(process.execPath, [SCRIPT, '--apply'], { env: { ...ENV, HOME }, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    writeSync(held, 'after the run\n');
    closeSync(held);
    const text = readFileSync(LOG, 'utf8');
    assert.equal(statSync(LOG).ino, ino);
    assert.ok(Buffer.byteLength(text) <= LIMITS.launchdLogBytes + 100);
    assert.ok(text.startsWith('line '), 'starts at a whole line');
    assert.ok(text.endsWith(`line 59999 ${'x'.repeat(60)}\nafter the run\n`));
    assert.ok(!text.includes('\0'), 'no hole left by the append handle');
  });
});
