import { describe, expect, it } from 'vitest';
import { HEADLESS } from '../src/config.js';
import { REMOTE_HOST } from '../src/config-remote-host.js';
import {
  argvWithoutDetach, gitRemoteUrlOk, healthOk, hostTokenOk, parsePreviewPath, previewUpstreamPath,
  headlessTokenPath, shellQuote, sshForwardArgv, sshStartArgv, sshTokenArgv,
} from '../src/remote-host.js';

describe('remote host checks', () => {
  it('shares the headless default port', () => {
    expect(REMOTE_HOST.defaultPort).toBe(HEADLESS.defaultPort);
  });

  it('quotes a remote path and refuses a NUL', () => {
    expect(shellQuote("/home/me/it's")).toBe(`'/home/me/it'\\''s'`);
    expect(() => shellQuote('a\0b')).toThrow(/NUL/);
  });

  it('accepts git urls and refuses shell metacharacters', () => {
    expect(gitRemoteUrlOk('https://example.com/org/repo.git')).toBe(true);
    expect(gitRemoteUrlOk('git@github.com:org/repo.git')).toBe(true);
    expect(gitRemoteUrlOk('file:///tmp/repo')).toBe(true);
    expect(gitRemoteUrlOk('ssh://git@example.com/org/repo.git')).toBe(true);
    expect(gitRemoteUrlOk('https://example.com/a b.git')).toBe(false);
    expect(gitRemoteUrlOk('https://example.com/a;rm.git')).toBe(false);
    expect(gitRemoteUrlOk('https://example.com/../secret.git')).toBe(false);
  });

  it('builds ssh argv with batch mode and one forward', () => {
    const target = { target: 'me@box', identity: '/keys/id' };
    expect(sshStartArgv(target, '/srv/idx', 47110)).toEqual([
      'ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'StrictHostKeyChecking=accept-new',
      '-i', '/keys/id', 'me@box', `'idx-host' start --data '/srv/idx' --port 47110 --bind 127.0.0.1 --detach`,
    ]);
    // IDX-1334: the token comes from the host's own file outside the data folder; host.json only for a host from before.
    expect(sshTokenArgv({ target: 'box' }, '/srv/idx').at(-1)).toBe(`cat "$HOME"/'.config/idx-host/%2Fsrv%2Fidx.token' 2>/dev/null || cat '/srv/idx/host.json'`);
    expect(headlessTokenPath('/home/me', '/srv/my idx/')).toBe('/home/me/.config/idx-host/%2Fsrv%2Fmy%20idx.token');
    expect(sshForwardArgv({ target: 'box' }, 2000, 47110)).toContain('127.0.0.1:2000:127.0.0.1:47110');
    expect(sshForwardArgv({ target: 'box' }, 2000, 47110)).toContain('ExitOnForwardFailure=yes');
  });

  it('parses a preview path and drops a token query', () => {
    expect(parsePreviewPath('/preview/3000/index.html')).toEqual({ port: 3000, path: '/index.html' });
    expect(parsePreviewPath('/health')).toBeNull();
    expect(previewUpstreamPath('/index.html', '?token=secret&x=1')).toBe('/index.html?x=1');
  });

  it('accepts a health body only when ok is true and no token is present', () => {
    expect(healthOk('{"ok":true,"hostId":"h"}')).toBe(true);
    expect(healthOk('{"ok":true,"token":"abcd"}')).toBe(false);
    expect(healthOk('{"ok":false}')).toBe(false);
    expect(hostTokenOk('short')).toBe(false);
    expect(hostTokenOk('abcdEFGH-0123456789')).toBe(true);
  });

  it('strips detach and adds --headless for the child', () => {
    expect(argvWithoutDetach(['start', '--data', '/x', '--detach'])).toEqual(['--headless', '--data', '/x']);
  });
});

describe('IDX-1731: an ssh target is never read as an ssh option', () => {
  it('refuses a target or host part that starts with a dash, keeps ordinary ones', async () => {
    const { sshTargetOk } = await import('../src/remote-host.js');
    for (const bad of ['-D1080', '-L8080', '-oProxyCommand', 'user@-W', '-F']) expect(sshTargetOk(bad), bad).toBe(false);
    for (const ok of ['studio', 'me@studio.local', 'build-box', 'r@10.0.0.4', 'ci_user@host-1.example.com']) expect(sshTargetOk(ok), ok).toBe(true);
  });
});
