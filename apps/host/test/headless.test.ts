import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { HEADLESS, SECRETS, fallbackShellFor, hostUrl } from '@idx/protocol/config';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { headlessTokenPath } from '@idx/protocol/remote-host';
import { readLock, startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { bindAllowed, defaultHeadlessDataDir, parseHostArgs } from '../src/headless/options.js';
import { headlessSecretsKey, type SecretToolRun, type ToolResult } from '../src/secrets/headless-key.js';

const HOME = '/home/me';

describe('IDX-701 parseHostArgs', () => {
  it('leaves the desktop-spawned host alone without --headless', () => {
    expect(parseHostArgs([], {}, HOME, 'darwin')).toEqual({ kind: 'desktop' });
    expect(parseHostArgs(['--data', '/x'], {}, HOME, 'linux')).toEqual({ kind: 'desktop' });
  });

  it('defaults to loopback, the fixed port, auto secrets and the XDG data folder on Linux', () => {
    expect(parseHostArgs(['--headless'], {}, HOME, 'linux')).toEqual({
      kind: 'headless', options: { dataDir: '/home/me/.local/share/idx', bind: '127.0.0.1', port: HEADLESS.defaultPort, secrets: 'auto', detach: false },
    });
    expect(defaultHeadlessDataDir({ XDG_DATA_HOME: '/srv/data' }, HOME, 'linux')).toBe('/srv/data/idx');
    expect(defaultHeadlessDataDir({ IDX_DATA_DIR: '/d' }, HOME, 'linux')).toBe('/d');
    expect(defaultHeadlessDataDir({}, '/Users/me', 'darwin')).toBe('/Users/me/Library/Application Support/IDX');
  });

  it('reads --data, --bind, --port and --secrets in both spellings', () => {
    expect(parseHostArgs(['--headless', '--data=/srv/idx', '--bind', '100.101.102.103', '--port=0', '--secrets', 'keyfile'], {}, HOME, 'linux')).toEqual({
      kind: 'headless', options: { dataDir: '/srv/idx', bind: '100.101.102.103', port: 0, secrets: 'keyfile', detach: false },
    });
  });

  it('refuses any address that is not loopback or Tailscale (fail closed)', () => {
    for (const bad of ['0.0.0.0', '::', '192.168.1.10', '10.0.0.5', '100.128.0.1', '100.63.255.255', '8.8.8.8', 'fe80::1', 'example.com']) {
      expect(bindAllowed(bad), bad).toBe(false);
      expect(parseHostArgs(['--headless', '--bind', bad], {}, HOME, 'linux')).toMatchObject({ kind: 'error', message: HEADLESS.copy.badBind(bad) });
    }
    for (const good of ['127.0.0.1', '127.1.2.3', '::1', '100.64.0.1', '100.127.255.254', 'fd7a:115c:a1e0::1']) expect(bindAllowed(good), good).toBe(true);
    expect(parseHostArgs(['--headless', '--bind', 'localhost'], {}, HOME, 'linux')).toMatchObject({ kind: 'headless', options: { bind: '127.0.0.1' } });
  });

  it('reports bad values and unknown flags instead of guessing', () => {
    expect(parseHostArgs(['--headless', '--data', 'relative'], {}, HOME, 'linux').kind).toBe('error');
    expect(parseHostArgs(['--headless', '--port', '70000'], {}, HOME, 'linux').kind).toBe('error');
    expect(parseHostArgs(['--headless', '--secrets', 'plaintext'], {}, HOME, 'linux').kind).toBe('error');
    expect(parseHostArgs(['--headless', '--public'], {}, HOME, 'linux')).toEqual({ kind: 'error', message: 'Unknown argument: --public' });
    expect(parseHostArgs(['--help'], {}, HOME, 'linux')).toEqual({ kind: 'help' });
  });

  it('treats a leading start like --headless and keeps a later start word as desktop', () => {
    expect(parseHostArgs(['start', '--data', '/srv/idx', '--port', '47111'], {}, HOME, 'linux')).toEqual({
      kind: 'headless', options: { dataDir: '/srv/idx', bind: '127.0.0.1', port: 47111, secrets: 'auto', detach: false },
    });
    expect(parseHostArgs(['start', '--detach', '--token', 'abcdEFGH-0123456789'], {}, HOME, 'linux')).toMatchObject({
      kind: 'headless', options: { detach: true, token: 'abcdEFGH-0123456789' },
    });
    expect(parseHostArgs(['--data', '/x', 'start'], {}, HOME, 'linux')).toEqual({ kind: 'desktop' });
  });

  it('parses health without touching a data folder, and refuses a short token', () => {
    expect(REMOTE_HOST.defaultPort).toBe(HEADLESS.defaultPort);
    expect(parseHostArgs(['health'], {}, HOME, 'linux')).toEqual({ kind: 'health', address: '127.0.0.1', port: REMOTE_HOST.defaultPort });
    expect(parseHostArgs(['health', '--address', 'localhost', '--port', '9'], {}, HOME, 'linux')).toEqual({ kind: 'health', address: '127.0.0.1', port: 9 });
    expect(parseHostArgs(['health', '--data', '/x'], {}, HOME, 'linux').kind).toBe('error');
    expect(parseHostArgs(['start', '--token', 'short'], {}, HOME, 'linux')).toMatchObject({ kind: 'error', message: REMOTE_HOST.copy.badToken });
    expect(parseHostArgs(['start', '--detach', '--port', '0'], {}, HOME, 'linux')).toMatchObject({ kind: 'headless', options: { detach: true, port: 0 } });
  });

  it('brackets IPv6 in the host URL and uses POSIX sh off macOS', () => {
    expect(hostUrl(1, 't', '::1')).toBe('ws://[::1]:1/?token=t');
    expect(hostUrl(1, 't')).toBe('ws://127.0.0.1:1/?token=t');
    expect(fallbackShellFor('darwin')).toBe('/bin/zsh');
    expect(fallbackShellFor('linux')).toBe('/bin/sh');
  });
});

/** A fake `secret-tool`: an in-memory Secret Service, or one that does not answer / is not installed. */
function fakeSecretTool(mode: 'ok' | 'down' | 'missing' | 'store-fails'): { run: SecretToolRun; items: Map<string, string>; calls: string[][] } {
  const items = new Map<string, string>();
  const calls: string[][] = [];
  const run: SecretToolRun = (args, input) => {
    calls.push(args);
    const res = (r: ToolResult): Promise<ToolResult> => Promise.resolve(r);
    if (mode === 'missing') return res({ code: null, stdout: '', stderr: 'spawn secret-tool ENOENT', missing: true });
    if (mode === 'down') return res({ code: 1, stdout: '', stderr: 'Cannot autolaunch D-Bus without X11 $DISPLAY\n' });
    const key = args.slice(-4).join('|');
    if (args[0] === 'lookup') return res(items.has(key) ? { code: 0, stdout: items.get(key)!, stderr: '' } : { code: 1, stdout: '', stderr: '' });
    if (args[0] === 'store') {
      if (mode === 'store-fails') return res({ code: 1, stdout: '', stderr: 'Cannot create an item in a locked collection' });
      items.set(key, input ?? '');
      return res({ code: 0, stdout: '', stderr: '' });
    }
    return res({ code: 2, stdout: '', stderr: 'usage' });
  };
  return { run, items, calls };
}

describe('IDX-701 headlessSecretsKey', () => {
  let root: string;
  const warnings: string[] = [];
  const warn = (m: string): void => { warnings.push(m); };
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-hl-key-'))); warnings.length = 0; });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('stores a new key in the Secret Service, then finds the same key again', async () => {
    const tool = fakeSecretTool('ok');
    const first = await headlessSecretsKey({ root, mode: 'auto', platform: 'linux', run: tool.run, warn });
    expect(first).toMatchObject({ state: 'secret-service', fresh: true });
    expect(tool.calls.map((c) => c[0])).toEqual(['lookup', 'store', 'lookup']);
    expect(tool.calls[1]!.join(' ')).not.toContain((first as { key: Buffer }).key.toString('base64')); // the key goes on stdin, never argv
    const again = await headlessSecretsKey({ root, mode: 'auto', platform: 'linux', run: tool.run, warn });
    expect(again).toMatchObject({ state: 'secret-service' });
    expect((again as { key: Buffer }).key.equals((first as { key: Buffer }).key)).toBe(true);
    expect(existsSync(join(root, HEADLESS.keyFile))).toBe(false);
    expect(warnings).toEqual([]);
  });

  it.each(['down', 'missing', 'store-fails'] as const)('falls back to an owner-only key file with a loud warning when secret-tool is %s', async (mode) => {
    const p = await headlessSecretsKey({ root, mode: 'auto', platform: 'linux', run: fakeSecretTool(mode).run, warn });
    expect(p).toMatchObject({ state: 'keyfile', fresh: true });
    const file = join(root, HEADLESS.keyFile);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((p as { message: string }).message).toContain(file);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^WARNING: Saved keys are protected only by the owner-only key file/);
  });

  it('keeps an existing key file, tightening its mode, rather than switching keys under sealed values', async () => {
    const file = join(root, HEADLESS.keyFile);
    writeFileSync(file, Buffer.alloc(SECRETS.keyBytes, 7).toString('base64'));
    chmodSync(file, 0o644);
    const p = await headlessSecretsKey({ root, mode: 'auto', platform: 'linux', run: fakeSecretTool('ok').run, warn });
    expect(p).toMatchObject({ state: 'keyfile', fresh: false });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(warnings.some((w) => w.includes('now owner-only'))).toBe(true);
  });

  it('fails closed when the Secret Service is required and does not answer, and refuses a broken key file', async () => {
    expect(await headlessSecretsKey({ root, mode: 'secret-service', platform: 'linux', run: fakeSecretTool('down').run, warn })).toMatchObject({ unavailable: expect.stringContaining('required') });
    expect(await headlessSecretsKey({ root, mode: 'secret-service', platform: 'darwin', run: fakeSecretTool('ok').run, warn })).toEqual({ unavailable: HEADLESS.copy.secretServiceRequired });
    writeFileSync(join(root, HEADLESS.keyFile), 'not-a-key');
    expect(await headlessSecretsKey({ root, mode: 'keyfile', platform: 'linux', warn })).toMatchObject({ unavailable: expect.stringContaining('is not a 32-byte') });
  });
});

