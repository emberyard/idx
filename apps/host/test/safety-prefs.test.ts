import { createRpcClient } from '@idx/protocol/rpc';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { SafetyPrefsSnapshot } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { SafetyPrefsService } from '../src/safety/safety-prefs.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

function make() {
  const db = openDatabase(':memory:');
  const seen: SafetyPrefsSnapshot[] = [];
  const svc = new SafetyPrefsService({ db, now: () => 1000, changed: (s) => seen.push(s) });
  return { db, svc, seen };
}

describe('SafetyPrefsService (IDX-412)', () => {
  it('starts empty, never imported', () => {
    expect(make().svc.get()).toEqual({ trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: null, imported: false });
  });

  it('sets and removes key by key; other keys and other windows\' keys are untouched', () => {
    const { svc, seen } = make();
    svc.set({ trustByProject: { a: 'full', b: 'careful' }, bypassConfirmed: { a: true }, alwaysBypass: true, defaultMode: 'plan' });
    svc.set({ trustByProject: { b: null, c: 'balanced' }, bypassConfirmed: { z: true } });
    expect(svc.get()).toMatchObject({ trustByProject: { a: 'full', c: 'balanced' }, bypassConfirmed: { a: true, z: true }, alwaysBypass: true, defaultMode: 'plan' });
    const snap = svc.set({ bypassConfirmed: { a: false }, alwaysBypass: false, defaultMode: null });
    expect(snap).toMatchObject({ bypassConfirmed: { z: true }, alwaysBypass: false, defaultMode: null });
    expect(seen).toHaveLength(3); // every change is announced to the windows
  });

  it('the one-time import: host values win, nothing is lost, and a second import changes nothing', () => {
    const { svc, db } = make();
    svc.set({ trustByProject: { a: 'careful' } });
    const snap = svc.import({ trustByProject: { a: 'full', b: 'full' }, bypassConfirmed: { a: true }, alwaysBypass: true, alwaysBypassIntroduced: true, defaultMode: 'ask' });
    expect(snap).toEqual({ trustByProject: { a: 'careful', b: 'full' }, bypassConfirmed: { a: true }, alwaysBypass: true, alwaysBypassIntroduced: true, defaultMode: 'ask', imported: true });
    svc.import({ trustByProject: { b: 'careful' }, alwaysBypass: false });
    expect(svc.get().trustByProject.b).toBe('full');
    expect(svc.get().alwaysBypass).toBe(true);
    expect(db.prepare("SELECT count(*) AS n FROM safety_prefs WHERE kind = 'imported'").get()).toEqual({ n: 1 });
  });

  it('an empty import still marks it done (a fresh install has nothing to bring)', () => {
    const { svc } = make();
    expect(svc.import({}).imported).toBe(true);
  });

  it('a row that is not a known value reads back as nothing (ask again), never as a level', () => {
    const { svc, db } = make();
    db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('trust', 'a', 'root', 1)").run();
    db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('bypassConfirmed', 'a', 'maybe', 1)").run();
    db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('defaultMode', '', 'yolo', 1)").run();
    db.prepare("INSERT INTO safety_prefs (kind, subject, value, updated_at) VALUES ('alwaysBypass', '', 'true', 1)").run();
    expect(svc.get()).toMatchObject({ trustByProject: {}, bypassConfirmed: {}, defaultMode: null, alwaysBypass: false });
  });
});

describe('safety.* RPC (IDX-412)', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('reads, changes, imports once, announces to other windows, rejects wrong shapes, and survives a restart', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-safety-'));
    const boot = async () => startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, drivers: { claude: (id) => new FakeDriver(id) } });
    host = await boot();
    const a = createRpcClient(new WebSocket(host.url));
    const b = createRpcClient(new WebSocket(host.url));
    await Promise.all([a.ready, b.ready]);
    const heard: SafetyPrefsSnapshot[] = [];
    b.on('safety.changed', (s) => heard.push(s));
    expect(await a.call('safety.get', {})).toMatchObject({ imported: false, alwaysBypass: false, defaultMode: null });
    await a.call('safety.import', { trustByProject: { p1: 'careful' }, alwaysBypass: true });
    await a.call('safety.set', { trustByProject: { p2: 'full' }, bypassConfirmed: { p2: true } });
    await new Promise((r) => setTimeout(r, 50));
    expect(heard.at(-1)).toMatchObject({ trustByProject: { p1: 'careful', p2: 'full' }, bypassConfirmed: { p2: true }, alwaysBypass: true, imported: true });
    // wrong shapes are refused, nothing changes
    await expect(a.call('safety.set', { trustByProject: { p1: 'root' } } as never)).rejects.toThrow();
    await expect(a.call('safety.set', { alwaysBypass: 'yes' } as never)).rejects.toThrow();
    await expect(a.call('safety.set', { stray: true } as never)).rejects.toThrow();
    await expect(a.call('safety.set', { defaultMode: 'yolo' } as never)).rejects.toThrow();
    await expect(a.call('safety.import', { bypassConfirmed: { p1: false } } as never)).rejects.toThrow();
    expect(await a.call('safety.get', {})).toMatchObject({ trustByProject: { p1: 'careful', p2: 'full' }, alwaysBypass: true });
    // a second import changes nothing
    expect((await a.call('safety.import', { trustByProject: { p1: 'full' }, alwaysBypass: false })).trustByProject.p1).toBe('careful');
    a.close?.(); b.close?.();
    await host.close();
    host = await boot();
    const c = createRpcClient(new WebSocket(host.url));
    await c.ready;
    expect(await c.call('safety.get', {})).toMatchObject({ imported: true, trustByProject: { p1: 'careful', p2: 'full' }, bypassConfirmed: { p2: true }, alwaysBypass: true });
  });
});
