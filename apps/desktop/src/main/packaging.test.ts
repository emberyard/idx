import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ABOUT, DMG_LAYOUT, PRODUCT_NAME } from '@idx/protocol/config';
import { MAC_BUNDLE_INFO } from '@idx/protocol/config-desktop';
import { colors } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import config, { FUSES, PACKAGE_EXCLUDES, builderConfig, packageExcludesFor } from '../../electron-builder.ts';
import { resolveHostCommand } from './paths';
import { verifyBuiltApps } from '../../scripts/verify-built-app.ts';

describe('packaging: no asar archive', () => {
  // node-pty rewrites its spawn-helper path 'app.asar' → 'app.asar.unpacked'. Loaded from an already
  // unpacked tree that became 'app.asar.unpacked.unpacked/…' and every PTY failed (posix_spawnp failed).
  it('electron-builder ships a plain app dir (asar: false), so no path ever contains app.asar', () => {
    expect(config.asar).toBe(false);
    expect(config.asarUnpack).toBeUndefined();
  });

  it('ticket 1553: the Mac build says macOS 13 or newer and Apple Silicon only, so an older system gets the system refusal', () => {
    expect(config.mac?.minimumSystemVersion).toBe('13.0');
    const targets = (config.mac?.target ?? []) as Array<{ arch: string[] }>;
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) expect(t.arch).toEqual(['arm64']);
  });

  it('the packaged host entry resolves inside Resources/app', () => {
    expect(resolveHostCommand({
      execPath: '/Applications/IDX.app/Contents/MacOS/IDX',
      appPath: '/Applications/IDX.app/Contents/Resources/app',
      dataDir: '/data',
      env: {},
    }).args).toEqual(['/Applications/IDX.app/Contents/Resources/app/node_modules/@idx/host/dist/main.js']);
  });
});

describe('packaging: no dead weight in node_modules (11 Oct open item: ~609 MB)', () => {
  const files = config.files as string[];
  it('leaves out the Agent SDK\'s bundled claude binary (IDX always passes pathToClaudeCodeExecutable)', () => {
    expect(files).toEqual(expect.arrayContaining([...PACKAGE_EXCLUDES]));
    expect(files).toContain('!**/node_modules/@anthropic-ai/claude-agent-sdk-*/**');
    const options = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packages/adapter-claude/src/options.ts'), 'utf8');
    expect(options).toMatch(/pathToClaudeCodeExecutable: i\.claudeExecutable/);
  });
  it('never excludes what the app loads on macOS: node-pty build/Release, darwin prebuilds, compiled JS', () => {
    for (const p of PACKAGE_EXCLUDES) {
      expect(p.startsWith('!')).toBe(true);
      expect(p).not.toMatch(/\/build\/|darwin|\.js\b|\.mjs|\.node\b|LICEN[CS]E|claude-agent-sdk\/\*\*/);
    }
  });
});

describe('packaging: Linux and Windows targets (config only)', () => {
  it('names AppImage, deb, rpm, NSIS and zip without changing the Mac file list', () => {
    expect(config.linux?.target).toEqual(expect.arrayContaining([expect.objectContaining({ target: 'AppImage' }), expect.objectContaining({ target: 'deb' }), expect.objectContaining({ target: 'rpm' })]));
    expect(config.win?.target).toEqual(expect.arrayContaining([expect.objectContaining({ target: 'nsis' }), expect.objectContaining({ target: 'zip' })]));
    expect(config.files).toEqual(builderConfig('prod', 'darwin').files);
    expect(packageExcludesFor('darwin')).toEqual(PACKAGE_EXCLUDES);
    expect(packageExcludesFor('linux').join('\n')).not.toContain('prebuilds/{linux,');
    expect(packageExcludesFor('linux').join('\n')).toContain('{darwin,win32}');
  });
});

describe('packaging: notification actions (IDX-30)', () => {
  it('asks macOS for alert-style notifications so Allow once / Open buttons can show', () => {
    expect(config.mac?.extendInfo).toMatchObject({ NSUserNotificationAlertStyle: 'alert' });
  });
});

