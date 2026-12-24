import { describe, expect, it, vi } from 'vitest';
import { ROLLBACK } from '@idx/protocol/config-desktop';
import { decideRestore, findPreviousRelease, parseLatestMacYml, parseReleasesAtom, pickBackup, pickPrevious, schemaOf } from './rollback-feed';
import { RollbackController, devRollback, type RollbackDeps, type RollbackUpdater } from './rollback';

/** A fake of the public feed (never the real GitHub): the Atom list + one latest-mac.yml per tag. */
const atom = (tags: string[]) => `<?xml version="1.0"?><feed>${tags.map((t, i) => `<entry><id>tag:github.com,2008:Repository/1/${t}</id><updated>2026-10-${String(28 - i).padStart(2, '0')}T10:00:00Z</updated><link rel="alternate" type="text/html" href="https://github.com/emberyard/idx-releases/releases/tag/${t}"/><title>${t}</title></entry>`).join('')}</feed>`;
const yml = (v: string) => `version: ${v}\nfiles:\n  - url: IDX-${v}-arm64-mac.zip\n    sha512: abc\n    size: 1\n  - url: IDX-${v}-arm64.dmg\n    sha512: def\n    size: 2\npath: IDX-${v}-arm64-mac.zip\nsha512: abc\nreleaseDate: '2026-10-28T10:00:00.000Z'\n`;
const FEED = { base: 'http://127.0.0.1:1', owner: 'emberyard', repo: 'idx-releases' };
function fetchFrom(tags: string[]): (url: string) => Promise<string> {
  return async (url) => {
    if (url.endsWith('/releases.atom')) return atom(tags);
    const m = /\/releases\/download\/(v[^/]+)\/latest-mac\.yml$/.exec(url);
    if (m && tags.includes(m[1]!)) return yml(m[1]!.slice(1));
    throw new Error(`HTTP 404 for ${url}`);
  };
}

describe('rollback feed (IDX-708)', () => {
  it('reads tags from the Atom list, skipping pre-releases and odd tags', () => {
    expect(parseReleasesAtom(atom(['v0.1.56', 'v0.2.0-beta.1', 'nightly', 'v0.1.55'])).map((r) => r.version)).toEqual(['0.1.56', '0.1.55']);
  });
  it('reads version, date and files from latest-mac.yml', () => {
    expect(parseLatestMacYml(yml('0.1.55'))).toEqual({ version: '0.1.55', releaseDate: '2026-10-28T10:00:00.000Z', files: ['IDX-0.1.55-arm64-mac.zip', 'IDX-0.1.55-arm64.dmg'] });
  });
  it('the previous release is the newest older one, never below the minimum target and never the running one', () => {
    const list = ['0.1.57', '0.1.56', '0.1.54', '0.1.55', '0.1.42'].map((version) => ({ version }));
    expect(pickPrevious(list, '0.1.56')?.version).toBe('0.1.55');
    expect(pickPrevious([{ version: '0.1.42' }], '0.1.56')).toBeNull();
    expect(pickPrevious([{ version: ROLLBACK.minTarget }], '0.1.56')?.version).toBe(ROLLBACK.minTarget);
  });
  it('IDX-1189: a version that was tagged but never published is not offered; the previous published release is', () => {
    const list = ['0.1.82', '0.1.81', '0.1.80'].map((version) => ({ version }));
    expect(pickPrevious(list, '0.1.83')?.version).toBe('0.1.81');
    expect(pickPrevious([{ version: '0.1.82' }], '0.1.83')).toBeNull();
  });
  it('finds the previous release with its zip and DMG on the tag download folder', async () => {
    const r = await findPreviousRelease(FEED, '0.1.56', fetchFrom(['v0.1.56', 'v0.1.55']));
    expect(r).toEqual({
      version: '0.1.55', tag: 'v0.1.55', date: '2026-10-28',
      downloadBase: 'http://127.0.0.1:1/emberyard/idx-releases/releases/download/v0.1.55/',
      zipUrl: 'http://127.0.0.1:1/emberyard/idx-releases/releases/download/v0.1.55/IDX-0.1.55-arm64-mac.zip',
      dmgUrl: 'http://127.0.0.1:1/emberyard/idx-releases/releases/download/v0.1.55/IDX-0.1.55-arm64.dmg',
    });
    expect(await findPreviousRelease(FEED, '0.1.56', fetchFrom(['v0.1.56']))).toBeNull();
  });
  it('a tag whose yml names another version is refused', async () => {
    await expect(findPreviousRelease(FEED, '0.1.56', async (u) => (u.endsWith('.atom') ? atom(['v0.1.55']) : yml('0.1.54')))).rejects.toThrow(/describes version 0.1.54/);
  });
  it('the target schema: what this Mac recorded, else the frozen table, else unknown', () => {
    expect(schemaOf('0.1.55', {})).toBe(28);
    expect(schemaOf('0.1.57', { '0.1.57': 30 })).toBe(30);
    expect(schemaOf('0.9.9', {})).toBeNull();
  });
  it('restore: none on the same schema, the newest matching usable backup on a lower one, blocked without one or when unknown', () => {
    const backups = [
      { name: 'idx-a-daily-v28.db', createdAt: 100, schema: 28, usable: true },
      { name: 'idx-b-pre-migration-v28.db', createdAt: 200, schema: 28, usable: true },
      { name: 'idx-c-daily-v29.db', createdAt: 300, schema: 29, usable: true },
      { name: 'idx-d-broken-v28.db', createdAt: 400, schema: 28, usable: false },
    ];
    expect(decideRestore({ currentSchema: 28, targetSchema: 28, backups })).toEqual({ kind: 'none' });
    expect(decideRestore({ currentSchema: 29, targetSchema: 28, backups })).toEqual({ kind: 'required', backup: { name: 'idx-b-pre-migration-v28.db', createdAt: 200, schema: 28 } });
    expect(decideRestore({ currentSchema: 29, targetSchema: 27, backups })).toEqual({ kind: 'no-backup' });
    expect(decideRestore({ currentSchema: 29, targetSchema: null, backups })).toEqual({ kind: 'unknown' });
    expect(pickBackup([], 28)).toBeNull();
  });
});

