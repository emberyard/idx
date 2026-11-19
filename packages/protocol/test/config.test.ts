import { describe, expect, it } from 'vitest';
import {
  APP_ID, DATA_DIR_NAME, PRODUCT_NAME, EAGER_RESUME_COUNT, appIdentity, buildFlavorFromEnv, nightlyStatusLine, runtimeFlavor, HOST_BIND_ADDRESS, HOST_PORT,
  idxPaths, idxPathsFromRoot, hostUrl, URGENT_ATTENTION_KINDS, cursorPermissionModes, cursorUnavailableModes,
  agyPermissionModes, AGY_UNAVAILABLE_MODES, AGY_MODE_COPY, CLI_SWITCH, unavailableModes, permissionModeDescription,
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

  it('pins identity, loopback binding, ephemeral port and no eager resume beyond the chats on screen (IDX-157)', () => {
    expect(APP_ID).toBe('dev.emberyard.idx');
    expect(PRODUCT_NAME).toBe('IDX');
    expect(HOST_BIND_ADDRESS).toBe('127.0.0.1');
    expect(HOST_PORT).toBe(0);
    expect(EAGER_RESUME_COUNT).toBe(0);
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

  it('IDX-46: CLAUDE_CLI lists the install locations, bounded timeouts and the verified CLI args', async () => {
    const c = await import('../src/config.js');
    expect(c.CLAUDE_CLI.candidateDirs).toEqual(expect.arrayContaining(['~/.local/bin', '~/.claude/local', '/opt/homebrew/bin', '/usr/local/bin']));
    expect(c.CLAUDE_CLI.loginShellTimeoutMs).toBeGreaterThan(0);
    expect(c.CLAUDE_CLI.authStatusArgs).toEqual(['auth', 'status', '--json']);
    expect(c.CLAUDE_CLI.loginArgs).toEqual(['auth', 'login']);
    expect(c.CLAUDE_CLI.notFoundMessage).toBe('Claude Code not found — install it or set its path in Settings');
    expect(c.expandHome('~/.local/bin', '/Users/me')).toBe('/Users/me/.local/bin');
    expect(c.expandHome('/opt/x', '/Users/me')).toBe('/opt/x');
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

describe('app identity per build flavour (IDX-41)', () => {
  it('prod is exactly the product name, app id and data folder', () => {
    expect(appIdentity('prod')).toEqual({ flavor: 'prod', productName: PRODUCT_NAME, appId: APP_ID, dataDirName: DATA_DIR_NAME, updateChannel: 'latest' });
  });
  it('dev is a separate identity: "<name> Dev", <id>.dev, <data>-dev', () => {
    const dev = appIdentity('dev');
    expect(dev).toEqual({ flavor: 'dev', productName: `${PRODUCT_NAME} Dev`, appId: `${APP_ID}.dev`, dataDirName: `${DATA_DIR_NAME}-dev`, updateChannel: 'latest' });
    expect(dev.appId).not.toBe(APP_ID);
    expect(dev.dataDirName).not.toBe(DATA_DIR_NAME);
  });
  it('nightly is a third identity and never shares the stable data folder or the latest channel (IDX-1113)', () => {
    const n = appIdentity('nightly');
    const prod = appIdentity('prod');
    expect(n.productName).toBe(`${PRODUCT_NAME} Nightly`);
    expect(n.appId).toBe(`${APP_ID}.nightly`);
    expect(n.dataDirName).toBe(`${DATA_DIR_NAME}-nightly`);
    expect(n.updateChannel).toBe('nightly');
    expect(nightlyStatusLine()).toContain(n.dataDirName);
    expect(nightlyStatusLine()).toContain(prod.dataDirName);
    expect(nightlyStatusLine()).toContain(appIdentity('dev').dataDirName);
    expect(nightlyStatusLine().startsWith('Chats stay in')).toBe(true);
    expect(n.dataDirName).not.toBe(prod.dataDirName);
    expect(n.dataDirName.startsWith(prod.dataDirName) && n.dataDirName !== prod.dataDirName).toBe(true);
    expect(n.appId).not.toBe(prod.appId);
    expect(buildFlavorFromEnv({ IDX_BUILD_FLAVOR: 'nightly' })).toBe('nightly');
    expect(buildFlavorFromEnv({ IDX_BUILD_FLAVOR: 'NIGHTLY' })).toBe('prod');
  });
  it('runtime flavour: unpackaged is dev; packaged follows the bundle id; unknown bundle is prod', () => {
    expect(runtimeFlavor({ isPackaged: false, bundleId: undefined })).toBe('dev');
    expect(runtimeFlavor({ isPackaged: false, bundleId: undefined, env: { IDX_BUILD_FLAVOR: 'nightly' } })).toBe('nightly');
    expect(runtimeFlavor({ isPackaged: true, bundleId: APP_ID, env: { IDX_BUILD_FLAVOR: 'nightly' } })).toBe('prod');
    expect(runtimeFlavor({ isPackaged: false, bundleId: `${APP_ID}.nightly` })).toBe('dev');
    expect(runtimeFlavor({ isPackaged: true, bundleId: APP_ID })).toBe('prod');
    expect(runtimeFlavor({ isPackaged: true, bundleId: `${APP_ID}.dev` })).toBe('dev');
    expect(runtimeFlavor({ isPackaged: true, bundleId: `${APP_ID}.nightly` })).toBe('nightly');
    expect(runtimeFlavor({ isPackaged: true, bundleId: undefined })).toBe('prod');
  });
});

describe('IDX-562 Cursor permission modes', () => {
  it('offers Bypass and Accept edits whatever mode ids Cursor reports (agent / plan / ask are its own, not IDX ids)', () => {
    // IDX-711: the 2026.10.22 build (it reports agent / plan / ask) has Smart Auto
    expect(cursorPermissionModes(['agent', 'plan', 'ask'])).toEqual(['ask', 'accept-edits', 'plan', 'auto', 'bypass']);
    expect(cursorPermissionModes(undefined)).toEqual(['ask', 'accept-edits', 'plan', 'bypass']);
    expect(cursorPermissionModes([])).toEqual(['ask', 'accept-edits', 'plan', 'bypass']); // 2026.01.23 reports none: Plan is a launch flag
  });
  it('drops Plan only when Cursor reports modes without plan; never offers Don\'t ask; Auto only on a build with Smart Auto', () => {
    expect(cursorPermissionModes(['agent', 'ask'])).toEqual(['ask', 'accept-edits', 'auto', 'bypass']);
    expect(cursorUnavailableModes(['agent', 'plan', 'ask']).map((u) => u.id)).toEqual(['dont-ask']);
    expect(cursorUnavailableModes([]).map((u) => u.id)).toEqual(['auto', 'dont-ask']); // 2026.01.23: no --auto-review
    expect(cursorUnavailableModes().every((u) => u.reason.length > 0)).toBe(true);
  });
});

describe('IDX-734: Antigravity (agy) modes', () => {
  it('offers every mode but Don\'t ask, and Don\'t ask has a reason', () => {
    expect(agyPermissionModes()).toEqual(['ask', 'accept-edits', 'plan', 'auto', 'bypass']);
    expect(AGY_UNAVAILABLE_MODES['dont-ask']).toMatch(/cannot refuse/);
    expect(AGY_MODE_COPY.ask).toBe('Asks before each step');
    expect(JSON.stringify(AGY_MODE_COPY)).not.toMatch(/agy|CLI|skip-permissions|accept-edits:/);
    expect(unavailableModes('antigravity', agyPermissionModes()).map((u) => u.id)).toEqual(['dont-ask']);
    expect(permissionModeDescription('auto', 'antigravity')).toBe(AGY_MODE_COPY.auto);
    expect(CLI_SWITCH.modes.antigravity).toEqual(agyPermissionModes());
  });
});
