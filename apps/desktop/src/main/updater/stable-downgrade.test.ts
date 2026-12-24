import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME } from '@idx/protocol/config';

/**
 * Security review 22 Nov, finding 25: Stable and Nightly share the updater code that sets `allowDowngrade`. Whatever path a packaged
 * stable build takes (start-up, Install previous version that worked, one that failed, one whose restore failed), it ends with
 * downgrade off. The fake autoUpdater copies electron-updater 6.8.9's `channel` setter, which turns `allowDowngrade` on
 * (node_modules/electron-updater/out/AppUpdater.js, `set channel`).
 */
class FakeAutoUpdater extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  allowDowngrade = false;
  allowPrerelease = false;
  logger: unknown = null;
  #channel: string | null = null;
  offer = '0.1.55';
  failDownload = false;
  installs = 0;
  get channel(): string | null { return this.#channel; }
  set channel(v: string | null) { this.#channel = v; this.allowDowngrade = true; }
  setFeedURL(): void {}
  async checkForUpdates() { return { updateInfo: { version: this.offer } }; }
  async downloadUpdate() { if (this.failDownload) throw new Error('sha512 checksum mismatch'); }
  quitAndInstall(): void { this.installs++; /* a quit that never happens: the app keeps running */ }
}

const fake = new FakeAutoUpdater();
// ticket 1926: the system installer: it has the update as soon as it is asked.
function squirrel() {
  const got = new Set<() => void>();
  return { on: (e: string, cb: () => void) => { if (e === 'update-downloaded') got.add(cb); }, removeListener: (_e: string, cb: () => void) => { got.delete(cb); }, checkForUpdates: () => { for (const cb of [...got]) cb(); } };
}
vi.mock('electron', () => ({
  app: { isPackaged: true, getName: () => PRODUCT_NAME },
  autoUpdater: squirrel(),
  net: { fetch: async () => { throw new Error('no network in tests'); } },
  session: { defaultSession: {} },
}));
vi.mock('electron-updater', () => ({ default: { autoUpdater: fake } }));

const { electronUpdaterLike } = await import('./electron');
const { UpdaterController } = await import('./updater');
const { RollbackController } = await import('./rollback');

// The same fake public feed as rollback.test.ts (never the real GitHub): the Atom list + one latest-mac.yml per tag.
const atom = (tags: string[]) => `<?xml version="1.0"?><feed>${tags.map((t, i) => `<entry><id>tag:github.com,2008:Repository/1/${t}</id><updated>2026-10-${String(28 - i).padStart(2, '0')}T10:00:00Z</updated><link rel="alternate" type="text/html" href="https://github.com/emberyard/idx-releases/releases/tag/${t}"/><title>${t}</title></entry>`).join('')}</feed>`;
const yml = (v: string) => `version: ${v}\nfiles:\n  - url: IDX-${v}-arm64-mac.zip\n    sha512: abc\n    size: 1\n  - url: IDX-${v}-arm64.dmg\n    sha512: def\n    size: 2\npath: IDX-${v}-arm64-mac.zip\nsha512: abc\nreleaseDate: '2026-10-28T10:00:00.000Z'\n`;
const FEED = { base: 'http://127.0.0.1:1', owner: 'emberyard', repo: 'idx-releases' };
const TAGS = ['v0.1.56', 'v0.1.55'];
const fetchText = async (url: string): Promise<string> => {
  if (url.endsWith('/releases.atom')) return atom(TAGS);
  const m = /\/releases\/download\/(v[^/]+)\/latest-mac\.yml$/.exec(url);
  if (m && TAGS.includes(m[1]!)) return yml(m[1]!.slice(1));
  throw new Error(`HTTP 404 for ${url}`);
};

function stableApp(opts: { schema?: number; restoreFails?: boolean } = {}) {
  const u = electronUpdaterLike(() => {});
  const updater = new UpdaterController({
    updater: u, isDev: false, currentVersion: '0.1.56', now: () => 1000, emit: () => {}, resetNetwork: async () => {}, prepareForQuit: async () => {}, relaunch: () => {}, log: () => {},
    checkDelayMs: 60_000, periodicMs: 4 * 3600_000, installDelayMs: 3000, retryBackoffMs: [2000], checkRetryMs: [300_000],
  });
  updater.start();
  const rollback = new RollbackController({
    currentVersion: '0.1.56', updaterAllowed: true, feed: FEED, fetchText,
    data: { currentSchema: () => opts.schema ?? 29, recordedSchemas: () => ({ '0.1.56': 29 }), backups: () => [{ name: 'idx-pre-migration-v28.db', createdAt: 1, schema: 28, usable: true }] },
    updater: fake as never, pauseUpdates: () => {}, resumeUpdates: () => {}, confirmStop: async () => true, stopEverything: async () => {},
    restore: () => { if (opts.restoreFails) throw new Error('disk full'); }, relaunch: () => {}, quit: () => {}, openExternal: async () => {}, emit: () => {}, log: () => {},
  });
  return { rollback };
}

describe('a packaged stable build never keeps downgrade on (finding 25)', () => {
  it('start-up: the channel setter turns it on, the stable policy puts it back off', () => {
    stableApp();
    expect(fake.channel).toBe('latest');
    expect(fake.allowDowngrade).toBe(false);
  });

  it('after Install previous version (the downloaded build is handed over, even if the app is still running)', async () => {
    const { rollback } = stableApp();
    const before = fake.installs;
    expect(await rollback.install('0.1.55')).toEqual({ ok: true });
    expect(fake.installs).toBe(before + 1);
    expect(fake.allowDowngrade).toBe(false);
  });

  it('after a rollback that failed (download refused)', async () => {
    const { rollback } = stableApp();
    fake.failDownload = true;
    try {
      const r = await rollback.install('0.1.55');
      expect(r.ok).toBe(false);
      expect(fake.allowDowngrade).toBe(false);
    } finally { fake.failDownload = false; }
  });

  it('after a rollback whose backup restore failed (it does not switch)', async () => {
    const { rollback } = stableApp({ restoreFails: true });
    expect((await rollback.install('0.1.55')).ok).toBe(false);
    expect(fake.allowDowngrade).toBe(false);
  });
});