function fakeUpdater(opts: { offer?: string; failDownload?: boolean } = {}) {
  const calls: string[] = [];
  const listeners = new Map<string, Set<(a: unknown) => void>>();
  const u: RollbackUpdater & { calls: string[] } = {
    calls, autoDownload: true, allowDowngrade: false,
    setFeedURL: (o) => { calls.push(`feed:${o.provider}:${'url' in o ? o.url : `${o.owner}/${o.repo}`}`); },
    checkForUpdates: async () => { calls.push(`check:downgrade=${u.allowDowngrade}:auto=${u.autoDownload}`); return { updateInfo: { version: opts.offer ?? '0.1.55' } }; },
    downloadUpdate: async () => {
      calls.push('download');
      listeners.get('download-progress')?.forEach((l) => l({ percent: 50 }));
      if (opts.failDownload) throw new Error('sha512 checksum mismatch\nstack');
    },
    on: (e, cb) => { const s = listeners.get(e) ?? new Set(); s.add(cb); listeners.set(e, s); },
    removeListener: (e, cb) => { listeners.get(e)?.delete(cb); },
    quitAndInstall: (silent, run) => { calls.push(`quitAndInstall:${silent}:${run}`); },
  };
  return u;
}

function make(over: Partial<RollbackDeps> & { u?: ReturnType<typeof fakeUpdater>; schema?: number | null; backups?: RollbackDeps['data']['backups'] } = {}) {
  const order: string[] = [];
  const u = over.u ?? fakeUpdater();
  const d: RollbackDeps = {
    currentVersion: '0.1.56', updaterAllowed: true, feed: FEED, fetchText: fetchFrom(['v0.1.56', 'v0.1.55']),
    data: {
      currentSchema: () => (over.schema === undefined ? 29 : over.schema),
      recordedSchemas: () => ({ '0.1.56': 29 }),
      backups: over.backups ?? (() => [{ name: 'idx-20261028T100000000Z-pre-migration-v28.db', createdAt: 1_000, schema: 28, usable: true }]),
    },
    updater: u,
    pauseUpdates: () => order.push('pause'), resumeUpdates: () => order.push('resume'),
    confirmStop: async () => { order.push('confirmStop'); return true; },
    stopEverything: async () => { order.push('stop'); },
    restore: (name) => { order.push(`restore:${name}`); },
    relaunch: () => order.push('relaunch'), quit: () => order.push('quit'),
    openExternal: async (url) => { order.push(`open:${url}`); },
    emit: (p) => order.push(`emit:${p.phase}`),
    log: () => {},
    ...over,
  };
  return { c: new RollbackController(d), order, u };
}

