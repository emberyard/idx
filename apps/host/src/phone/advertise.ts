import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';

/** IDX-1356: what this Mac says on the local network while phone access is on. Nothing secret: a name, a port, a public id. */
export interface Advert {
  name: string;
  type: string;
  port: number;
  txt: string[];
}

export interface Advertiser {
  /** Starts (or replaces) the advert. */
  start(ad: Advert): void;
  stop(): void;
}

/** This Mac's name as the person sees it (`scutil --get ComputerName`), cut to what Bonjour allows. Null off macOS or when it fails. */
export function macDisplayName(): string | null {
  let name: string | null = null;
  if (process.platform === 'darwin') {
    try { name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim() || null; } catch { name = null; }
  }
  if (!name) {
    try { name = execFileSync('hostname', [], { encoding: 'utf8', timeout: 2000 }).trim().replace(/\.local$/, '') || null; } catch { name = null; }
  }
  return name ? cutBytes(name, PHONE_FIND.nameMaxBytes) : null;
}

export function cutBytes(s: string, max: number): string {
  let out = '';
  for (const ch of s) {
    if (Buffer.byteLength(out + ch, 'utf8') > max) break;
    out += ch;
  }
  return out;
}

/**
 * The system's own Bonjour responder, no new dependency: macOS `dns-sd -R` (mDNSResponder registers the service and answers for it,
 * including name conflicts and sleep), Linux `avahi-publish-service` when installed, otherwise nothing (the QR way still works). The
 * child lives as long as the advert; killing it withdraws the advert. It is restarted if it dies while wanted.
 */
export function systemAdvertiser(log: (m: string) => void): Advertiser {
  let child: ChildProcess | null = null;
  let wanted: Advert | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const command = (ad: Advert): [string, string[]] | null => {
    if (process.platform === 'darwin' && existsSync('/usr/bin/dns-sd')) return ['/usr/bin/dns-sd', ['-R', ad.name, ad.type, 'local', String(ad.port), ...ad.txt]];
    for (const p of ['/usr/bin/avahi-publish-service', '/usr/bin/avahi-publish']) {
      if (existsSync(p)) return [p, p.endsWith('-service') ? [ad.name, ad.type, String(ad.port), ...ad.txt] : ['-s', ad.name, ad.type, String(ad.port), ...ad.txt]];
    }
    return null;
  };
  const kill = (): void => {
    const c = child;
    child = null;
    if (c && c.exitCode === null) { try { c.kill('SIGTERM'); } catch { /* gone */ } }
  };
  const run = (): void => {
    const ad = wanted;
    if (!ad) return;
    const cmd = command(ad);
    if (!cmd) { log('phone find: no Bonjour responder on this system; the phone pairs by QR'); return; }
    const c = spawn(cmd[0], cmd[1], { stdio: 'ignore' });
    child = c;
    c.on('error', (err) => log(`phone find advert failed: ${err.message}`));
    c.on('exit', () => {
      if (child !== c || !wanted) return;
      child = null;
      retry = setTimeout(run, 5000);
      retry.unref?.();
    });
    log(`phone find: advertising ${ad.type} on port ${ad.port}`);
  };
  return {
    start(ad) {
      if (retry) { clearTimeout(retry); retry = null; }
      const same = wanted && child && wanted.name === ad.name && wanted.type === ad.type && wanted.port === ad.port && wanted.txt.join() === ad.txt.join();
      wanted = ad;
      if (same) return;
      kill();
      run();
    },
    stop() {
      wanted = null;
      if (retry) { clearTimeout(retry); retry = null; }
      kill();
    },
  };
}
