import { createRpcClient } from '@idx/protocol/rpc';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS } from '@idx/protocol/config';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { hermeticClis } from './helpers.js';
import { USAGE_TIMELINE } from '@idx/protocol/config-usage-timeline';
import { UsageTimeline } from '@idx/protocol/usage-timeline';
import { openDatabase } from '../src/db/database.js';
import { UsageLedger } from '../src/usage/usage-ledger.js';
import { UsageTimelineService } from '../src/usage/usage-timeline.js';

const MIN = 60_000;
const NOW = new Date(2026, 9, 31, 12).getTime();

function make(over: { on?: boolean; recording?: boolean } = {}) {
  const db = openDatabase(':memory:');
  let on = over.on !== false;
  let recording = over.recording !== false;
  const ledger = new UsageLedger({ db, now: () => NOW, log: () => {}, settings: { get: () => ({ usageTracking: recording }) }, exportDir: () => '/tmp' });
  const svc = new UsageTimelineService({ db, now: () => NOW, on: () => on, recording: () => recording, log: () => {} });
  const span = (id: string, kind: string, s: number, e: number | null, endCause: string | null = null, session = 's1') =>
    db.prepare('INSERT INTO time_spans (id, kind, start_ts, end_ts, day, project_id, session_id, cli, end_cause) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, kind, s, e, '2026-10-31', 'p1', session, 'claude', endCause);
  return { db, ledger, svc, span, setOn: (v: boolean) => { on = v; }, setRecording: (v: boolean) => { recording = v; } };
}

describe('UsageTimelineService (ticket 540)', () => {
  it('Off reads nothing and says so, with the right shape', () => {
    const m = make({ on: false });
    m.ledger.recordEvent('open', 'panel.files');
    const t = m.svc.timeline(NOW - 7 * 86_400_000, NOW);
    expect(UsageTimeline.parse(t)).toBeTruthy();
    expect(t).toMatchObject({ on: false, since: null, coverage: [], hurdles: [] });
  });

  it('On: coverage from feature events, rollups, hurdles and wins from spans; the answer parses', () => {
    const m = make();
    for (let i = 0; i < 3; i++) m.ledger.recordEvent('open', 'panel.files');
    m.ledger.recordEvent('open', 'panel.diff');
    m.ledger.recordEvent('open', 'chat.new'); // frecency id: not in the registry
    m.span('f1', 'focus', NOW - 3 * 60 * MIN, NOW - 2 * 60 * MIN);
    m.span('a1', 'agent', NOW - 3 * 60 * MIN, NOW - 3 * 60 * MIN + 1 * MIN, 'done');
    m.span('a2', 'agent', NOW - 2 * 60 * MIN, NOW - 2 * 60 * MIN + 2 * MIN, 'error', 's2');
    m.span('w1', 'wait', NOW - 60 * MIN, NOW - 60 * MIN + USAGE_TIMELINE.hurdles.longWaitMs, null, 's3');
    const t = m.svc.timeline(NOW - 7 * 86_400_000, NOW + 1);
    expect(UsageTimeline.parse(t)).toBeTruthy();
    const by = (id: string) => t.coverage.find((r) => r.id === id)!;
    expect(by('panel.files').state).toBe('used');
    expect(by('panel.diff').state).toBe('rarely');
    expect(by('panel.browser').state).toBe('never');
    expect(t.coverage.find((r) => r.id === 'chat.new')).toBeUndefined();
    expect(t.since).toBe(NOW);
    expect(t.days.reduce((a, d) => a + d.you, 0)).toBe(60 * MIN);
    expect(t.hurdles.find((h) => h.kind === 'error')!.count).toBe(1);
    expect(t.hurdles.find((h) => h.kind === 'longWait')!.count).toBe(1);
    expect(t.wins.count).toBe(1);
    expect(t.surfaces).toEqual([{ group: 'panel', uses: 4 }]);
  });

  it('reports recording off without hiding the saved data', () => {
    const m = make({ recording: false });
    expect(m.svc.timeline(NOW - 86_400_000, NOW).recording).toBe(false);
  });

  it('turning it Off again stops reading at once and keeps the rows', () => {
    const m = make();
    m.ledger.recordEvent('open', 'panel.files');
    expect(m.svc.timeline(NOW - 86_400_000, NOW).on).toBe(true);
    m.setOn(false);
    expect(m.svc.timeline(NOW - 86_400_000, NOW).on).toBe(false);
    expect((m.db.prepare('SELECT COUNT(*) AS n FROM usage_events').get() as { n: number }).n).toBe(1);
  });

  it('clamps an absurd range to the maximum days, and knows a registry id from any other', () => {
    const m = make();
    const t = m.svc.timeline(0, NOW);
    expect(t.to - t.from).toBeLessThanOrEqual(USAGE_TIMELINE.maxDays * 86_400_000);
    expect(UsageTimelineService.isRegistered('panel.files')).toBe(true);
    expect(UsageTimelineService.isRegistered('chat.new')).toBe(false);
  });
});

describe('over RPC (ticket 540)', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('a registry event is dropped while the switch is Off and counted once it is on; a frecency id is counted either way; Off is switchable without a restart', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-timeline-'));
    host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, labsFeatures: LABS.features, ...hermeticClis(), drivers: { claude: (id) => new FakeDriver(id) } });
    const c = createRpcClient(new WebSocket(host.url));
    await c.ready;
    await c.call('labs.set', { id: USAGE_TIMELINE.labId, state: 'off' });
    const range = { from: Date.now() - 86_400_000, to: Date.now() + 86_400_000 };
    await c.call('usage.event', { kind: 'open', featureId: 'panel.files' });
    await c.call('usage.event', { kind: 'open', featureId: 'chat.pick' });
    expect((await c.call('usage.timeline', range)).on).toBe(false);
    await c.call('labs.set', { id: USAGE_TIMELINE.labId, state: 'on' });
    expect((await c.call('usage.timeline', range)).coverage.find((r) => r.id === 'panel.files')!.state).toBe('never');
    await c.call('usage.event', { kind: 'open', featureId: 'panel.files' });
    const on = await c.call('usage.timeline', range);
    expect(on.coverage.find((r) => r.id === 'panel.files')).toMatchObject({ state: 'rarely', uses: 1 });
    await c.call('labs.set', { id: USAGE_TIMELINE.labId, state: 'off' });
    await c.call('usage.event', { kind: 'open', featureId: 'panel.files' });
    await c.call('labs.set', { id: USAGE_TIMELINE.labId, state: 'on' });
    expect((await c.call('usage.timeline', range)).coverage.find((r) => r.id === 'panel.files')!.uses).toBe(1);
    expect((await c.call('usage.status', {})).rows).toBe(2); // the two dropped registry events were never stored; chat.pick (frecency) and the one counted panel.files were
  });
});