describe('RollbackController (IDX-708)', () => {
  it('info: the previous release, both schemas, the restore it needs, and whether the updater does it', async () => {
    const { c, u } = make();
    expect(await c.info()).toMatchObject({ state: 'ready', current: '0.1.56', target: { version: '0.1.55' }, currentSchema: 29, targetSchema: 28, restore: { kind: 'required' }, viaUpdater: true });
    expect(u.calls).toEqual([]); // info never touches the updater (no download)
  });

  it('info: a feed that cannot be read, and a feed with nothing older, say so plainly', async () => {
    expect(await make({ fetchText: async () => { throw new Error('HTTP 503'); } }).c.info()).toEqual({ state: 'unavailable', reason: 'feed', message: ROLLBACK.copy.feedFailed('HTTP 503') });
    expect(await make({ fetchText: fetchFrom(['v0.1.56']) }).c.info()).toMatchObject({ state: 'unavailable', reason: 'none' });
  });

  it('install: downloads with downgrade allowed, then stops everything, restores the backup, and only then switches', async () => {
    const { c, order, u } = make();
    expect(await c.install('0.1.55')).toEqual({ ok: true });
    expect(u.calls).toEqual([
      'feed:generic:http://127.0.0.1:1/emberyard/idx-releases/releases/download/v0.1.55/',
      'check:downgrade=true:auto=false', 'download', 'quitAndInstall:true:true',
    ]);
    expect(order.filter((x) => !x.startsWith('emit'))).toEqual(['confirmStop', 'pause', 'stop', 'restore:idx-20261028T100000000Z-pre-migration-v28.db']);
    expect(order).toContain('emit:downloading');
    expect(order.indexOf('emit:installing')).toBeLessThan(order.indexOf('stop'));
  });

  it('ticket 1926: the installer gets the older build only after the database is restored', async () => {
    const u = fakeUpdater();
    const { c, order } = make({ u });
    Object.assign(u, { stage: async () => { order.push('stage'); } });
    await c.install('0.1.55');
    expect(order.filter((x) => /^(stop|restore|stage)/.test(x)).map((x) => x.split(':')[0])).toEqual(['stop', 'restore', 'stage']);
  });

  it('ticket 1926: the installer refusing puts the database back and starts this version again', async () => {
    const u = fakeUpdater();
    const { c, order } = make({ u, restore: () => () => { order.push('undo'); } });
    Object.assign(u, { stage: async () => { throw new Error('signature'); } });
    expect((await c.install('0.1.55')).ok).toBe(false);
    expect(order.filter((x) => ['undo', 'relaunch', 'quit'].includes(x))).toEqual(['undo', 'relaunch', 'quit']);
    expect(u.calls.some((x) => x.startsWith('quitAndInstall'))).toBe(false);
  });

  it('install: same schema = no restore', async () => {
    const { c, order } = make({ schema: 28 });
    expect(await c.install('0.1.55')).toEqual({ ok: true });
    expect(order.some((x) => x.startsWith('restore'))).toBe(false);
  });

  it('install: a failed download changes nothing, gives the updater back and offers the DMG', async () => {
    const u = fakeUpdater({ failDownload: true });
    const { c, order } = make({ u });
    const r = await c.install('0.1.55');
    expect(r).toEqual({ ok: false, fallback: true, message: ROLLBACK.copy.updaterFailed('sha512 checksum mismatch') });
    expect(order).not.toContain('stop');
    expect(order.some((x) => x.startsWith('restore'))).toBe(false);
    expect(order).toContain('resume');
    expect(u.calls.at(-1)).toBe('feed:github:emberyard/idx-releases');
    expect(u.allowDowngrade).toBe(false);
    expect(u.autoDownload).toBe(true);
  });

  it('install: the updater offering another version is a failure, before anything is stopped', async () => {
    const { c, order } = make({ u: fakeUpdater({ offer: '0.1.56' }) });
    expect((await c.install('0.1.55')).ok).toBe(false);
    expect(order).not.toContain('stop');
  });

  it('install: a restore that fails never switches; this version starts again on the data as it was', async () => {
    const { c, order, u } = make({ restore: () => { throw new Error('disk full'); } });
    expect((await c.install('0.1.55')).ok).toBe(false);
    expect(u.calls).not.toContain('quitAndInstall:true:true');
    expect(order.slice(-2)).toEqual(['relaunch', 'quit']);
  });

  it('install: refused when no backup the older version can open exists, or its format is unknown', async () => {
    const none = make({ backups: () => [] });
    expect(await none.c.install('0.1.55')).toEqual({ ok: false, message: ROLLBACK.copy.noBackup('0.1.55') });
    expect(none.order).toEqual([]);
    const unknown = make({ fetchText: fetchFrom(['v0.9.8', 'v0.9.7']), currentVersion: '0.9.8' }); // a version no release table knows (a real one goes stale at each bump)
    expect(await unknown.c.install('0.9.7')).toEqual({ ok: false, message: ROLLBACK.copy.unknownSchema('0.9.7') });
  });

  it('install: chats kept by the quit guard = nothing happens', async () => {
    const { c, order, u } = make({ confirmStop: async () => false });
    expect(await c.install('0.1.55')).toEqual({ ok: false, cancelled: true, message: '' });
    expect(u.calls).toEqual([]);
    expect(order).toEqual([]);
  });

  it('install: a build that may not use the updater goes to the DMG path at once', async () => {
    const { c, u } = make({ updaterAllowed: false });
    expect(await c.install('0.1.55')).toMatchObject({ ok: false, fallback: true });
    expect(u.calls).toEqual([]);
  });

  it('fallback: opens the DMG URL from the feed, then restore-and-quit stops, restores and quits without relaunching', async () => {
    const { c, order } = make();
    expect(await c.openDmg('0.1.55')).toEqual({ ok: true });
    expect(order).toEqual(['open:http://127.0.0.1:1/emberyard/idx-releases/releases/download/v0.1.55/IDX-0.1.55-arm64.dmg']);
    expect(await c.restoreAndQuit('0.1.55')).toEqual({ ok: true });
    expect(order.slice(1)).toEqual(['confirmStop', 'stop', 'restore:idx-20261028T100000000Z-pre-migration-v28.db', 'quit']);
  });

  it('a failed shutdown after the download puts the updater back and does not install', async () => {
    const { c, order, u } = make({ stopEverything: async () => { order.push('stop'); throw new Error('supervisor'); } });
    const r = await c.install('0.1.55');
    expect(r).toEqual({ ok: false, message: 'supervisor' });
    expect(u.allowDowngrade).toBe(false);
    expect(u.autoDownload).toBe(true);
    expect(u.calls.filter((x) => x.startsWith('feed:')).at(-1)).toMatch(/^feed:github:/);
    expect(order).toContain('resume');
    expect(u.calls.some((x) => x.startsWith('quitAndInstall'))).toBe(false);
  });

  it('guided rollback does not quit when stopping the app fails', async () => {
    const { c, order } = make({ stopEverything: async () => { order.push('stop'); throw new Error('supervisor'); } });
    expect(await c.restoreAndQuit('0.1.55')).toEqual({ ok: false, message: 'supervisor' });
    expect(order).not.toContain('quit');
    expect(order).not.toContain('relaunch');
  });

  it('a dev build without the test feed explains and does nothing', async () => {
    const dev = devRollback();
    expect(await dev.info()).toEqual({ state: 'unavailable', reason: 'dev', message: ROLLBACK.copy.unavailableDev });
    expect((await dev.install('0.1.55')).ok).toBe(false);
  });

  it('never runs two at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { c } = make({ stopEverything: () => gate });
    const first = c.install('0.1.55');
    await vi.waitFor(async () => expect(await c.install('0.1.55')).toEqual({ ok: false, message: 'Already in progress.' }));
    release();
    expect(await first).toEqual({ ok: true });
  });
});