describe('packaging: the app\'s own licence (IDX-1417: MIT)', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
  it('the repo root has the MIT LICENSE with the app\'s copyright line', () => {
    const text = readFileSync(join(repo, 'LICENSE'), 'utf8');
    expect(text).toMatch(/^MIT License\n/);
    expect(text).toContain(ABOUT.copyright);
    expect(text).toContain('Permission is hereby granted, free of charge');
    expect(text).not.toMatch(/All rights reserved|proprietary|Apache/i);
    expect(ABOUT.licence.spdx).toBe('MIT');
  });
  it('every package.json in the repo declares MIT; the bundle copyright is the same string', () => {
    // Every workspace package (apps, packages, services, up to 3 levels) plus the root; node_modules and dist skipped.
    const files = ['package.json'];
    const walk = (rel: string, depth: number): void => {
      for (const e of readdirSync(join(repo, rel), { withFileTypes: true })) {
        if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.') || e.name === 'dist') continue;
        const sub = `${rel}/${e.name}`;
        if (existsSync(join(repo, sub, 'package.json'))) files.push(`${sub}/package.json`);
        if (depth > 1) walk(sub, depth - 1);
      }
    };
    for (const top of ['apps', 'packages', 'services']) walk(top, 3);
    expect(files.length).toBeGreaterThan(10);
    for (const p of files) {
      expect(JSON.parse(readFileSync(join(repo, p), 'utf8')).license).toBe(ABOUT.licence.spdx);
    }
    expect(config.copyright).toBe(ABOUT.copyright);
  });
});

describe('packaging: runtime licences (IDX-33)', () => {
  it('copies Electron\'s Chromium + Node.js notices into the app after packing', async () => {
    const { copyRuntimeLicences } = await import('../../scripts/after-pack.ts');
    expect(config.afterPack).toBe(copyRuntimeLicences);
  });
});

describe('packaging: Info.plist strings the user sees (IDX-41)', () => {
  it('replaces Electron\'s generic permission prompts and the "Copyright © IDX" placeholder', () => {
    const info = config.mac?.extendInfo as Record<string, string>;
    for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription', 'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription']) {
      expect(info[key]).toMatch(/built-in browser/);
      expect(info[key]).not.toMatch(/^This app needs access/);
    }
    expect(config.copyright).toMatch(/Rahul Soni/);
  });
});

