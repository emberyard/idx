import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import { PERMISSION_STATUSES, PERMISSIONS, type PermissionStatus } from '@idx/protocol/config';
import type { PermissionProbes } from './backend';

/** The answers IDX saw itself when it asked (macOS gives no way to read Files & Folders or Automation). A small JSON file. */
export function fileMemory(file: string): PermissionProbes['memory'] {
  const read = (): Record<string, PermissionStatus> => {
    try { return JSON.parse(readFileSync(file, 'utf8')) as Record<string, PermissionStatus>; } catch { return {}; }
  };
  return {
    get: (id) => { const v = read()[id]; return PERMISSION_STATUSES.includes(v as PermissionStatus) ? v : undefined; },
    set: (id, s) => {
      try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ ...read(), [id]: s }, null, 2)); } catch { /* a convenience */ }
    },
  };
}

const run = (cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

/** The real probes. Only built in the real app; `PermissionBackend` is the same class with fakes in tests. */
export function electronProbes(e: {
  systemPreferences: { getMediaAccessStatus(t: 'camera' | 'microphone' | 'screen'): string; askForMediaAccess(t: 'camera' | 'microphone'): Promise<boolean>; isTrustedAccessibilityClient(p: boolean): boolean };
  app: { getLoginItemSettings(): { openAtLogin: boolean }; setLoginItemSettings(s: { openAtLogin: boolean }): void };
  Notification: new (o: { title: string; body: string; silent?: boolean }) => { show(): void };
  openExternal(url: string): Promise<void>;
  home: string;
  memoryFile: string;
}): PermissionProbes {
  return {
    platform: process.platform,
    mediaStatus: (t) => e.systemPreferences.getMediaAccessStatus(t),
    askMedia: (t) => e.systemPreferences.askForMediaAccess(t),
    accessibility: (p) => e.systemPreferences.isTrustedAccessibilityClient(p),
    readProbe: (path) => {
      try { readdirSync(path); return 'ok'; } catch (err) {
        const c = (err as NodeJS.ErrnoException).code;
        return c === 'EPERM' || c === 'EACCES' ? 'denied' : 'missing';
      }
    },
    listFolder: async (path) => { try { await readdir(path); return 'ok'; } catch { return 'denied'; } },
    home: e.home,
    notify: (title, body) => { new e.Notification({ title, body, silent: true }).show(); },
    osascript: async (app) => {
      const r = await run('/usr/bin/osascript', ['-e', `tell application "${app}" to return name`], PERMISSIONS.osascript.timeoutMs);
      return { code: r.code, stderr: r.stderr };
    },
    isRunning: async (name) => (await run('/usr/bin/pgrep', ['-x', name], PERMISSIONS.probeTimeoutMs)).code === 0,
    touchLocalNetwork: () =>
      new Promise<void>((resolve) => {
        const mine = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
        if (!mine) { resolve(); return; }
        const host = mine.address.split('.').slice(0, 3).join('.') + '.1';
        const s = connect({ host, port: PERMISSIONS.localNetworkProbe.port });
        const done = (): void => { s.destroy(); resolve(); };
        s.setTimeout(PERMISSIONS.localNetworkProbe.timeoutMs, done);
        s.on('error', done);
        s.on('connect', done);
      }),
    firewallState: async () => {
      const bin = '/usr/libexec/ApplicationFirewall/socketfilterfw';
      if (!existsSync(bin)) return null;
      const r = await run(bin, ['--getglobalstate'], PERMISSIONS.probeTimeoutMs);
      return r.code === 0 ? r.stdout : null;
    },
    loginItem: () => e.app.getLoginItemSettings().openAtLogin,
    setLoginItem: (on) => { e.app.setLoginItemSettings({ openAtLogin: on }); },
    openUrl: e.openExternal,
    memory: fileMemory(e.memoryFile),
  };
}

