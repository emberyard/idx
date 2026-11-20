import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, main, parseArgs, planText, smoke, workerOrigin } from './deploy.mjs';

test('parseArgs keeps only staging and yes', () => {
  assert.deepEqual(parseArgs(['--staging', '--yes']), { staging: true, yes: true, help: false, unknown: [] });
  assert.deepEqual(parseArgs(['--prod']), { staging: false, yes: false, help: false, unknown: ['--prod'] });
});

test('a dirty tree is refused', () => {
  const decision = assess({ dirty: true, exactTag: 'idx-relay-v1', staging: false, yes: true });
  assert.equal(decision.ok, false);
  assert.equal(decision.code, 'dirty');
});

test('production without a tag is refused', () => {
  const decision = assess({ dirty: false, exactTag: null, staging: false, yes: true });
  assert.equal(decision.ok, false);
  assert.equal(decision.code, 'untagged');
});

test('staging on a clean untagged commit is allowed and does not upload without --yes', () => {
  const decision = assess({ dirty: false, exactTag: null, staging: true, yes: false });
  assert.equal(decision.ok, true);
  assert.equal(decision.env, 'staging');
  assert.equal(decision.deploy, false);
  assert.match(planText(decision), /idx-relay-staging/);
  assert.match(planText(decision), /--yes/);
});

test('a tagged clean commit may upload production', () => {
  const decision = assess({ dirty: false, exactTag: 'idx-relay-v1', staging: false, yes: true });
  assert.equal(decision.ok, true);
  assert.equal(decision.env, 'production');
  assert.equal(decision.name, 'idx-relay');
  assert.equal(decision.deploy, true);
});

test('main runs tests and a dry run, then stops without --yes', async () => {
  const calls = [];
  const result = await main(['--staging'], {
    facts: { dirty: false, exactTag: null },
    log() {},
    exec(cmd, args) {
      calls.push([cmd, ...args]);
      return Promise.resolve({ code: 0, stdout: 'ok\n', stderr: '' });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.deployed, false);
  assert.equal(result.code, 'planned');
  assert.deepEqual(calls[0], ['pnpm', 'test']);
  assert.ok(calls[1].includes('--dry-run'));
  assert.ok(calls[1].includes('--env'));
  assert.ok(calls[1].includes('staging'));
  assert.equal(calls.some((c) => c.includes('deploy') && !c.includes('--dry-run')), false);
});

test('main does not run wrangler when the tree is dirty', async () => {
  let ran = false;
  const result = await main(['--yes'], {
    facts: { dirty: true, exactTag: 'idx-relay-v1' },
    log() {},
    exec() { ran = true; return Promise.resolve({ code: 0, stdout: '', stderr: '' }); },
  });
  assert.equal(result.ok, false);
  assert.equal(ran, false);
});

test('a failed dry run blocks the upload', async () => {
  const calls = [];
  const result = await main(['--staging', '--yes'], {
    facts: { dirty: false, exactTag: null },
    log() {},
    exec(cmd, args) {
      calls.push(args.join(' '));
      if (args.includes('--dry-run')) return Promise.resolve({ code: 1, stdout: '', stderr: 'nope' });
      return Promise.resolve({ code: 0, stdout: '', stderr: '' });
    },
  });
  assert.equal(result.code, 'dry-run');
  assert.equal(calls.length, 2);
});

test('smoke accepts health and a refused unsigned socket', async () => {
  const result = await smoke('https://idx-relay.example.workers.dev', {
    fetch: async () => ({ status: 200, json: async () => ({ ok: true, service: 'idx-relay' }) }),
    connect: async () => ({ refused: true, detail: 'close 1006' }),
  });
  assert.equal(result.health.ok, true);
});

test('smoke fails when the unsigned socket is accepted', async () => {
  await assert.rejects(() => smoke('https://idx-relay.example.workers.dev', {
    fetch: async () => ({ status: 200, json: async () => ({ ok: true, service: 'idx-relay' }) }),
    connect: async () => ({ refused: false, detail: 'open' }),
  }), /accepted/);
});

test('workerOrigin prefers the environment name', () => {
  const text = 'Deployed https://idx-relay-staging.owner.workers.dev\nhttps://other.owner.workers.dev';
  assert.equal(workerOrigin(text, 'staging'), 'https://idx-relay-staging.owner.workers.dev');
});
