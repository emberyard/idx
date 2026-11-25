import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DbProblemError, preflightDatabase } from '../src/db/safety.js';
import { hasAck, writeAck } from '../src/db/recovery-files.js';
import { classifySyncedPath, parseMounts, syncedDataFolder } from '../src/db/synced-folder.js';

/** IDX-1444: a data folder on iCloud Drive, Dropbox or a network drive is warned about before idx.db opens. */
const HOME = '/Users/me';
const none = { home: HOME, mounts: [] };
const log = () => undefined;

describe('IDX-1444 synced data folder', () => {
  it('names iCloud Drive, the CloudStorage providers, the old home folders and network mounts; a local folder is fine', () => {
    expect(classifySyncedPath(`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/IDX`, none)?.service).toBe('iCloud Drive');
    expect(classifySyncedPath(`${HOME}/Library/CloudStorage/Dropbox/IDX`, none)?.service).toBe('Dropbox');
    expect(classifySyncedPath(`${HOME}/Library/CloudStorage/GoogleDrive-me@x.com/My Drive/IDX`, none)?.service).toBe('Google Drive');
    expect(classifySyncedPath(`${HOME}/Library/CloudStorage/OneDrive-Personal/IDX`, none)?.service).toBe('OneDrive');
    expect(classifySyncedPath(`${HOME}/Library/CloudStorage/pCloud/IDX`, none)?.service).toBe('a cloud storage folder');
    expect(classifySyncedPath(`${HOME}/Dropbox/IDX`, none)?.service).toBe('Dropbox');
    expect(classifySyncedPath(`${HOME}/Library/Application Support/IDX`, none)).toBeNull();
    expect(classifySyncedPath(`${HOME}/Dropboxes/IDX`, none)).toBeNull(); // a prefix of a name is not the folder
    const mounts = parseMounts('/dev/disk3s1 on / (apfs, sealed, local, read-only, journaled)\n//me@nas/share on /Volumes/share (smbfs, nodev, nosuid, mounted by me)\n/dev/disk4s1 on /Volumes/USB (apfs, local, nodev)\n');
    expect(mounts).toContainEqual({ point: '/Volumes/share', type: 'smbfs' });
    expect(classifySyncedPath('/Volumes/share/IDX', { ...none, mounts })).toEqual({ service: 'a network drive', network: true });
    expect(classifySyncedPath('/Volumes/USB/IDX', { ...none, mounts })).toBeNull();
  });

  it('names the variant folders and FUSE mounts; ~/Documents is not guessed', () => {
    expect(classifySyncedPath(`${HOME}/Dropbox (Personal)/IDX`, none)?.service).toBe('Dropbox');
    expect(classifySyncedPath(`${HOME}/OneDrive - Acme/IDX`, none)?.service).toBe('OneDrive');
    expect(classifySyncedPath(`${HOME}/Nextcloud/IDX`, none)?.service).toBe('Nextcloud');
    expect(classifySyncedPath(`${HOME}/Documents/IDX`, none)).toBeNull();
    expect(classifySyncedPath('/Volumes/remote/IDX', { ...none, mounts: [{ point: '/Volumes/remote', type: 'macfuse' }] })?.network).toBe(true);
  });

  it('a synced folder that also shrank: both warnings can be passed in one start, no loop', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1444-ack-')));
    const t = 1_900_000_000_000;
    writeAck(dir, 'synced-folder', t);
    writeAck(dir, 'shrunk', t + 1000);
    expect(hasAck(dir, 'synced-folder', t + 2000)).toBe(true);
    expect(hasAck(dir, 'shrunk', t + 2000)).toBe(true);
    expect(hasAck(dir, 'backup-failed', t + 2000)).toBe(false);
  });

  it('follows a link: the default folder moved into iCloud Drive with a link left behind', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1444-')));
    const home = join(root, 'home');
    const real = join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'IDX');
    mkdirSync(real, { recursive: true });
    mkdirSync(join(home, 'Library', 'Application Support'), { recursive: true });
    const link = join(home, 'Library', 'Application Support', 'IDX');
    symlinkSync(real, link);
    expect(syncedDataFolder(link, { home, mounts: [] })).toEqual({ service: 'iCloud Drive', network: false, realPath: real, linked: true });
    expect(syncedDataFolder(join(root, 'elsewhere'), { home, mounts: [] })).toBeNull();
  });

  it('start-up stops with a synced-folder warning before idx.db opens; Open it anyway lets this one start through', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1444-pre-')));
    const info = { service: 'Dropbox', network: false, realPath: dir, linked: false };
    const now = () => 1_900_000_000_000;
    const err = await preflightDatabase(dir, { appSchema: 1, now, log, appVersion: null, synced: () => info }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbProblemError);
    expect((err as DbProblemError).report.kind).toBe('synced-folder');
    expect((err as DbProblemError).report.synced).toEqual(info);
    writeAck(dir, 'synced-folder', now());
    await expect(preflightDatabase(dir, { appSchema: 1, now, log, appVersion: null, synced: () => info })).resolves.toBeUndefined();
    await expect(preflightDatabase(dir, { appSchema: 1, now, log, appVersion: null, synced: () => null })).resolves.toBeUndefined();
  });
});