describe('packaging: folders dropped on the Dock icon (IDX-390)', () => {
  it('declares a folder document type so the Dock accepts a folder, as an alternate handler only', () => {
    const types = (config.mac?.extendInfo as Record<string, unknown>).CFBundleDocumentTypes as Array<Record<string, unknown>>;
    expect(types).toHaveLength(1);
    expect(types[0]).toMatchObject({ CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', LSItemContentTypes: ['public.folder'] });
  });
});

describe('packaging: permission strings and entitlements (IDX-209)', () => {
  const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const entitlements = readFileSync(join(desktop, 'build/entitlements.mac.plist'), 'utf8');
  it('carries a plain-words usage string for every question macOS can ask in IDX\'s name', () => {
    const info = config.mac?.extendInfo as Record<string, string>;
    for (const key of ['NSAppleEventsUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDocumentsFolderUsageDescription', 'NSDownloadsFolderUsageDescription',
      'NSRemovableVolumesUsageDescription', 'NSNetworkVolumesUsageDescription', 'NSLocalNetworkUsageDescription']) {
      expect(info[key], key).toMatch(/\bIDX\b/);
      expect(info[key]!.length, key).toBeGreaterThan(30);
      expect(info[key], key).not.toMatch(/^This app/);
    }
    expect(info.NSAppleEventsUsageDescription).toMatch(/only when you allow it/);
  });
  it('the entitlements file has exactly the declared keys, all true (hardened runtime + notarization)', () => {
    const keys = [...entitlements.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1]);
    expect(keys.sort()).toEqual([...MAC_BUNDLE_INFO.entitlements].sort());
    expect(entitlements).toContain('com.apple.security.automation.apple-events');
  });
  it('the build stays hardened and notarized, and signs the helpers with the same entitlements', () => {
    expect(config.mac?.hardenedRuntime).toBe(true);
    expect(config.mac?.notarize).toBe(true);
    expect(config.mac?.entitlements).toBe('build/entitlements.mac.plist');
    expect(config.mac?.entitlementsInherit).toBe('build/entitlements.mac.plist');
  });
});

describe('packaging: DMG (IDX-41)', () => {
  it('mounts as the product name and keeps the drag-to-Applications link', () => {
    expect(config.dmg?.title).toBe('${productName}');
    expect(config.dmg?.contents).toContainEqual(expect.objectContaining({ type: 'link', path: '/Applications' }));
  });
});

describe('packaging: branded DMG window (IDX-50)', () => {
  const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  /** Width/height from a PNG's IHDR chunk. */
  const pngSize = (file: string) => {
    const b = readFileSync(join(desktop, file));
    expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  };

  it('uses the IDX background, not dmg-builder\'s grey-arrow default', () => {
    expect(config.dmg?.background).toBe(DMG_LAYOUT.background);
    expect(config.dmg?.backgroundColor).toBeUndefined();
    expect(config.dmg?.iconSize).toBe(DMG_LAYOUT.iconSize);
  });

  it('ships a retina pair: background@2x.png sits next to background.png at exactly twice the size', () => {
    expect(DMG_LAYOUT.backgroundRetina).toBe(DMG_LAYOUT.background.replace(/\.png$/, '@2x.png'));
    expect(pngSize(DMG_LAYOUT.background)).toEqual(DMG_LAYOUT.window);
    expect(pngSize(DMG_LAYOUT.backgroundRetina)).toEqual({ width: DMG_LAYOUT.window.width * 2, height: DMG_LAYOUT.window.height * 2 });
  });

  it('places the app and the Applications link on the art\'s slots, inside the window', () => {
    const [appItem, link] = config.dmg?.contents ?? [];
    expect(appItem).toEqual({ x: DMG_LAYOUT.app.x, y: DMG_LAYOUT.app.y });
    expect(link).toMatchObject({ x: DMG_LAYOUT.applications.x, y: DMG_LAYOUT.applications.y, type: 'link', path: '/Applications' });
    for (const p of [DMG_LAYOUT.app, DMG_LAYOUT.applications]) {
      expect(p.x - DMG_LAYOUT.iconSize / 2).toBeGreaterThan(0);
      expect(p.x + DMG_LAYOUT.iconSize / 2).toBeLessThan(DMG_LAYOUT.window.width);
      expect(p.y + DMG_LAYOUT.iconSize / 2).toBeLessThan(DMG_LAYOUT.window.height);
    }
  });

  it('draws the art from design tokens (no literal hex colours) and keeps the IDX glyph', async () => {
    const { backgroundHtml } = await import('../../scripts/dmg-background.ts');
    for (const scale of [1, 2] as const) {
      const html = backgroundHtml('data:image/png;base64,AA==', scale);
      expect(html).toContain(`zoom: ${scale}`);
      expect(html).toContain('data:image/png;base64,AA==');
      expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(html).toContain(colors.dark.background);
      // IDX-1730: one-line instruction, no single agent named, product name from the config.
      expect(html).toMatch(/\.hint \{[^}]*white-space: nowrap/);
      expect(html).toContain('DRAG TO INSTALL');
      expect(html).not.toContain('Claude Code');
      expect(html).toContain(`<span class="name">${PRODUCT_NAME}</span>`);
    }
  });
});

describe('release pipeline hardening', () => {
  const workflow = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../.github/workflows-mac/release.yml'), 'utf8');
  const at = (needle: string): number => {
    const i = workflow.indexOf(needle);
    expect(i, `release.yml is missing: ${needle}`).toBeGreaterThan(-1);
    return i;
  };

  it('signs the DMG container, not only the app inside', () => {
    expect(config.dmg?.sign).toBe(true);
    expect(config.mac?.notarize).toBe(true);
  });

  it('creates the release exactly once, as a draft, BEFORE packaging (the parallel-upload 422 race)', () => {
    const create = at('gh release create');
    expect(workflow).toContain('--draft');
    expect(workflow).toContain('emberyard/idx-releases');
    expect(workflow).toContain('GH_PAT');
    expect(create).toBeLessThan(at('pnpm run package:release'));
  });

  it('nightly.yml builds from dev, signs with the release secrets, and publishes only when NIGHTLY_PUBLISH is true (IDX-1113)', () => {
    const nightly = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../.github/workflows-mac/nightly.yml'), 'utf8');
    expect(nightly).toContain('ref: dev');
    expect(nightly).toContain('package:nightly');
    expect(nightly).toContain('vars.NIGHTLY_PUBLISH');
    expect(nightly).toContain('--prerelease');
    expect(nightly).toContain('nightly-mac.yml');
    expect(nightly).toContain('no channel file');
    expect(nightly).toContain('scripts/ci/check-nightly-feed.mjs');
    expect(nightly).not.toContain('ASSETS=(apps/desktop/release/*"$VERSION"*arm64* apps/desktop/release/latest');
    // ticket 1386: manual only (the launchd updater builds the Nightly); a run needs confirm=run.
    expect(nightly).not.toMatch(/\n  schedule:/);
    expect(nightly).toContain('[ "$CONFIRM" = run ]');
    expect(nightly).toContain('scripts/ci/nightly-version.mjs');
    expect(nightly).toContain('TAG="v$NIGHTLY_VERSION"');
    expect(nightly).not.toContain('TAG="nightly-');
    expect(nightly).toContain('dry_run');
    expect(nightly).not.toContain('make_latest');
  });

  it('does not let electron-builder publish: it packages with --publish never and the workflow uploads', () => {
    expect(workflow).toContain('package:release --publish never');
    expect(workflow).not.toContain('--publish always');
  });

  it('notarizes + staples the DMG after packaging and before upload, and the build job publishes only when RELEASE_PARALLEL is not true (IDX-542)', () => {
    const pack = at('pnpm run package:release');
    const finalize = at('scripts/finalize-dmg.ts');
    const upload = at('gh release upload');
    expect(pack).toBeLessThan(finalize);
    expect(finalize).toBeLessThan(upload);
    expect(workflow).toContain('latest-mac.yml');
    // With RELEASE_PARALLEL=true publishing is promote.yml's job; this workflow flips the draft only on the legacy branch.
    expect(workflow).toContain('RELEASE_PARALLEL');
    expect(workflow.indexOf('if [ "$PARALLEL" = "true" ]')).toBeLessThan(workflow.indexOf('draft=false'));
    expect(workflow.indexOf('draft=false')).toBeLessThan(workflow.indexOf('make_latest'));
    expect(at('gh workflow run promote.yml')).toBeGreaterThan(upload);
  });

  it('keeps the runner caches, checks out one commit, and a dispatch never signs or publishes (IDX-545)', () => {
    expect(workflow).toContain('fetch-depth: 1');
    expect(workflow).not.toContain('fetch-depth: 0');
    expect(workflow).toContain('npm_config_store_dir=');
    expect(workflow).toContain('ELECTRON_CACHE=');
    expect(workflow).toContain('ELECTRON_BUILDER_CACHE=');
    expect(workflow).toContain('dry_run:');
    expect(workflow).toContain("github.event_name == 'workflow_dispatch' && inputs.dry_run != true");
    expect(workflow).toContain('pnpm run package:dir');
    // Signing, the draft, the feed upload and promote stay on tag pushes only.
    for (const step of ['Package, sign and notarize the app', 'Notarize + staple the DMG', 'Upload assets', 'Ensure draft release exists']) {
      const atStep = workflow.indexOf(`- name: ${step}`);
      expect(atStep, step).toBeGreaterThan(-1);
      expect(workflow.slice(atStep, atStep + 280)).toContain("github.event_name != 'workflow_dispatch'");
    }
    expect(workflow).toContain("github.event_name != 'workflow_dispatch' && vars.RELEASE_PARALLEL == 'true'");
  });

  it('publishes only through promote.sh, which needs the 5 assets and a green release/regression status (IDX-542)', () => {
    const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../');
    const promote = readFileSync(resolve(dir, 'scripts/release/promote.sh'), 'utf8');
    const promoteYml = readFileSync(resolve(dir, '.github/workflows-mac/promote.yml'), 'utf8');
    expect(promote).toContain('draft=false');
    expect(promote).toContain('make_latest=true');
    expect(promote).toContain('release/regression');
    expect(promote.indexOf('assets incomplete')).toBeLessThan(promote.indexOf('draft=false'));
    expect(promote.indexOf('success) ;;')).toBeLessThan(promote.indexOf('draft=false'));
    expect(promoteYml).toContain('scripts/release/promote.sh');
  });
});

describe('finalize-dmg: latest-mac.yml patching', () => {
  const yml = [
    'version: 0.1.4',
    'files:',
    '  - url: IDX-0.1.4-arm64-mac.zip',
    '    sha512: ZIPHASH',
    '    size: 111',
    '  - url: IDX-0.1.4-arm64.dmg',
    '    sha512: OLDDMG',
    '    size: 222',
    'path: IDX-0.1.4-arm64-mac.zip',
    'sha512: ZIPHASH',
    "releaseDate: '2026-10-12T00:00:00.000Z'",
    '',
  ].join('\n');

  it('rewrites only the dmg entry and leaves the zip (what the updater downloads) untouched', async () => {
    const { patchLatestYml } = await import('../../scripts/finalize-dmg.ts');
    const out = patchLatestYml(yml, 'IDX-0.1.4-arm64.dmg', { sha512: 'NEWDMG', size: 333 });
    expect(out).toContain('    sha512: NEWDMG\n    size: 333');
    expect(out).toContain('  - url: IDX-0.1.4-arm64-mac.zip\n    sha512: ZIPHASH\n    size: 111');
    expect(out).toContain('path: IDX-0.1.4-arm64-mac.zip\nsha512: ZIPHASH');
    expect(out).not.toContain('OLDDMG');
  });

  it('fails loudly when the file is not listed', async () => {
    const { patchLatestYml } = await import('../../scripts/finalize-dmg.ts');
    expect(() => patchLatestYml(yml, 'nope.dmg', { sha512: 'x', size: 1 })).toThrow(/no files entry/);
  });
});

describe('packaging: Electron fuses (IDX-1336, security review 22 Nov findings 3 and 8)', () => {
  it('every flavour flips file:// extra privileges, NODE_OPTIONS and --inspect off, and keeps RunAsNode for the host', () => {
    for (const flavor of ['prod', 'nightly'] as const) expect(builderConfig(flavor).electronFuses).toEqual(FUSES);
    // The unsigned local build is re-signed ad hoc after the flip, or macOS kills it at launch.
    expect(builderConfig('dev').electronFuses).toEqual({ ...FUSES, resetAdHocDarwinSignature: true });
    expect(FUSES).toEqual({ runAsNode: true, grantFileProtocolExtraPrivileges: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false });
  });
  it('RunAsNode stays on only because the host is still started as ELECTRON_RUN_AS_NODE (turn the fuse off when this changes)', () => {
    expect(resolveHostCommand({ execPath: '/A/IDX', appPath: '/A/Resources/app', dataDir: '/d', env: {} }).env.ELECTRON_RUN_AS_NODE).toBe('1');
  });
});

describe('packaging: a fuse-flipped app with a broken signature is never left to start (IDX-1337 guard)', () => {
  const tree: Record<string, string[]> = { rel: ['mac-arm64', 'builder-debug.yml'], 'rel/mac-arm64': ['IDX Dev.app'] };
  it('a bundle that fails codesign --verify is deleted and reported; a valid one is kept', () => {
    const removed: string[] = [];
    const deps = (ok: boolean) => ({ list: (d: string) => tree[d] ?? [], verify: () => (ok ? null : 'code has no resources but signature indicates they must be present'), remove: (a: string) => { removed.push(a); } });
    expect(verifyBuiltApps('rel', deps(true))).toEqual([]);
    expect(removed).toEqual([]);
    expect(verifyBuiltApps('rel', deps(false))).toEqual([{ app: 'rel/mac-arm64/IDX Dev.app', why: 'code has no resources but signature indicates they must be present' }]);
    expect(removed).toEqual(['rel/mac-arm64/IDX Dev.app']);
  });
  it('package:dir runs the guard right after electron-builder', () => {
    const pkg = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['package:dir']).toMatch(/electron-builder [^;]*&& node scripts\/verify-built-app\.ts release\)/);
  });
});
