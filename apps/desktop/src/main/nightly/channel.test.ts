import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NIGHTLY_CHANNEL } from '@idx/protocol/config';
import { applyFailure, busyCounts, channelDir, readNightlyInfo } from './channel';
import { nightlyLabel } from '@idx/protocol/nightly-label';

const home = () => { const h = join(tmpdir(), `idx-1363-${Date.now()}-${Math.random().toString(16).slice(2)}`); mkdirSync(channelDir(h), { recursive: true }); return h; };
const write = (h: string, v: unknown) => writeFileSync(join(channelDir(h), NIGHTLY_CHANNEL.applyResultFile), JSON.stringify(v));

describe('applyFailure (IDX-1363: the update pill says why a Restart did not install)', () => {
  it('reports a refused apply of the staged build', () => {
    const h = home();
    write(h, { sha: 'abc', at: 7, ok: false, why: 'Nightly did not close.' });
    expect(applyFailure(h, 'abc')).toEqual({ sha: 'abc', at: 7, why: 'Nightly did not close.' });
  });
  it('ignores a success, another build, nothing staged, a missing or broken file', () => {
    const h = home();
    expect(applyFailure(h, 'abc')).toBeNull();
    write(h, { sha: 'abc', at: 7, ok: true });
    expect(applyFailure(h, 'abc')).toBeNull();
    write(h, { sha: 'old', at: 7, ok: false, why: 'x' });
    expect(applyFailure(h, 'abc')).toBeNull();
    expect(applyFailure(h, undefined)).toBeNull();
    writeFileSync(join(channelDir(h), NIGHTLY_CHANNEL.applyResultFile), '{');
    expect(applyFailure(h, 'abc')).toBeNull();
  });
});

describe('readNightlyInfo and the manifest (IDX-1630: old and new manifests both read)', () => {
  const putManifest = (h: string, m: unknown) => writeFileSync(join(channelDir(h), NIGHTLY_CHANNEL.manifestFile), JSON.stringify(m));
  const read = (h: string) => readNightlyInfo({ resourcesPath: join(h, 'none'), appPath: join(h, 'none'), home: h, userData: join(h, 'ud') });
  const old = { schema: 1, sha: 'a'.repeat(40), builtAt: '2026-12-03T08:00:00.000Z', staged: { sha: 'b'.repeat(40), builtAt: '2026-12-03T09:00:00.000Z', prs: [{ number: 1, title: 'x' }] }, previous: null };

  it('a new manifest (build number, base version) reads, and its label names the build of the day', () => {
    const h = home();
    putManifest(h, { ...old, buildDay: { date: '2026-12-03', n: 2 }, staged: { ...old.staged, buildOfDay: 2, baseVersion: '0.1.90' } });
    const s = read(h).staged!;
    expect(s.sha).toBe('b'.repeat(40));
    const l = nightlyLabel({ builtAt: s.builtAt, buildOfDay: s.buildOfDay, baseVersion: s.baseVersion, sha: s.sha, prCount: s.prs?.length, timeZone: 'UTC' });
    expect(l.title).toBe('0.1.90-nightly.20261203.2');
    expect(l.detail).toBe('0.1.90 · bbbbbbbbb');
  });
  it('an old manifest (no new fields) still reads: the staged sha is the same and the label falls back to the time', () => {
    const h = home();
    putManifest(h, old);
    const s = read(h).staged!;
    expect(s.sha).toBe('b'.repeat(40));
    expect(nightlyLabel({ builtAt: s.builtAt, buildOfDay: s.buildOfDay, sha: s.sha, timeZone: 'UTC' }).title).toBe('Nightly 3 Dec · 09:00');
  });
});

describe('IDX-1603 busyCounts: what the update script reads as running', () => {
  it('counts a chat waiting on you or holding background agents, which the Working count misses', () => {
    expect(busyCounts({ chats: 0, jobs: 0 }, ['Plan (waiting on you)', 'Fix (2 helpers running)']).chats).toBe(2);
  });
  it('keeps the larger of the two answers and never lowers the job count', () => {
    expect(busyCounts({ chats: 3, jobs: 1 }, ['A (working)'])).toEqual({ chats: 3, jobs: 1 });
  });
  it('a host that could not say reads as busy, never as nothing', () => {
    expect(busyCounts({ chats: 0, jobs: 0 }, null).chats).toBe(1);
  });
  it('nothing running reads as nothing', () => {
    expect(busyCounts({ chats: 0, jobs: 0 }, [])).toEqual({ chats: 0, jobs: 0 });
  });
});

describe('ticket 1863: files swapped under the open app', () => {
  const app = (info: unknown) => { const h = home(); mkdirSync(join(h, 'app', 'out'), { recursive: true }); writeFileSync(join(h, 'app', 'out', NIGHTLY_CHANNEL.buildInfoFile), JSON.stringify(info)); return h; };
  const running = { sha: 'a'.repeat(40), short: 'aaaaaaaaa', builtAt: '2026-12-21T01:00:00.000Z', buildOfDay: 1, protocolVersion: 1, prs: [], repo: '/r', previous: null };
  const disk = { ...running, sha: 'b'.repeat(40), builtAt: '2026-12-21T02:00:00.000Z', buildOfDay: 2 };
  const read = (h: string) => readNightlyInfo({ resourcesPath: join(h, 'none'), appPath: join(h, 'app'), home: h, userData: join(h, 'ud'), running });
  it('names the build that runs, and says the one on disk is different', () => {
    const i = read(app(disk));
    expect(i.build?.sha).toBe(running.sha);
    expect(i.swapped).toMatchObject({ sha: disk.sha, buildOfDay: 2 });
  });
  it('the same build on disk is nothing to say', () => {
    expect(read(app(running)).swapped).toBeUndefined();
  });
});
