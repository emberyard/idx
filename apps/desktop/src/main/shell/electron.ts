import { execFile } from 'node:child_process';
import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { accessSync, constants as fsConstants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { app, clipboard, ClipboardItem, dialog, nativeImage, shell, type BrowserWindow } from 'electron';
import { TERMINAL_COPY } from '@idx/protocol/config';
import type { EditorChoice, PickFolderOptions, SaveTextResult } from '../../shared/bridge';
import { detectEditors, findOnPath, openInEditor } from './editor';
import type { EditorId } from '@idx/protocol/config';
import { existsSync } from 'node:fs';
import { IMAGE_JPEG_QUALITY, SCREENSHOT_MAX_AGE_MS, SHELL_TIMEOUT_MS } from '@idx/protocol/config-desktop';
import { COMPOSER } from '@idx/protocol/config';
import { keepDefaultDir } from './keep-dir';
import { prepareAttachments, type ImageInfo, type PreparedAttachment } from './attachments';
import { findLastScreenshot, parseScreencaptureLocation, type DirEntry } from './screenshots';
import { isPngBytes, pickImageType, saveClipboardImage } from './clipboard-image';
import { storeImage } from './attachment-store';
import { pixelSize } from './image-header';
import { runtimeLicencesPath } from './licences';
import { copyFileToClipboard, type ClipboardAs, type ClipboardFileResult } from './clipboard-file';
import { guardedOpenPath, nearestExisting, type GuardedOpenDeps } from './open-guard';

const run = promisify(execFile);

async function readScreencaptureLocation(): Promise<string | null> {
  try {
    const { stdout } = await run('defaults', ['read', 'com.apple.screencapture', 'location'], { timeout: SHELL_TIMEOUT_MS.defaultsRead });
    return parseScreencaptureLocation(stdout, homedir());
  } catch {
    return null; // key unset → macOS default (Desktop)
  }
}

async function listDir(dir: string): Promise<DirEntry[]> {
  const names = await readdir(dir);
  const entries = await Promise.all(names.map(async (name): Promise<DirEntry | null> => {
    try {
      const s = await stat(join(dir, name));
      return { name, mtimeMs: s.mtimeMs, isFile: s.isFile() };
    } catch {
      return null;
    }
  }));
  return entries.filter((e): e is DirEntry => e !== null);
}

/** The macOS screenshot folder (configured or ~/Desktop). */
export async function screenshotFolder(): Promise<string> {
  return (await readScreencaptureLocation()) ?? join(homedir(), 'Desktop');
}

export function lastScreenshotPath(): Promise<string | null> {
  return findLastScreenshot({
    readLocation: readScreencaptureLocation,
    list: listDir,
    home: homedir(),
    now: Date.now,
    maxAgeMs: SCREENSHOT_MAX_AGE_MS,
  });
}

export async function pickFolder(win: BrowserWindow | undefined, opts: PickFolderOptions = {}): Promise<string | null> {
  const options = {
    properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    ...(opts.purpose === 'keep' ? { defaultPath: keepDefaultDir() } : {}),
    ...(opts.title ? { title: opts.title, message: opts.title } : {}),
    ...(opts.buttonLabel ? { buttonLabel: opts.buttonLabel } : {}),
  };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/**
 * ticket 304: "Save as file…" for text. A native save dialog that opens on the Desktop with the suggested name; the file is
 * written as UTF-8 only where the user chose. `IDX_TEST_SAVE_DIR` (live checks only) skips the dialog and writes there.
 */
export async function saveTextFile(win: BrowserWindow | undefined, suggestedName: string, text: string): Promise<SaveTextResult> {
  try {
    const testDir = process.env['IDX_TEST_SAVE_DIR'];
    let target: string;
    if (testDir) {
      await mkdir(testDir, { recursive: true });
      target = join(testDir, suggestedName.replace(/[\\/]/g, '_'));
    } else {
      const options = { defaultPath: join(app.getPath(TERMINAL_COPY.save.defaultDir), suggestedName), title: 'Save as file', filters: [{ name: 'Text', extensions: [TERMINAL_COPY.save.extension] }] };
      const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      target = r.filePath;
    }
    await writeFile(target, text, 'utf8');
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** IDX-1333: every open of a path outside the app goes through the guard (a bundle or a script is revealed, never run). */
const guardDeps: GuardedOpenDeps = {
  realpath: (p) => realpath(p),
  stat: async (p) => { try { const s = await stat(p); return { isFile: s.isFile(), isDirectory: s.isDirectory(), mode: s.mode }; } catch { return null; } },
  openPath: async (p) => (await shell.openPath(p)) === '',
  showItemInFolder: (p) => { shell.showItemInFolder(p); },
  // IDX-1410: `.output`, `.log` or no extension has no app of its own on macOS; the default text editor opens it (no "choose an app" dialog).
  openText: process.platform === 'darwin'
    ? async (p) => { try { await run('open', ['-t', p], { timeout: SHELL_TIMEOUT_MS.openEditor }); return true; } catch { return false; } }
    : undefined,
};

/** IDX-1764: one stored attachment onto the system clipboard (Electron's own clipboard; the logic and its tests are in clipboard-file.ts). */
export function copyFileToClipboardNow(absPath: string, as: ClipboardAs): Promise<ClipboardFileResult> {
  return copyFileToClipboard({
    isFile: async () => { try { return (await stat(absPath)).isFile(); } catch { return null; } },
    readPng: async (p) => { const img = nativeImage.createFromPath(p); return img.isEmpty() ? null : img.toPNG(); },
    write: (entries) => clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(entries).map(([type, v]) => [type, typeof v === 'string' ? v : new Blob([new Uint8Array(v)], { type })])))]),
  }, absPath, as);
}

