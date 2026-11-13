// Linux trial helpers for the live harness. On darwin every function returns the value the harness
// already used, so a Mac launch stays the same string and the same directories.
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const DEFAULT_LINUX_SUITES = ['titles', 'whatsnew', 'search', 'archive', 'history', 'rules', 'costbar', 'recap', 'status', 'draft'];

/** Last line of `scripts/dev-app.ts` on macOS; the stock Electron binary everywhere else. */
export function liveLaunchBinary({ platform, devAppStdout, electronPath }) {
  if (platform === 'darwin') return String(devAppStdout ?? '').trim().split('\n').at(-1) ?? '';
  if (!electronPath) throw new Error('electron binary not found');
  return electronPath;
}

/** `require('electron')` from the desktop package. Not called on the macOS launch path. */
export function electronBinaryFromDesktop(desktopDir, requireImpl = createRequire(join(desktopDir, 'package.json'))) {
  const bin = requireImpl('electron');
  if (typeof bin !== 'string' || bin.length === 0) throw new Error('electron did not resolve to a binary path');
  return bin;
}

/** Chromium flags the GitHub Ubuntu image needs. Empty on macOS, so the spawn argument list does not grow. */
export function liveElectronFlags(platform) {
  if (platform === 'darwin') return [];
  return ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--ozone-platform=x11'];
}

export function livePortClaimsDir(platform, envValue) {
  if (envValue) return envValue;
  return platform === 'darwin' ? '/private/tmp/idx-live-ports' : '/tmp/idx-live-ports';
}

export function liveSlotsDir(platform, envValue) {
  if (envValue) return envValue;
  return platform === 'darwin' ? '/private/tmp/idx-live-slots' : '/tmp/idx-live-slots';
}

/**
 * Display variables the scratch Electron process needs. Empty on macOS, so the launch env
 * object does not gain keys there. Linux copies DISPLAY (and XAUTHORITY when set) from the
 * parent — `xvfb-run` puts them there, and `launch` otherwise builds a fresh env.
 */
export function liveDisplayEnv(platform, parent = {}) {
  if (platform === 'darwin') return {};
  const out = {};
  if (parent.DISPLAY) out.DISPLAY = parent.DISPLAY;
  if (parent.XAUTHORITY) out.XAUTHORITY = parent.XAUTHORITY;
  return out;
}

/** Login shell the scratch HOME is given. macOS stays `/bin/zsh` (a Dock-like launch). */
export function liveShell(platform) {
  return platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
}

/**
 * Real data roots a scratch dir must not be. darwin returns only the two Library paths the harness
 * already refused. Other platforms add the XDG data folder (or `~/.local/share`).
 */
export function scratchBanRoots(home, platform, env = {}) {
  const mac = ['IDX', 'IDX-dev'].map((name) => join(home, 'Library', 'Application Support', name));
  if (platform === 'darwin') return mac;
  const raw = env.XDG_DATA_HOME ?? '';
  const base = raw.startsWith('/') ? raw.replace(/\/+$/, '') : join(home, '.local/share');
  return [...mac, join(base, 'IDX'), join(base, 'IDX-dev')];
}

export function parseSuiteNames(raw, fallback = DEFAULT_LINUX_SUITES) {
  const names = String(raw ?? '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const list = names.length > 0 ? names : fallback;
  for (const name of list) {
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) throw new Error(`suite name must be a live: script suffix, got ${JSON.stringify(name)}`);
  }
  return list;
}

/** Round-robin into `shards` jobs. One job per suite when shards is at least the suite count. */
export function shardSuites(names, shards) {
  const n = Math.max(1, Math.min(names.length, Number(shards) || 1));
  const buckets = Array.from({ length: n }, () => []);
  names.forEach((name, i) => { buckets[i % n].push(name); });
  return buckets.map((suites, i) => ({ shard: String(i + 1), suites: suites.join(' ') }));
}

export function formatSuiteTable(rows) {
  const lines = ['| suite | result | seconds |', '| --- | --- | --- |'];
  for (const row of rows) {
    const seconds = Number.isFinite(row.seconds) ? row.seconds.toFixed(1) : '';
    lines.push(`| ${row.suite} | ${row.ok ? 'pass' : 'fail'} | ${seconds} |`);
  }
  return lines.join('\n');
}

export function needsElectronRebuild(nodeModules, electronModules) {
  return String(nodeModules) !== String(electronModules);
}

/**
 * CDP and DOM key chords. `mod` is Meta on macOS and Ctrl on Linux (see `matchShortcut`).
 * On darwin the expression and the modifier bits are returned unchanged.
 * Bit 4 is Meta and bit 2 is Ctrl, the same values CDP's Input.dispatchKeyEvent uses.
 */
export function platformKeyExpr(expr, platform = 'darwin') {
  if (platform === 'darwin' || typeof expr !== 'string') return expr;
  return expr.replace(/metaKey:\s*true/g, 'ctrlKey: true');
}

export function platformKeyModifiers(modifiers, platform = 'darwin') {
  if (platform === 'darwin' || typeof modifiers !== 'number' || (modifiers & 4) === 0) return modifiers;
  return (modifiers & ~4) | 2;
}

/** Same words as `revealInFolderLabel` in the protocol package. Darwin stays "Reveal in Finder". */
export function revealFolderMenuLabel(platform = 'darwin') {
  if (platform === 'win32') return 'Show in File Explorer';
  if (platform === 'linux') return 'Show in folder';
  return 'Reveal in Finder';
}
