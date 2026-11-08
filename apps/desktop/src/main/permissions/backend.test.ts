import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PERMISSIONS, type PermissionStatus } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { PermissionBackend, type PermissionProbes } from './backend';
import { fileMemory } from './electron-probes';
import { fakePermissions } from './fake';

/** Every system call is a fake that counts; `asked` lists everything that WOULD have made macOS show a question. */
function probes(over: Partial<PermissionProbes> = {}) {
  const asked: string[] = [];
  const mem = new Map<string, PermissionStatus>();
  const p: PermissionProbes = {
    platform: 'darwin', home: '/h',
    mediaStatus: () => 'not-determined', askMedia: async (t) => { asked.push(`media:${t}`); return true; },
    accessibility: (prompt) => { if (prompt) asked.push('accessibility'); return false; },
    readProbe: () => 'denied', listFolder: async (path) => { asked.push(`folder:${path}`); return 'ok'; },
    notify: () => { asked.push('notify'); }, osascript: async (app) => { asked.push(`osascript:${app}`); return { code: 0, stderr: '' }; },
    isRunning: async () => true, touchLocalNetwork: async () => { asked.push('localNetwork'); },
    firewallState: async () => 'Firewall is enabled. (State = 1)', loginItem: () => false, setLoginItem: () => { asked.push('loginItem'); },
    openUrl: async (u) => { asked.push(`open:${u}`); },
    memory: { get: (id) => mem.get(id), set: (id, s) => { mem.set(id, s); } },
    ...over,
  };
  return { p, asked, mem };
}
const byId = (l: Array<{ id: string; status: string; detail?: string | undefined }>) => Object.fromEntries(l.map((s) => [s.id, s]));

describe('IDX-209 PermissionBackend', () => {
  it('list() covers every catalog row and never asks macOS anything', async () => {
    const { p, asked } = probes();
    const list = await new PermissionBackend(p).list();
    expect(list.map((s) => s.id)).toEqual(PERMISSIONS.defs.map((d) => d.id));
    expect(asked).toEqual([]);
    const s = byId(list);
    expect(s.fullDisk!.status).toBe('denied');
    expect(s.camera!.status).toBe('not-asked');
    expect(s['automation.finder']!.status).toBe('not-asked');
    expect(s.localNetwork!.status).toBe('unknown');
    expect(s.firewall!.detail).toMatch(/firewall is on/i);
  });

  it('Full Disk Access covers the three folders; media and accessibility are read live', async () => {
    const { p } = probes({ readProbe: () => 'ok', mediaStatus: (t) => (t === 'camera' ? 'granted' : t === 'screen' ? 'denied' : 'restricted'), accessibility: () => true });
    const s = byId(await new PermissionBackend(p).list());
    expect(s.fullDisk!.status).toBe('granted');
    for (const f of ['files.desktop', 'files.documents', 'files.downloads']) expect(s[f]!.status).toBe('granted');
    expect(s.camera!.status).toBe('granted');
    expect(s.microphone!.status).toBe('denied');
    expect(s.screenRecording!.status).toBe('denied');
    expect(s.accessibility!.status).toBe('granted');
  });

  it('grant() is the only thing that asks, and it remembers what it saw', async () => {
    const { p, asked } = probes();
    const b = new PermissionBackend(p);
    expect((await b.grant('files.desktop')).status).toBe('granted');
    expect(asked).toEqual(['folder:/h/Desktop']);
    expect((await b.grant('automation.systemEvents')).status).toBe('granted');
    expect(asked).toContain('osascript:System Events');
    expect((await b.list()).find((s) => s.id === 'automation.systemEvents')!.status).toBe('granted');
    await b.grant('notifications');
    await b.grant('localNetwork');
    await b.grant('camera');
    expect(asked).toEqual(expect.arrayContaining(['notify', 'localNetwork', 'media:camera']));
  });

  it('a denied Automation answer (-1743) is remembered as Not granted; an app that is not running is never launched', async () => {
    const { p, asked } = probes({ osascript: async () => ({ code: 1, stderr: 'execution error: Not authorized to send Apple events to Finder. (-1743)' }) });
    const b = new PermissionBackend(p);
    expect((await b.grant('automation.finder')).status).toBe('denied');
    const off = probes({ isRunning: async () => false });
    const r = await new PermissionBackend(off.p).grant('automation.chrome');
    expect(r.status).toBe('not-asked');
    expect(r.detail).toMatch(/Open Google Chrome first/);
    expect(off.asked).toEqual([]);
    expect(asked.some((a) => a.startsWith('open:'))).toBe(false);
  });

  it('pane-only rows do nothing on grant; openPane opens the catalog URL and refuses unknown ids', async () => {
    const { p, asked } = probes();
    const b = new PermissionBackend(p);
    await b.grant('fullDisk');
    await b.grant('screenRecording');
    expect(asked).toEqual([]);
    expect(await b.openPane('fullDisk')).toBe(true);
    expect(asked).toEqual([`open:${PERMISSIONS.panes.fullDisk}`]);
    await expect(b.openPane('nope')).rejects.toThrow(/unknown permission/);
  });

  it('off macOS only camera, microphone and the login item are listed, and a Mac pane does not open', async () => {
    const { p, asked } = probes({ platform: 'linux' });
    const b = new PermissionBackend(p);
    const list = await b.list();
    expect(list.map((s) => s.id).sort()).toEqual(['camera', 'loginItem', 'microphone']);
    expect(list.every((s) => s.status === 'not-asked')).toBe(true);
    await b.grant('notifications');
    expect(await b.openPane('fullDisk')).toBe(false);
    expect(asked).toEqual([]);
  });

  it('every catalog id is unique, every pane exists, every automation row has a target', () => {
    const ids = PERMISSIONS.defs.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of PERMISSIONS.defs) {
      if (d.pane !== null) expect(PERMISSIONS.panes[d.pane], d.id).toMatch(/^x-apple\.systempreferences:/);
      if (d.id.startsWith('automation.')) expect(PERMISSIONS.automationApps[d.id], d.id).toBeDefined();
      if (d.group === 'never') expect(d.how, d.id).toBe('pane');
    }
  });
});

describe('IDX-209 memory file and fake backend', () => {
  it('keeps what IDX saw across restarts and ignores junk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-perm-'));
    const f = join(dir, 'permissions.json');
    expect(fileMemory(f).get('x')).toBeUndefined();
    fileMemory(f).set('files.desktop', 'granted');
    expect(fileMemory(f).get('files.desktop')).toBe('granted');
    writeFileSync(f, '{"files.desktop":"banana"}');
    expect(fileMemory(f).get('files.desktop')).toBeUndefined();
  });

  it('the fake re-reads its file, records calls, and opens nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-perm-'));
    const f = join(dir, 'fake.json');
    writeFileSync(f, JSON.stringify({ status: { fullDisk: 'granted' }, grantResults: { notifications: 'denied' } }));
    const api = fakePermissions(f);
    expect((await api.list()).find((s) => s.id === 'fullDisk')!.status).toBe('granted');
    writeFileSync(f, JSON.stringify({ status: { fullDisk: 'denied' } }));
    expect((await api.list()).find((s) => s.id === 'fullDisk')!.status).toBe('denied');
    expect((await api.grant('notifications')).status).toBe('granted');
    expect((await api.list()).find((s) => s.id === 'notifications')!.status).toBe('granted'); // the grant stuck
    expect(await api.openPane('fullDisk')).toBe(true);
    const calls = readFileSync(`${f}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { call: string });
    expect(calls.map((c) => c.call)).toEqual(['grant', 'openPane']);
  });
});
