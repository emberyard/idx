import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { USAGE_READERS } from '@idx/protocol/config';
import type { CliRun } from './types.js';

/**
 * Ticket 2021: a background check is never started under a HOME of its own on macOS: with no login keychain there, macOS puts
 * "Keychain Not Found" on the person's screen, again at every check (ticket 1389 closed this for model lists).
 */
export const ownHomeBlocked = (home: string | undefined, platform: string = process.platform, real: string = homedir()): boolean =>
  platform === 'darwin' && home !== undefined && home !== real;

/** One-shot CLI run. Stdin is closed. Never opens a browser login, never runs where macOS would ask about a keychain. */
export const runIn = (home?: string): CliRun => (bin, args, timeoutMs) => new Promise((resolve) => {
  if (ownHomeBlocked(home)) { resolve({ code: null, stdout: '', stderr: '', timedOut: false, error: 'own-home' }); return; }
  const child = execFile(bin, [...args], {
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: USAGE_READERS.maxOutputBytes,
    env: { ...process.env, ...(home ? { HOME: home } : {}), NO_COLOR: '1', NO_OPEN_BROWSER: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  }, (err, stdout, stderr) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({
      code: e == null ? 0 : typeof e.code === 'number' ? e.code : null,
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
      timedOut: e?.killed === true || e?.code === 'ETIMEDOUT',
      ...(e?.code === 'ENOENT' ? { error: 'not-found' as const } : {}),
    });
  });
  child.stdin?.end();
});

/** One-shot run as this Mac's own user. */
export const defaultRun: CliRun = runIn();

/** Drop addresses before a failure reason is shown or logged. */
export function redact(text: string): string {
  return text.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, '[email]').replace(/\s+/g, ' ').trim().slice(0, USAGE_READERS.reasonMaxChars);
}
