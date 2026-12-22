import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { commandNamesDir, guardVerdict, screenGuardReport, signalChild } from './lib.mjs';

test('a missing screen-guard read fails, and a real empty screen passes', () => {
  assert.equal(guardVerdict({ dialogs: [], visible: [] }).fail, false);
  assert.equal(guardVerdict(screenGuardReport(null)).fail, true);
  assert.equal(screenGuardReport(null), null);
  assert.equal(guardVerdict(screenGuardReport({ dialogs: 'nope', visible: [] })).fail, true);
  const clean = screenGuardReport({ dialogs: [], visible: [] });
  assert.equal(guardVerdict(clean).fail, false);
  assert.equal(guardVerdict(clean).answered, true);
  const leaked = screenGuardReport({ dialogs: [{ message: 'Save changes?' }], visible: [] });
  assert.equal(guardVerdict(leaked).fail, true);
  const allowed = screenGuardReport({ dialogs: [{ message: 'IDX is still working' }], visible: [] }, ['still working']);
  const verdict = guardVerdict(allowed);
  assert.equal(verdict.fail, false);
  assert.equal(verdict.quitAsked, 1);
});

test('a scratch dir does not match a sibling path, and /tmp matches /private/tmp', () => {
  assert.equal(commandNamesDir('node /tmp/idx-run-2/app.js', '/tmp/idx-run'), false);
  assert.equal(commandNamesDir('node /tmp/idx-run/app.js', '/tmp/idx-run'), true);
  assert.equal(commandNamesDir('IDX_DATA_DIR=/tmp/idx-run', '/tmp/idx-run'), true);
  assert.equal(commandNamesDir("'/tmp/idx-run'", '/tmp/idx-run'), true);
  assert.equal(commandNamesDir('node /private/tmp/idx-run/app.js', '/tmp/idx-run'), true);
  assert.equal(commandNamesDir('node /tmp/idx-run/app.js', '/private/tmp/idx-run'), true);
  assert.equal(commandNamesDir('node /private/tmp/idx-run-2/app.js', '/tmp/idx-run'), false);
});

test('signalChild does not throw when the child has already exited', async () => {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
  await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(signalChild(child, 'SIGKILL'), false);
});

test('signalChild returns false when kill throws', () => {
  const child = {
    exitCode: null,
    signalCode: null,
    kill() {
      const err = new Error('kill ESRCH');
      err.code = 'ESRCH';
      throw err;
    },
  };
  assert.equal(signalChild(child, 'SIGTERM'), false);
});

test('IDX-1881: a scratch app that became the front app fails the run', () => {
  const took = screenGuardReport({ dialogs: [], visible: [], activations: [1766413570909] });
  assert.equal(guardVerdict(took).fail, true);
  assert.equal(guardVerdict(screenGuardReport({ dialogs: [], visible: [], activations: [] })).fail, false);
});
