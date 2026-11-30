import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostInfo } from '../../shared/bridge';
import { createHostsController } from './controller';
import { sshStartArgv } from '@idx/protocol/remote-host';

const TOKEN = 'abcdEFGH-0123456789abcdEFGH-0123456789';

describe('hosts controller', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

  function setup(healthUp = true) {
    const dir = mkdtempSync(join(tmpdir(), 'idx-hosts-'));
    roots.push(dir);
    const sent: Array<{ windowId: string; info: HostInfo }> = [];
    const runs: string[][] = [];
    let forwards = 0;
    const hosts = createHostsController({
      dir,
      send: (windowId, info) => { sent.push({ windowId, info }); },
      listWindows: () => ['w1'],
      local: () => ({ url: 'ws://127.0.0.1:4100/?token=local-token-0123456789', port: 4100, token: 'local-token-0123456789' }),
      health: async () => healthUp,
      pickPort: async () => 2200,
      run: async (argv) => {
        runs.push([...argv]);
        const command = argv[argv.length - 1] ?? '';
        if (command.startsWith('cat ')) return { code: 0, stdout: JSON.stringify({ token: TOKEN, port: 47110, pid: 1 }), stderr: '' };
        return { code: 0, stdout: JSON.stringify({ type: 'detached', port: 47110 }), stderr: '' };
      },
      forward: () => { forwards += 1; return { kill() {} }; },
      bridge: async () => ({ port: 9, urlFor: async (p) => `http://127.0.0.1:9/lane/${p}/`, close: async () => {} }),
    });
    return { dir, hosts, sent, runs, forwards: () => forwards };
  }

  it('saves an address only after the health check, and never lists the token', async () => {
    const { hosts, dir } = setup(false);
    await expect(hosts.addAddress({ name: 'Box', address: '100.64.0.1', port: 47110, token: TOKEN })).rejects.toThrow(/not answering/);
    expect(hosts.list()).toEqual([]);
    const { hosts: up, dir: dir2 } = setup(true);
    roots.push(dir);
    const summary = await up.addAddress({ name: 'Box', address: '100.64.0.1', port: 47110, token: TOKEN });
    expect(summary).toMatchObject({ name: 'Box', kind: 'address', address: '100.64.0.1', port: 47110 });
    expect(JSON.stringify(up.list())).not.toContain(TOKEN);
    expect(statSync(join(dir2, 'hosts.json')).mode & 0o777).toBe(0o600);
  });

  it('starts over ssh once, reads host.json, and forwards only when the window uses it', async () => {
    const { hosts, sent, runs, forwards } = setup(true);
    const summary = await hosts.addSsh({ name: 'Linux', target: 'me@box', dataDir: '/srv/idx', remotePort: 47110 });
    expect(summary.kind).toBe('ssh');
    expect(runs[0]).toEqual(sshStartArgv({ target: 'me@box' }, '/srv/idx', 47110));
    expect(JSON.stringify(runs)).not.toContain('~/.claude');
    expect(forwards()).toBe(0);
    const choice = await hosts.use('w1', summary.id);
    expect(choice).toMatchObject({ port: 2200, remote: true, hostId: summary.id, label: 'Linux' });
    expect(choice.address).toBeUndefined();
    expect(forwards()).toBe(1);
    await hosts.use('w1', summary.id);
    expect(forwards()).toBe(1);
    expect(sent.at(-1)?.info.remote).toBe(true);
    expect(sent.at(-1)?.info.url).not.toMatch(/\[redacted\]/);
    const preview = await hosts.preview('w1', 3000);
    expect(preview.url).toBe('http://127.0.0.1:9/lane/3000/');
    expect(preview.url).not.toContain(TOKEN);
    await hosts.use('w1', null);
    expect(hosts.current('w1')).toEqual({ hostId: null, label: 'This Mac', remote: false });
  });

  it('does not put the token command output in an error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-hosts-'));
    roots.push(dir);
    const hosts = createHostsController({
      dir,
      send: () => {},
      listWindows: () => [],
      local: () => null,
      run: async (argv) => {
        const command = argv[argv.length - 1] ?? '';
        if (command.startsWith('cat ')) return { code: 1, stdout: JSON.stringify({ token: TOKEN }), stderr: `nope ${TOKEN}` };
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    await expect(hosts.addSsh({ name: 'Linux', target: 'me@box', dataDir: '/srv/idx', remotePort: 47110 })).rejects.toThrow(/SSH did not connect/);
    try {
      await hosts.addSsh({ name: 'Linux', target: 'me@box', dataDir: '/srv/idx', remotePort: 47110 });
    } catch (err) {
      expect(String(err)).not.toContain(TOKEN);
      expect(String(err)).toContain('[redacted]');
    }
  });
});
