import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { connect, createServer, type Server } from 'node:net';
import { hostProof } from '@idx/protocol/host-proof';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pingHost } from './host-api';
import { proveHost } from './prove-host';
import { isHostCommandLine, isHostProcess } from './host-pid';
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
      proveHost: (port, pid, token) => proveHost(port, pid, token, 800),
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
  const { createServer: httpServer } = http;
  const listen = async (s: http.Server): Promise<number> => new Promise((r) => { s.listen(0, '127.0.0.1', () => { r((s.address() as { port: number }).port); }); });
  /** A fake host: signs with ITS port and pid, like the real server. */
  const fakeHost = (tok: string, pid: number): http.Server => httpServer((req, res) => {
    const nonce = new URL(req.url ?? '/', 'http://x').searchParams.get('nonce') ?? '';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, proof: hostProof(tok, nonce, req.socket.localPort ?? 0, pid) }));
  });
  const servers: Array<http.Server | Server> = [];
  afterEach(() => { for (const s of servers.splice(0)) s.close(); });

  it('accepts the host that holds the token on that port and pid, rejects any other token, pid or port', async () => {
    const good = fakeHost(FULL, 4242); const bad = fakeHost('another-token-0123456789abcdef', 4242);
    servers.push(good, bad);
    const gp = await listen(good); const bp = await listen(bad);
    expect(await proveHost(gp, 4242, FULL, 800)).toBe(true);
    expect(await proveHost(gp, 4243, FULL, 800)).toBe(false);
    expect(await proveHost(bp, 4242, FULL, 800)).toBe(false);
  });

  it('rejects a TCP relay in front of the real host (the host signed its own port, not the relay\'s)', async () => {
    const real = fakeHost(FULL, 4242); servers.push(real);
    const realPort = await listen(real);
    const relay = createServer((c) => {
      const up = connect(realPort, '127.0.0.1');
      c.pipe(up); up.pipe(c);
      c.on('error', () => up.destroy()); up.on('error', () => c.destroy());
    });
    servers.push(relay);
    const relayPort = await new Promise<number>((r) => { relay.listen(0, '127.0.0.1', () => { r((relay.address() as { port: number }).port); }); });
    expect(await proveHost(realPort, 4242, FULL, 800)).toBe(true);
    expect(await proveHost(relayPort, 4242, FULL, 800)).toBe(false);
  });

  it('gives up at a hard total deadline even when the listener keeps dripping bytes', async () => {
    const slow = httpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      const t = setInterval(() => { res.write(' '); }, 50);
      res.on('close', () => { clearInterval(t); });
    });
    servers.push(slow);
    const port = await listen(slow);
    const t0 = Date.now();
    expect(await proveHost(port, 1, FULL, 400)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe('which pids may be signalled', () => {
  it('a live unrelated process is not a host and is never signalled by the supervisor', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-1411-pid-'));
    sleeper = spawn('sleep', ['30'], { stdio: 'ignore' });
    const pid = sleeper.pid!;
    expect(await isHostProcess(pid)).toBe(false);
    const lockPath = join(dir, 'host.json');
    writeFileSync(lockPath, JSON.stringify({ pid, port: 1 }));
    const signalled: number[] = [];
    const sup = new HostSupervisor({
      command: () => ({ command: 'x', args: [], env: {} }) as never,
      spawn: () => { throw new Error('no spawn in this test'); },
      readLock: () => readHostLock(lockPath),
      hostToken: () => FULL,
      waitForLock: async () => null,
      isPidAlive: (p) => isPidAlive(p),
      killPid: (p) => { signalled.push(p); },
      proveHost: async () => false,
      isHostPid: (p) => isHostProcess(p),
      ping: async () => false,
      now: Date.now,
      log: () => undefined,
    }, { baseMs: 10, maxMs: 20, stableResetMs: 100, pingIntervalMs: 60_000, pingMaxMisses: 3, stopGraceMs: 10, resumeGraceMs: 10, clockJumpMs: 10_000, suspendMaxAwakeMs: 10_000 });
    void sup.start().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 500));
    await sup.stop().catch(() => undefined);
    expect(signalled).not.toContain(pid);
    expect(isPidAlive(pid)).toBe(true);
  });

  it('a process whose command line names the host entry is recognised', async () => {
    expect(isHostCommandLine('/x/node_modules/@idx/host/dist/main.js')).toBe(true);
    expect(isHostCommandLine('sleep 30')).toBe(false);
    sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e6)', '/x/node_modules/@idx/host/dist/main.js'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 300));
    expect(await isHostProcess(sleeper.pid!)).toBe(true);
  });
});