export function revealInFinder(absPath: string): void {
  if (existsSync(absPath)) { shell.showItemInFolder(absPath); return; }
  // Ticket 524: a path that is gone (a missing page in the Browser panel) opens the nearest folder that still exists.
  // IDX-1333: through the guard, so a nearest "folder" that is an app bundle (`/x/Evil.app/missing`) is revealed, not launched.
  void guardedOpenPath(nearestExisting(absPath, existsSync), guardDeps, 'open');
}

const isExecutable = (p: string): boolean => {
  try { accessSync(p, fsConstants.X_OK); return true; } catch { return false; }
};

export function openPathInEditor(absPath: string, editor: EditorChoice): Promise<boolean> {
  return openInEditor(editor, absPath, {
    findOnPath: (name) => findOnPath(name, process.env['PATH'] ?? '', homedir(), isExecutable, process.platform),
    exec: async (command, args) => {
      try { await run(command, args, { timeout: SHELL_TIMEOUT_MS.openEditor }); return true; } catch { return false; }
    },
    // IDX-1333: the system default app (editor 'default', or an editor that failed) never runs a bundle or a script: it is revealed.
    openPath: (p) => guardedOpenPath(p, guardDeps),
  }, process.platform);
}

let installed: Promise<EditorId[]> | null = null;
/** Installed editors, detected once per launch (Spotlight by bundle id, else /Applications). */
export function listInstalledEditors(): Promise<EditorId[]> {
  installed ??= detectEditors({
    mdfind: async (id) => (await run('mdfind', [`kMDItemCFBundleIdentifier == '${id}'`], { timeout: SHELL_TIMEOUT_MS.mdfind })).stdout.split('\n').filter(Boolean),
    exists: existsSync,
  }, process.platform);
  return installed;
}

/** Electron 44 clipboard: async `read()` → ClipboardItem; non-PNG images go through nativeImage to PNG. */
async function readClipboardPng(): Promise<Buffer | null> {
  for (const item of await clipboard.read()) {
    const type = pickImageType(item.types);
    if (type === null) continue;
    const blob = await item.getType(type).catch(() => null);
    if (!(blob instanceof Blob)) continue;
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (isPngBytes(bytes)) return bytes; // judged by content: a type label can lie (TIFF behind image/png)
    const img = nativeImage.createFromBuffer(bytes);
    return img.isEmpty() ? null : img.toPNG();
  }
  return null;
}

/** Clipboard image (nativeImage) → `<dir>/<uuid>.png`; null when the clipboard holds no image. */
export function saveClipboardImageTo(dir: string, readPng: () => Promise<Buffer | null> = readClipboardPng): Promise<string | null> {
  return saveClipboardImage({
    readPng,
    dir,
    newId: randomUUID,
    mkdir: async (d) => { await mkdir(d, { recursive: true }); },
    writeFile: (path, data) => writeFile(path, data),
  });
}

/** Opens Electron's Chromium + Node.js notices in the default app (IDX-33); false when this build has none. */
export async function openRuntimeLicences(): Promise<boolean> {
  const file = runtimeLicencesPath(process.resourcesPath, existsSync);
  if (!file) return false;
  return (await shell.openPath(file)) === '';
}

/** Image size via nativeImage, else `sips` (HEIC/AVIF and other formats nativeImage may not decode). */
async function imageSize(path: string): Promise<ImageInfo | null> {
  // IDX-224: the header gives the true pixel size (nativeImage reports points for a `@2x` name); decoders are the fallback.
  const fromHeader = pixelSize(await readFile(path).catch(() => new Uint8Array()));
  if (fromHeader) return fromHeader;
  const img = nativeImage.createFromPath(path);
  if (!img.isEmpty()) return img.getSize();
  const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', path], { timeout: SHELL_TIMEOUT_MS.sips });
  const w = /pixelWidth:\s*(\d+)/.exec(stdout)?.[1];
  const h = /pixelHeight:\s*(\d+)/.exec(stdout)?.[1];
  return w && h ? { width: Number(w), height: Number(h) } : null;
}

/** Re-encode with `sips` (scaled to `maxEdge`) as PNG; a PNG still over the byte limit becomes a JPEG. */
async function reencode(path: string, maxEdge: number | null, outPng: string): Promise<string | null> {
  await mkdir(join(outPng, '..'), { recursive: true });
  // `sips -Z` scales up as well as down: only pass it when the image is over the edge limit.
  const scale = maxEdge === null ? [] : ['-Z', String(maxEdge)];
  await run('sips', [...scale, '-s', 'format', 'png', path, '--out', outPng], { timeout: SHELL_TIMEOUT_MS.sips });
  if ((await stat(outPng)).size <= COMPOSER.imageMaxBytes) return outPng;
  const outJpg = outPng.replace(/\.png$/, '.jpg');
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(IMAGE_JPEG_QUALITY), outPng, '--out', outJpg], { timeout: SHELL_TIMEOUT_MS.sips });
  return outJpg;
}

/** IDX-45: validate / normalise attachment paths (see attachments.ts). */
export function prepareAttachmentsIn(dir: string, paths: readonly string[]): Promise<PreparedAttachment[]> {
  return prepareAttachments(paths, {
    stat: async (p) => { const s = await stat(p); return { isDirectory: s.isDirectory(), size: s.size }; },
    store: (p) => storeImage(p, dir),
    imageSize,
    reencode,
    outDir: dir,
    newId: randomUUID,
  });
}