describe('IDX-701 headless host', () => {
  let dataDir: string;
  const hosts: RunningHost[] = [];
  const clients: RpcClient[] = [];
  beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-hl-'))); });
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    for (const h of hosts.splice(0)) await h.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const boot = async (): Promise<RunningHost> => {
    const host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, headless: true, bind: '127.0.0.1', insecureSecrets: false,
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      secretsSelfProvide: () => headlessSecretsKey({ root: dataDir, mode: 'keyfile', warn: () => undefined }),
    });
    hosts.push(host);
    return host;
  };
  const connect = async (host: RunningHost): Promise<RpcClient> => {
    const c = createRpcClient(new WebSocket(host.url));
    clients.push(c);
    await c.ready;
    return c;
  };

  it('IDX-1334: a self-made token goes to its own owner-only file outside the data folder, never to host.json', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'idx-headless-home-')));
    const file = headlessTokenPath(home, dataDir);
    const host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, headless: true, bind: '127.0.0.1', insecureSecrets: false, tokenFile: file,
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      secretsSelfProvide: () => headlessSecretsKey({ root: dataDir, mode: 'keyfile', warn: () => undefined }),
    });
    hosts.push(host);
    expect(file.startsWith(`${home}/${REMOTE_HOST.tokenDir}/`)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ token: host.token, port: host.port });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, REMOTE_HOST.tokenDir)).mode & 0o777).toBe(0o700);
    expect(readFileSync(host.paths.lockfile, 'utf8')).not.toContain(host.token);
    expect(readLock(host.paths.lockfile)?.token).toBe(readLock(host.paths.lockfile)?.bridgeToken);
    rmSync(home, { recursive: true, force: true });
  });

  it('unlocks itself, says how the key is kept, and keeps its host id and saved keys across a restart', async () => {
    const h1 = await boot();
    const c1 = await connect(h1);
    const info = await c1.call('host.info', {});
    expect(info).toMatchObject({ headless: true, address: '127.0.0.1', platform: process.platform });
    expect(readLock(h1.paths.lockfile)).toMatchObject({ address: '127.0.0.1', hostId: info.hostId });
    expect(statSync(join(dataDir, HEADLESS.hostIdFile)).mode & 0o777).toBe(0o600);
    expect(await c1.call('secrets.status', {})).toMatchObject({ state: 'keyfile', message: expect.stringContaining(HEADLESS.keyFile) });
    await c1.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: 'sk-headless-1' });
    expect(readFileSync(h1.paths.db).includes(Buffer.from('sk-headless-1'))).toBe(false); // sealed, never plaintext
    c1.close();
    await h1.close();
    hosts.splice(0);

    const h2 = await boot();
    const c2 = await connect(h2);
    expect((await c2.call('host.info', {})).hostId).toBe(info.hostId);
    expect(await c2.call('secrets.status', {})).toMatchObject({ state: 'keyfile', sealed: true });
    expect(await h2.context.profiles.resolveEnv('gemini')).toMatchObject({ GEMINI_API_KEY: 'sk-headless-1' });
  });

  it('stays unavailable (never adopts a new key) when the key file is lost under sealed keys', async () => {
    const h1 = await boot();
    const c1 = await connect(h1);
    await c1.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: 'sk-headless-2' });
    c1.close();
    await h1.close();
    hosts.splice(0);
    unlinkSync(join(dataDir, HEADLESS.keyFile));
    const h2 = await boot();
    const c2 = await connect(h2);
    expect(await c2.call('secrets.status', {})).toMatchObject({ state: 'unavailable', sealed: true, message: SECRETS.copy.reasonKeyFileMissing });
  });
});
