import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractAssertions, missingIn, sweep } from './stale-check.mjs';

test('extracts test ids, labels, channels and data attributes', () => {
  const got = extractAssertions(`
    check('x', await q('[data-testid=thin-usage-bar]'));
    document.querySelector('[data-testid="usage-bar-panel"]');
    document.querySelector('[data-testid^=chat-setting-]');
    document.querySelector('[aria-label=Sidebar]');
    document.querySelector('button[aria-label="More chat actions"]');
    rc.channel === 'system-prompt';
    document.querySelector('[data-workflow-row]');
  `);
  assert.deepEqual(got.testIds.sort(), ['thin-usage-bar', 'usage-bar-panel']);
  assert.deepEqual(got.testIdPrefixes, ['chat-setting-']);
  assert.ok(got.labels.includes('Sidebar'));
  assert.ok(got.labels.includes('More chat actions'));
  assert.deepEqual(got.channels, ['system-prompt']);
  assert.ok(got.attrs.includes('data-workflow-row'));
});

test('a test id present in source is not missing', () => {
  const a = extractAssertions(`q('[data-testid=plan-usage]')`);
  assert.deepEqual(missingIn(`export const x = 'plan-usage'`, a), []);
});

test('a template test id and an absence probe are not missing', () => {
  const a = extractAssertions(`
    check('gone', await M.eval(\`!document.querySelector('[data-testid=outgoing-row]')\`));
    check('row', await M.eval(\`!!document.querySelector('[data-testid=chat-setting-fast]')\`));
  `);
  assert.deepEqual(a.testIds, ['chat-setting-fast']);
  const corpus = "data-testid={`chat-setting-${row.id}`}\nid: 'fast'";
  assert.deepEqual(missingIn(corpus, a), []);
});

test('a comma fallback and a Remove template are not missing', () => {
  const a = extractAssertions(`el.closest('[data-session-header], header')\nq('[aria-label="Remove 127.0.0.1"]')`);
  assert.deepEqual(a.attrs, []);
  assert.deepEqual(missingIn('aria-label={`Remove ${k}`}', a), []);
});

test('a missing test id, label and channel fail', () => {
  const a = extractAssertions(`
    q('[data-testid=gone-meter]')
    q('[aria-label="Gone label"]')
    row.channel === 'gone-channel'
  `);
  const miss = missingIn('nothing here', a).map((m) => `${m.kind}:${m.value}`);
  assert.deepEqual(miss.sort(), ['channel:gone-channel', 'label:Gone label', 'testid:gone-meter']);
});

test('sweep exits clean when the fixture source has the id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-stale-'));
  const live = join(dir, 'scripts', 'live');
  const app = join(dir, 'apps', 'renderer', 'src');
  mkdirSync(live, { recursive: true });
  mkdirSync(app, { recursive: true });
  mkdirSync(join(dir, 'packages'), { recursive: true });
  writeFileSync(join(live, 'gaps-check.mjs'), `q('[data-testid=thin-usage-bar]')\n`);
  writeFileSync(join(app, 'Bar.tsx'), `data-testid="thin-usage-bar"\n`);
  assert.deepEqual(sweep({ root: dir, liveDir: live }), []);
});

test('sweep names the suite file when the id is gone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-stale-'));
  const live = join(dir, 'scripts', 'live');
  mkdirSync(live, { recursive: true });
  mkdirSync(join(dir, 'apps'), { recursive: true });
  mkdirSync(join(dir, 'packages'), { recursive: true });
  writeFileSync(join(live, 'gaps-check.mjs'), `q('[data-testid=chat-header-meter]')\n`);
  const hits = sweep({ root: dir, liveDir: live });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, 'testid');
  assert.equal(hits[0].value, 'chat-header-meter');
  assert.match(hits[0].file, /gaps-check\.mjs$/);
});
