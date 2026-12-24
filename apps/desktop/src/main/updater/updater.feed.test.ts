import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronUpdater from 'electron-updater';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../../shared/bridge';
import { UpdaterController, type UpdateNotice, type UpdaterLike } from './updater';

/**
 * IDX-226: the REAL electron-updater (version check, semver compare, download cache) against a fake feed on localhost
 * that serves 0.1.23, then 0.1.24 (tiny fake zips; no GitHub, no real release). Only the macOS-specific parts are
 * replaced: the download itself (plain node http instead of Electron's `net`) and Squirrel.Mac (nothing installs).
 */
const { AppUpdater } = electronUpdater;
// builder-util-runtime is electron-updater's own dependency (not ours): load it from where electron-updater sits.
const { HttpExecutor } = createRequire(createRequire(import.meta.url).resolve('electron-updater'))('builder-util-runtime') as { HttpExecutor: new () => object };

class NodeHttp extends HttpExecutor {
  createRequest(options: Parameters<typeof httpRequest>[0], callback: (res: never) => void) { return httpRequest(options, callback as never); }
}

const zipBody = (v: string): Buffer => Buffer.from(`fake zip for ${v}`.padEnd(2048, '.'));
const sha512 = (b: Buffer): string => createHash('sha512').update(b).digest('base64');

