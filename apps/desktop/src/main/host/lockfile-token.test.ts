import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pingHost } from './host-api';
import { proveHost } from './prove-host';
import { isPidAlive, readHostLock } from './lockfile';
import { protocolClientFactory } from './protocol-client';
import { HostSupervisor } from './supervisor';

/**
 * IDX-1411: host.json is a file in the data folder. With no `token` in it the supervisor adopts "the running host" by pinging
 * lock.port with the desktop's FULL host token. A lockfile naming a live pid and a port that is not the host must not receive it.
 */

const FULL = 'FULL-TOKEN-0123456789abcdef0123456789abcdef0123456789abcdef';

let server: Server | null = null;
let sleeper: ReturnType<typeof spawn> | null = null;
let dir = '';
afterEach(() => {
  server?.close(); server = null;
  sleeper?.kill('SIGKILL'); sleeper = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('adopting a host from host.json', () => {
  it('never sends the full host token to the port a lockfile names', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-1411-lock-'));
    sleeper = spawn('sleep', ['30'], { stdio: 'ignore' });
    const received: string[] = [];
    server = createServer((sock) => { sock.on('data', (b) => { received.push(b.toString('latin1')); }); sock.on('error', () => undefined); });
    await new Promise<void>((r) => { server!.listen(0, '127.0.0.1', () => { r(); }); });
    const port = (server.address() as { port: number }).port;
    const lockPath = join(dir, 'host.json');
    writeFileSync(lockPath, JSON.stringify({ pid: sleeper.pid, port }));

    const spawned: unknown[] = [];
    const sup = new HostSupervisor({
      command: () => ({ command: 'x', args: [], env: {} }) as never,
      spawn: () => { spawned.push(1); throw new Error('no spawn in this test'); },
      readLock: () => readHostLock(lockPath),
      hostToken: () => FULL,
      waitForLock: async () => null,
      isPidAlive: (pid) => isPidAlive(pid),
      killPid: () => undefined,
      proveHost: (port, token) => proveHost(port, token, 800),
      ping: (e) => pingHost(e, 800, protocolClientFactory),
      now: Date.now,
      log: () => undefined,
    }, { baseMs: 10, maxMs: 20, stableResetMs: 100, pingIntervalMs: 60_000, pingMaxMisses: 3, stopGraceMs: 10, resumeGraceMs: 10, clockJumpMs: 10_000, suspendMaxAwakeMs: 10_000 });
    void sup.start().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1500));
    await sup.stop().catch(() => undefined);

    const all = received.join('');
    // eslint-disable-next-line no-console
    console.log('listener saw', all.length, 'bytes; token present:', all.includes(FULL));
    expect(all.includes(FULL)).toBe(false);
  });
});

describe('proveHost', () => {
  it('accepts a listener that answers the nonce with the HMAC of the token, rejects any other', async () => {
    const { createServer: http } = await import('node:http');
    const { hostProof } = await import('@idx/protocol/host-proof');
    const make = (tok: string) => http((req, res) => {
      const nonce = new URL(req.url ?? '/', 'http://x').searchParams.get('nonce') ?? '';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, proof: hostProof(tok, nonce) }));
    });
    const good = make(FULL); const bad = make('another-token-0123456789abcdef');
    const port = async (s: ReturnType<typeof make>): Promise<number> => new Promise((r) => { s.listen(0, '127.0.0.1', () => { r((s.address() as { port: number }).port); }); });
    try {
      expect(await proveHost(await port(good), FULL, 800)).toBe(true);
      expect(await proveHost(await port(bad), FULL, 800)).toBe(false);
    } finally { good.close(); bad.close(); }
  });
});
