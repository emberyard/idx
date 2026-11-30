import { describe, expect, it } from 'vitest';
import { packagePin, unpinnedWarning } from '../src/config-toolbox-compat.js';

// IDX-1342 (security review 22 Nov, finding 19): the "no version" note reads the package the launcher runs, as one token.
describe('packagePin reads the package spec, not any version-like text', () => {
  it('is not fooled by a version in another argument', () => {
    expect(packagePin('npx', ['-y', 'some-server', '--note', 'x@1.2.3'])).toBeNull();
    expect(packagePin('npx', ['some-server', '--header=X-Client@1.0.0'])).toBeNull();
    expect(packagePin('npx', ['some-server', 'other@1.2.3'])).toBeNull();
    expect(packagePin('uvx', ['mcp-server', '--flag', 'a==1.2.3'])).toBeNull();
    expect(packagePin('npx', ['some-server@latest'])).toBeNull();
    expect(packagePin('docker', ['run', '-i', '--rm', '-e', 'TAG=img:1.2.3', 'ghcr.io/acme/server'])).toBeNull();
    expect(unpinnedWarning('npx', ['-y', 'some-server', '--note', 'x@1.2.3'])).toContain('no version');
  });

  it('still reads every pinned form it read before, and a few more', () => {
    expect(packagePin('npx', ['srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('npx', ['-y', '@scope/srv@1.2.3', '--port', '3000'])).toBe('1.2.3');
    expect(packagePin('npx', ['--yes', '--package=@scope/srv@2.0.0-beta.1', 'srv'])).toBe('2.0.0-beta.1');
    expect(packagePin('npx', ['-p', 'srv@1.2.3', 'srv-bin'])).toBe('1.2.3');
    expect(packagePin('bunx', ['srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('pnpm', ['dlx', 'srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('yarn', ['dlx', 'srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('npm', ['exec', '--', 'srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('npm', ['x', '-y', 'srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('uvx', ['mcp-server-git==0.6.2'])).toBe('0.6.2');
    expect(packagePin('uvx', ['mcp-server-git@0.6.2'])).toBe('0.6.2');
    expect(packagePin('uvx', ['--from', 'mcp-server-git==0.6.2', 'mcp-server-git'])).toBe('0.6.2');
    expect(packagePin('uv', ['tool', 'run', 'srv==1.0.0'])).toBe('1.0.0');
    expect(packagePin('pipx', ['run', 'srv==1.0.0'])).toBe('1.0.0');
    expect(packagePin('pipx', ['run', '--spec', 'srv==1.0.0', 'srv'])).toBe('1.0.0');
    expect(packagePin('/opt/homebrew/bin/npx', ['srv@1.2.3'])).toBe('1.2.3');
    expect(packagePin('docker', ['run', '-i', '--rm', 'ghcr.io/acme/server:1.2.3'])).toBe('1.2.3');
    expect(packagePin('docker', ['run', 'ghcr.io/acme/server@sha256:' + 'a'.repeat(64)])).toBe('sha256:' + 'a'.repeat(64));
    expect(unpinnedWarning('npx', ['-y', 'srv@1.2.3'])).toBeNull();
  });

  it('an unpinned -p package is unpinned even when another one is pinned', () => {
    expect(packagePin('npx', ['-p', 'a@1.2.3', '-p', 'b', 'run-it'])).toBeNull();
  });
});