describe('UpdaterController against a fake localhost feed with the real electron-updater (IDX-226)', () => {
  let server: Server;
  let dir: string;
  let feed = { version: '0.1.23', status: 200 };
  const hits: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? '');
      if (feed.status !== 200) { res.writeHead(feed.status).end('boom'); return; }
      if (req.url?.startsWith('/latest-mac.yml')) {
        const v = feed.version; const b = zipBody(v);
        res.writeHead(200, { 'content-type': 'text/yaml' }).end(`version: ${v}\nfiles:\n  - url: IDX-${v}-arm64-mac.zip\n    sha512: ${sha512(b)}\n    size: ${b.length}\npath: IDX-${v}-arm64-mac.zip\nsha512: ${sha512(b)}\nreleaseDate: '2026-10-14T00:00:00.000Z'\n`);
        return;
      }
      const m = /IDX-(\d+\.\d+\.\d+)-arm64-mac\.zip/.exec(req.url ?? '');
      if (m?.[1]) { const b = zipBody(m[1]); res.writeHead(200, { 'content-length': b.length }).end(b); return; }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  });
  afterAll(() => { server.close(); });

  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'idx-feed-')); feed = { version: '0.1.23', status: 200 }; hits.length = 0; });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function build() {
    const cfg = join(dir, 'app-update.yml');
    writeFileSync(cfg, 'provider: generic\nurl: http://127.0.0.1/\nupdaterCacheDirName: idx-test-updater\n');
    const app = { version: '0.1.22', name: 'IDX', isPackaged: true, appUpdateConfigPath: cfg, userDataPath: dir, baseCachePath: join(dir, 'cache'), whenReady: async () => {}, relaunch: () => {}, quit: () => {}, onQuit: () => {} };
    class FakeMac extends AppUpdater {
      constructor() { super(null, app); (this as unknown as { httpExecutor: unknown }).httpExecutor = new NodeHttp(); (this as unknown as { _testOnlyOptions: unknown })._testOnlyOptions = { platform: 'darwin' }; }
      quitAndInstall(): void {}
      protected doDownloadUpdate(opts: unknown): Promise<string[]> {
        const o = opts as { updateInfoAndProvider: { provider: { resolveFiles(i: unknown): { url: URL; info: { sha512: string; size: number } }[] }; info: unknown } };
        const fileInfo = o.updateInfoAndProvider.provider.resolveFiles(o.updateInfoAndProvider.info)[0];
        return (this as unknown as { executeDownload(t: unknown): Promise<string[]> }).executeDownload({
          fileExtension: 'zip', fileInfo, downloadUpdateOptions: opts,
          task: async (dest: string, dl: { onProgress?: (p: { percent: number }) => void }) => {
            const body = await fetch(fileInfo!.url).then(async (r) => Buffer.from(await r.arrayBuffer()));
            writeFileSync(dest, body); dl.onProgress?.({ percent: 100 });
          },
          done: async (event: unknown) => { (this as unknown as { dispatchUpdateDownloaded(e: unknown): void }).dispatchUpdateDownloaded(event); return []; },
        });
      }
    }
    const u = new FakeMac();
    u.setFeedURL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const statuses: UpdateStatus[] = [];
    const notices: UpdateNotice[] = [];
    let skipped: string | undefined;
    const c = new UpdaterController({
      updater: u as unknown as UpdaterLike, isDev: false, currentVersion: '0.1.22', now: () => 1_700_000_000_000,
      emit: (s) => { statuses.push(s); }, resetNetwork: async () => {}, prepareForQuit: async () => {}, relaunch: () => {}, log: () => {},
      notify: (n) => { notices.push(n); }, skipStore: { get: () => skipped, set: (v) => { skipped = v; } },
      checkDelayMs: 0, periodicMs: 1e9, installDelayMs: 0, retryBackoffMs: [], checkRetryMs: [],
    });
    const settle = async (pred: (s: UpdateStatus) => boolean) => { await vi.waitFor(() => { expect(pred(c.getStatus())).toBe(true); }, { timeout: 5000, interval: 20 }); };
    return { c, statuses, notices, settle, pending: () => readdirSync(join(dir, 'cache', 'idx-test-updater', 'pending')).filter((f) => f.endsWith('.zip')) };
  }

  it('ready 0.1.23, then 0.1.24 appears: the periodic check finds it, downloads it and REPLACES the ready state', async () => {
    const t = build();
    t.c.check();
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.23');
    expect(t.pending()).toEqual(['IDX-0.1.23-arm64-mac.zip']);

    feed.version = '0.1.24';
    t.c.check(); // what the 4-hourly timer does
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.24');
    const seen = t.statuses.map((s) => s.phase === 'ready' || s.phase === 'available' || s.phase === 'downloading' ? `${s.phase}:${s.version}` : s.phase);
    expect(seen).toContain('available:0.1.24');
    expect(seen.indexOf('available:0.1.24')).toBeGreaterThan(seen.indexOf('ready:0.1.23'));
    expect(t.statuses.find((s) => s.phase === 'available' && s.version === '0.1.24')).toMatchObject({ replaces: '0.1.23' });
    expect(t.pending()).toEqual(['IDX-0.1.24-arm64-mac.zip']); // the stale 0.1.23 download is gone
    expect(t.notices).toEqual([{ kind: 'ready', version: '0.1.23', manual: false }, { kind: 'ready', version: '0.1.24', manual: false }]);
  });

  it('a manual check while 0.1.23 is ready really asks the feed, and finds 0.1.24', async () => {
    const t = build();
    t.c.check();
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.23');
    const before = hits.length;
    feed.version = '0.1.24';
    t.c.check({ manual: true, quiet: true });
    await vi.waitFor(() => { expect(hits.length).toBeGreaterThan(before); });
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.24');
    expect(t.statuses.some((s) => s.phase === 'ready' && s.checking)).toBe(true);
  });

  it('a manual check with nothing newer says so on the ready update, with the time, and does not download again', async () => {
    const t = build();
    t.c.check();
    await t.settle((s) => s.phase === 'ready');
    const zips = hits.filter((h) => h.endsWith('.zip')).length;
    t.c.check({ manual: true });
    await t.settle((s) => s.phase === 'ready' && !s.checking && s.checkedAt !== undefined);
    expect(t.notices.at(-1)).toEqual({ kind: 'ready', version: '0.1.23', manual: true });
    expect(hits.filter((h) => h.endsWith('.zip')).length).toBe(zips);
  });

  it('a failing feed shows a failure with a reason; Retry works once the feed is back', async () => {
    const t = build();
    feed.status = 500;
    t.c.check({ manual: true, quiet: true });
    await t.settle((s) => s.phase === 'error');
    feed.status = 200;
    t.c.check({ manual: true, quiet: true }); // Retry
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.23');
  });

  it('Skip this version: 0.1.23 stays quiet, 0.1.24 is offered again', async () => {
    const t = build();
    t.c.check();
    await t.settle((s) => s.phase === 'ready');
    t.c.skip();
    expect(t.c.getStatus()).toMatchObject({ phase: 'ready', version: '0.1.23', skipped: true });
    feed.version = '0.1.24';
    t.c.check();
    await t.settle((s) => s.phase === 'ready' && s.version === '0.1.24');
    expect(t.c.getStatus()).not.toHaveProperty('skipped');
    expect(t.notices.map((n) => n.kind === 'ready' && n.version)).toEqual(['0.1.23', '0.1.24']);
  });
});
