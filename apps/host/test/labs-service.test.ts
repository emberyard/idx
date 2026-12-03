import { createRpcClient } from '@idx/protocol/rpc';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, ROLLBACK, type LabFeature } from '@idx/protocol/config';
import { labAllows, labCap } from '@idx/protocol/labs';
import type { LabsSnapshot } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { readVersionSchemas, recordVersionSchema } from '../src/db/recovery-files.js';
import { LabsService, rollbackLosses } from '../src/labs/labs-service.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { hermeticClis } from './helpers.js';

const BY_PROJECT: LabFeature = { id: 'test.park', name: 'Park', what: 'w', writes: 'Nothing.', since: '0.1.56', ships: 'limited', limited: { kind: 'projects' } };
const BY_CAP: LabFeature = { id: 'test.children', name: 'Children', what: 'w', writes: 'Starts processes.', since: '0.1.56', ships: 'off', limited: { kind: 'cap', unit: 'children', default: 2, min: 1, max: 4 } };
const RETIRED: LabFeature = { ...BY_PROJECT, id: 'test.old', name: 'Old', retired: true };

function make(features: readonly LabFeature[] = [BY_PROJECT, BY_CAP]) {
  const db = openDatabase(':memory:');
  const seen: LabsSnapshot[] = [];
  const svc = new LabsService({ db, log: () => {}, features, changed: (s) => seen.push(s) });
  return { db, svc, seen };
}

describe('LABS registry (IDX-708)', () => {
  it('ships no sample rows: every registered feature is real, has a unique id, the policy fields and ships Off or Limited', () => {
    const ids = new Set<string>();
    for (const f of LABS.features) {
      expect(f.id).toMatch(LABS.idPattern);
      expect(ids.has(f.id)).toBe(false);
      ids.add(f.id);
      expect(f.writes.trim()).not.toBe('');
      expect(f.since).toMatch(/^\d+\.\d+\.\d+$/);
      // IDX-737: the one exception is Simpler IDX, a layout wave that ships On with its way back (Off brings every old control back).
      // IDX-747 P4: the Usage page is a read-only view over data IDX already keeps, so it ships On.
      // IDX-728: Limit card ships On by the ticket's own words (it only reacts to a limit and every action is a press).
      // IDX-747: Spend alerts ships On by the ticket's own words (a notice, and a refusal only if the owner chose Stop).
      // IDX-235: Scheduled work ships On by the ticket's own words (a read-only list; Cancel is a click).
      // IDX-747 P4: the Usage page ships On (a read-only view).
      // ticket 506: the Supervisor ships On by the ticket's own words (it reads stored rows and raises notes; it never stops or changes a chat).
      // IDX-516: Annotate ships On by the ticket's own words (a mode the person turns on; it writes only comments to the IDX database).
      // IDX-763: finished features ship On. Four stay Off: they act on their own or start a CLI.
      // Ticket 831: the CLI server lets another program change settings, so it stays Off.
      // Project memory vectors only reorders search and stays off. Browser chat opens a page on this Mac, so it stays off until the person turns it on.
      // Auto-archive moves chats out of the lists on its own (22 Nov 2026: it archived 114 chats at the first start after it shipped on).
      // IDX-1185: Keep the Mac awake for the phone holds a power assertion while nothing works, so it stays off until the person turns it on.
      // ticket 1628: CEO and Team Lead is beta and unstable: Off in a stable build, On in Nightly and dev (`shipsOn`), whatever the person chose stays.
      const stayOff = new Set(['master.chat', 'master.fresh', 'desktop.browser', 'chats.auto-park', 'phone.keep-awake', 'claude.code-mode']); // ticket 1383: Codex ships on after its real run
      if (!f.retired && !stayOff.has(f.id)) expect(f.ships).toBe('on');
      if (stayOff.has(f.id) || f.retired) expect(f.ships).toBe('off');
      expect(f.id.startsWith('test.')).toBe(false);
    }
  });
});

