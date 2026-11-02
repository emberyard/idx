import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReport, validateSpec } from './build.mjs';
import { buildLedgerSpec, cloudCreditLine, countByDay, dayKeys, markSuperseded, minutesFromUsage, noteCount, sumActions } from './ledger.mjs';

const days = dayKeys('2026-11-02T12:00:00Z', 14);

test('day window is 14 inclusive UTC days', () => {
  assert.equal(days.length, 14);
  assert.equal(days[0], '2026-10-20');
  assert.equal(days.at(-1), '2026-11-02');
  assert.deepEqual(countByDay(['2026-11-02T01:00:00Z', '2026-10-19T23:00:00Z'], days), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
});

test('minutes come from gross and price, and only for minute rows', () => {
  assert.equal(minutesFromUsage({ grossAmount: 28.5, pricePerUnit: 0.006, unitType: 'minutes' }), 4750);
  assert.equal(minutesFromUsage({ grossAmount: 1, pricePerUnit: 0, unitType: 'minutes' }), null);
  const sum = sumActions([
    { product: 'Actions', sku: 'actions_linux', unitType: 'minutes', grossAmount: 6, netAmount: 0, pricePerUnit: 0.006 },
    { product: 'Actions', sku: 'actions_storage', unitType: 'gigabyte-hours', grossAmount: 1, netAmount: 1, pricePerUnit: 0.0003 },
  ]);
  assert.equal(sum.minutes, 1000);
  assert.equal(sum.gross, 7);
  assert.equal(sum.net, 1);
});

test('cloud credit keeps the latest credit sentence and drops links', () => {
  const text = 'old credit $200 of $250\n\n| T | https://example.com/x | credit $11 left at 22:35 |';
  assert.match(cloudCreditLine(text), /\$11 left/);
  assert.equal(cloudCreditLine(text).includes('://'), false);
  assert.equal(cloudCreditLine('no money here'), null);
});

test('note lines and superseded banner', () => {
  assert.equal(noteCount('a\n\nb\n'), 2);
  const once = markSuperseded('<html><body><p>old</p></body></html>', 'work-ledger-2026-11-02.html');
  assert.match(once, /Superseded by work-ledger-2026-11-02.html/);
  assert.equal(markSuperseded(once, 'again.html'), once);
});

test('spec from fixture numbers builds and names M and D', () => {
  const spec = buildLedgerSpec({
    generatedAt: '2026-11-02T12:00:00Z',
    changed: 'Fixture',
    days,
    prs: [{ number: 10, title: 'One', mergedAt: '2026-11-01T08:00:00Z' }],
    openPrs: 2,
    releases: [{ repo: 'idx', name: 'v0.1.67', publishedAt: '2026-11-02T00:00:00Z', notes: 3 }],
    actions: { gross: 29.49, net: 0, minutes: 4766, lines: [{ sku: 'actions_linux', gross: 29.49, net: 0, minutes: 4766 }], period: '2026-11' },
    createdDates: ['2026-11-01T00:00:00Z'],
    doneDates: ['2026-11-02T00:00:00Z', '2026-11-02T01:00:00Z'],
    statuses: [{ name: 'Done', category: 'done', count: 4 }, { name: 'Backlog', category: 'new', count: 3 }],
    truncated: false,
    worklogs: { totalSeconds: 0, byDay: {}, byAuthor: {} },
    cloudCredit: 'credit $11 left at 22:35',
    errors: [],
    asks: ['Confirm the allowance.'],
  });
  validateSpec(spec);
  const html = buildReport(spec);
  assert.match(html, /credit \$11 left/);
  assert.match(html, />M</);
  assert.match(html, />D</);
  assert.match(html, /Sources and unknowns/);
  assert.equal(html.includes('://'), false);
});
