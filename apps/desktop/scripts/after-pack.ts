/**
 * electron-builder afterPack (IDX-33): ships Electron's Chromium + Node.js notices inside the app.
 * electron-builder drops `LICENSES.chromium.html` from the Electron zip on macOS, so it is copied from the same
 * cached zip (via Electron's own @electron/get) into `Contents/Resources`, before signing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { AfterPackContext } from 'electron-builder';
import { ABOUT } from '../../../packages/protocol/src/config.ts';

type DownloadArtifact = (d: { version: string; artifactName: string; platform: string; arch: string }) => Promise<string>;
/** `unzip -p` buffer: the Chromium notices file is ~20 MB. */
const UNZIP_MAX_BUFFER = 256 * 1024 * 1024;
/** electron-builder's `Arch` enum values (builder-util). */
const ARCH_NAMES: Record<number, string> = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' };

export async function copyRuntimeLicences(ctx: AfterPackContext): Promise<void> {
  if (ctx.electronPlatformName !== 'darwin') return;
  const require = createRequire(import.meta.url);
  const electronDir = dirname(require.resolve('electron/package.json'));
  const { version } = JSON.parse(readFileSync(join(electronDir, 'package.json'), 'utf8')) as { version: string };
  const get = createRequire(join(electronDir, 'package.json'))('@electron/get') as { downloadArtifact: DownloadArtifact };
  const zip = await get.downloadArtifact({ version, artifactName: 'electron', platform: 'darwin', arch: ARCH_NAMES[ctx.arch] ?? 'arm64' });
  const html = execFileSync('unzip', ['-p', zip, ABOUT.runtimeLicencesFile], { maxBuffer: UNZIP_MAX_BUFFER });
  if (html.length === 0) throw new Error(`${ABOUT.runtimeLicencesFile} missing from ${zip}`);
  const app = join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', ABOUT.runtimeLicencesFile);
  writeFileSync(app, html);
}