describe('LabsService (IDX-708)', () => {
  it('a missing row uses the ship state; a stored Off stays Off after the ship state becomes On', () => {
    const features: LabFeature[] = [{ id: 'test.park', name: 'Park', what: 'w', writes: 'w', since: '0.1.56', ships: 'on', limited: { kind: 'projects' } }];
    const { db, svc } = make(features);
    expect(svc.state('test.park')).toBe('on');
    svc.set({ id: 'test.park', state: 'off' });
    const again = new LabsService({ db, log: () => {}, features });
    expect(again.state('test.park')).toBe('off');
  });

  it('lists the registry at its ship state, with nothing stored yet', () => {
    const { svc, db } = make();
    expect(svc.get().features.map((f) => [f.id, f.state, f.projects, f.cap])).toEqual([['test.park', 'limited', [], null], ['test.children', 'off', [], null]]);
    expect(db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'lab:%'").get()).toEqual({ n: 0 });
  });

  it('an unknown feature reads Off and cannot be set', () => {
    const { svc } = make();
    expect(svc.state('nope')).toBe('off');
    expect(svc.allows('nope', { projectId: 'p' })).toBe(false);
    expect(() => svc.set({ id: 'nope', state: 'on' })).toThrow(/Unknown Labs feature/);
  });

  it('set changes only the given fields, announces the change to windows and host listeners, and keeps the Limited choice across Off/On', () => {
    const { svc, seen } = make();
    const heard: LabsSnapshot[] = [];
    const off = svc.subscribe((s) => heard.push(s));
    svc.set({ id: 'test.park', projects: ['p1', 'p2', 'p1'] });
    svc.set({ id: 'test.park', state: 'off' });
    expect(svc.row('test.park')).toMatchObject({ state: 'off', projects: ['p1', 'p2'] });
    svc.set({ id: 'test.park', state: 'limited' });
    expect(svc.row('test.park')).toMatchObject({ state: 'limited', projects: ['p1', 'p2'] });
    expect(seen).toHaveLength(3);
    expect(heard).toHaveLength(3);
    off();
    svc.set({ id: 'test.park', state: 'on' });
    expect(heard).toHaveLength(3);
    expect(seen).toHaveLength(4);
  });

  it('a listener that throws never blocks the switch', () => {
    const { svc } = make();
    svc.subscribe(() => { throw new Error('feature bug'); });
    expect(svc.set({ id: 'test.park', state: 'on' }).features[0]!.state).toBe('on');
  });

  it('allows: off never, on always, limited by project and by cap', () => {
    const { svc } = make();
    svc.set({ id: 'test.park', state: 'limited', projects: ['p1'] });
    expect(svc.allows('test.park', { projectId: 'p1' })).toBe(true);
    expect(svc.allows('test.park', { projectId: 'p2' })).toBe(false);
    expect(svc.allows('test.park')).toBe(false);
    svc.set({ id: 'test.children', state: 'limited' });
    expect(svc.allows('test.children', { count: 1 })).toBe(true);
    expect(svc.allows('test.children', { count: 2 })).toBe(false); // default cap 2
    svc.set({ id: 'test.children', cap: 99 });
    expect(labCap(svc.row('test.children')!)).toBe(4); // clamped to the feature's max
    svc.set({ id: 'test.children', cap: null });
    expect(labCap(svc.row('test.children')!)).toBe(2);
    svc.set({ id: 'test.children', state: 'on' });
    expect(svc.allows('test.children', { count: 100 })).toBe(true);
    svc.set({ id: 'test.children', state: 'off' });
    expect(svc.allows('test.children', { count: 0 })).toBe(false);
    expect(labAllows(undefined)).toBe(false);
  });

  it('a retired feature is always Off, whatever was stored', () => {
    const { svc, db } = make([RETIRED]);
    db.prepare("INSERT INTO settings (key, value) VALUES ('lab:test.old', '{\"state\":\"on\"}')").run();
    expect(svc.row('test.old')).toMatchObject({ state: 'off', retired: true });
    expect(svc.allows('test.old', { projectId: 'p1' })).toBe(false);
  });

  it('an unreadable or wrong stored row falls back to the ship state (never a made-up On)', () => {
    const { svc, db } = make();
    db.prepare("INSERT INTO settings (key, value) VALUES ('lab:test.park', 'not json')").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('lab:test.children', '{\"state\":\"always\",\"projects\":[1,\"\"],\"cap\":\"x\"}')").run();
    expect(svc.row('test.park')).toMatchObject({ state: 'limited', projects: [], cap: null });
    expect(svc.row('test.children')).toMatchObject({ state: 'off', projects: [], cap: null });
  });

  it('the stored rows do not disturb the host settings reader (settings table, no migration)', async () => {
    const { svc, db } = make();
    svc.set({ id: 'test.park', state: 'on' });
    const { SettingsService } = await import('../src/settings/settings-service.js');
    expect(() => new SettingsService({ db, log: () => {} }).get()).not.toThrow();
  });
});

describe('rollbackLosses (IDX-708)', () => {
  it('counts chats started after the backup and older chats written to since, newest first', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'P', '/tmp/p', 'repo', 1, 1)").run();
    const chat = (id: string, title: string, created: number) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
      VALUES (?, 'p', 'personal', 'claude', ?, 'idle', ?, ?, ?)`).run(id, title, created, created, created);
    const msg = (sid: string, ts: number) => db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', '[]', ?)").run(`${sid}-${ts}`, sid, ts);
    chat('old-quiet', 'Old quiet', 100); msg('old-quiet', 150);
    chat('old-busy', 'Old busy', 100); msg('old-busy', 150); msg('old-busy', 600);
    chat('new', 'New chat', 700); msg('new', 710);
    expect(rollbackLosses(db, 500)).toEqual({ chatsStarted: 1, chatsWithNewMessages: 1, titles: ['New chat', 'Old busy'] });
    expect(rollbackLosses(db, 1000)).toEqual({ chatsStarted: 0, chatsWithNewMessages: 0, titles: [] });
  });
});

describe('version schemas file (IDX-708)', () => {
  it('records each version once, keeps the others, and ignores junk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-vs-'));
    try {
      expect(readVersionSchemas(dir)).toEqual({});
      recordVersionSchema(dir, '0.1.56', 29);
      recordVersionSchema(dir, '0.1.57', 30);
      recordVersionSchema(dir, '0.1.56', 29);
      expect(readVersionSchemas(dir)).toEqual({ '0.1.56': 29, '0.1.57': 30 });
      expect(JSON.parse(readFileSync(join(dir, ROLLBACK.versionSchemasFile), 'utf8'))).toEqual({ '0.1.56': 29, '0.1.57': 30 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('labs.* RPC (IDX-708)', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('reads, sets, broadcasts to every window, refuses unknown ids and wrong shapes, survives a restart, records the version schema', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-labs-'));
    const boot = async () => startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, labsFeatures: [BY_PROJECT, BY_CAP], ...hermeticClis(), drivers: { claude: (id) => new FakeDriver(id) } });
    host = await boot();
    const a = createRpcClient(new WebSocket(host.url));
    const b = createRpcClient(new WebSocket(host.url));
    await Promise.all([a.ready, b.ready]);
    const heard: LabsSnapshot[] = [];
    b.on('labs.changed', (s) => heard.push(s));
    expect((await a.call('labs.get', {})).features.map((f) => f.state)).toEqual(['limited', 'off']);
    await a.call('labs.set', { id: 'test.children', state: 'on' });
    await new Promise((r) => setTimeout(r, 50));
    expect(heard.at(-1)?.features.find((f) => f.id === 'test.children')?.state).toBe('on');
    await expect(a.call('labs.set', { id: 'nope', state: 'on' })).rejects.toThrow(/Unknown Labs feature/);
    await expect(a.call('labs.set', { id: 'test.children', state: 'always' } as never)).rejects.toThrow();
    await expect(a.call('labs.set', { id: 'test.children', stray: 1 } as never)).rejects.toThrow();
    a.close?.(); b.close?.();
    await host.close();
    host = await boot();
    const c = createRpcClient(new WebSocket(host.url));
    await c.ready;
    expect((await c.call('labs.get', {})).features.find((f) => f.id === 'test.children')?.state).toBe('on');
    expect(await c.call('rollback.losses', { since: 0 })).toEqual({ chatsStarted: 0, chatsWithNewMessages: 0, titles: [] });
    expect(existsSync(join(dir, ROLLBACK.versionSchemasFile))).toBe(true);
    expect(Object.values(readVersionSchemas(dir)).length).toBe(1);
    c.close?.();
  });
});

describe('ticket 1628: CEO and Team Lead starts Off in a stable build and On in a Nightly or dev build', () => {
  const ids = ['master.chat', 'master.fresh'];
  const at = (channel: 'stable' | 'nightly' | 'dev', db = openDatabase(':memory:')) => ({ db, svc: new LabsService({ db, log: () => {}, channel }) });
  it('stable: Off; nightly and dev: On; nothing else changes its default', () => {
    for (const id of ids) {
      expect(at('stable').svc.state(id), id).toBe('off');
      expect(at('nightly').svc.state(id), id).toBe('on');
      expect(at('dev').svc.state(id), id).toBe('on');
    }
    const stable = at('stable').svc.get().features, nightly = at('nightly').svc.get().features;
    const diff = stable.filter((f, i) => f.state !== nightly[i]!.state).map((f) => f.id).sort();
    expect(diff).toEqual([...ids].sort());
  });
  it("a person's own choice wins over the default, in both directions, and is kept when the same data opens in the other build", () => {
    const db = openDatabase(':memory:');
    at('nightly', db).svc.set({ id: 'master.chat', state: 'off' });
    expect(at('nightly', db).svc.state('master.chat')).toBe('off'); // Off chosen on Nightly stays Off
    expect(at('stable', db).svc.state('master.chat')).toBe('off');
    at('stable', db).svc.set({ id: 'master.fresh', state: 'on' });
    expect(at('stable', db).svc.state('master.fresh')).toBe('on'); // On chosen on stable stays On
    expect(at('nightly', db).svc.state('master.fresh')).toBe('on');
  });
  it('a stable build with the feature Off lists nothing for it: the switch row reads Off and the host gate refuses', () => {
    const { svc } = at('stable');
    expect(svc.allows('master.chat')).toBe(false);
    expect(svc.allows('master.fresh')).toBe(false);
  });
});
