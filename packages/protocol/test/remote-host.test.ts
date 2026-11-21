import { describe, expect, it } from 'vitest';
import { HEADLESS } from '../src/config.js';
import { REMOTE_HOST } from '../src/config-remote-host.js';
import {
  argvWithoutDetach, gitRemoteUrlOk, healthOk, hostTokenOk, parsePreviewPath, previewUpstreamPath,
  shellQuote, sshForwardArgv, sshStartArgv, sshTokenArgv,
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
    expect(sshTokenArgv({ target: 'box' }, '/srv/idx')[sshTokenArgv({ target: 'box' }, '/srv/idx').length - 1]).toBe(`cat '/srv/idx/host.json'`);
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
