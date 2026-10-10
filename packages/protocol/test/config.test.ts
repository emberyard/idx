import { describe, expect, it } from 'vitest';
import {
  APP_ID, PRODUCT_NAME, EAGER_RESUME_COUNT, HOST_BIND_ADDRESS, HOST_PORT,
  idxPaths, idxPathsFromRoot, hostUrl, URGENT_ATTENTION_KINDS,
} from '../src/config.js';
import { AttentionKind } from '../src/schemas/entities.js';

describe('config', () => {
  it('roots all host state under ~/Library/Application Support/IDX', () => {
    const root = '/Users/me/Library/Application Support/IDX';
    expect(idxPaths('/Users/me')).toEqual({
      root,
      db: `${root}/idx.db`,
      lockfile: `${root}/host.json`,
      sandboxes: `${root}/sandboxes`,
      logs: `${root}/logs`,
    });
  });

  it('accepts an explicit root and strips trailing slashes', () => {
    expect(idxPathsFromRoot('/tmp/x/').sandboxes).toBe('/tmp/x/sandboxes');
  });

  it('pins identity, loopback binding, ephemeral port and N=8 eager resume', () => {
    expect(APP_ID).toBe('dev.emberyard.idx');
    expect(PRODUCT_NAME).toBe('IDX');
    expect(HOST_BIND_ADDRESS).toBe('127.0.0.1');
    expect(HOST_PORT).toBe(0);
    expect(EAGER_RESUME_COUNT).toBe(8);
  });

  it('builds an authenticated ws url', () => {
    expect(hostUrl(4100, 'a b')).toBe('ws://127.0.0.1:4100/?token=a%20b');
  });
});

describe('claude driver config', () => {
  it('defaults the executable to ~/.local/bin/claude, overridable by IDX_CLAUDE_PATH', async () => {
    const c = await import('../src/config.js');
    expect(c.ENV_CLAUDE_PATH).toBe('IDX_CLAUDE_PATH');
    expect(c.claudeExecutable('/Users/me', {})).toBe('/Users/me/.local/bin/claude');
    expect(c.claudeExecutable('/Users/me', { IDX_CLAUDE_PATH: '/opt/claude' })).toBe('/opt/claude');
    expect(c.claudeExecutable('/Users/me', { IDX_CLAUDE_PATH: '' })).toBe('/Users/me/.local/bin/claude');
  });

  it('lists terminal-only commands without slashes, a pause grace and a client app tag', async () => {
    const c = await import('../src/config.js');
    expect(c.CLAUDE_TERMINAL_ONLY_COMMANDS).toEqual([
      'login', 'logout', 'plugin', 'hooks', 'memory', 'voice', 'vim', 'theme', 'statusline', 'terminal-setup', 'ide',
      'btw', 'add-dir', 'release-notes', 'bug', 'help', 'upgrade', 'privacy-settings', 'install-github-app',
    ]);
    expect(c.CLAUDE_TERMINAL_ONLY_COMMANDS.some((n) => n.startsWith('/'))).toBe(false);
    expect(c.CLAUDE_PAUSE_GRACE_MS).toBe(5000);
    expect(c.claudeClientApp('0.1.0')).toBe('idx/0.1.0');
  });
  it('only permission / question / error wait on you; done never does', () => {
    for (const k of URGENT_ATTENTION_KINDS) expect(AttentionKind.options).toContain(k);
    expect(URGENT_ATTENTION_KINDS).not.toContain('done');
  });
});
