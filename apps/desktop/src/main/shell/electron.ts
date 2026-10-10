import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { accessSync, constants as fsConstants } from 'node:fs';
import { dialog, shell, type BrowserWindow } from 'electron';
import type { EditorChoice } from '../../shared/bridge';
import { findOnPath, openInEditor } from './editor';
import { SCREENSHOT_MAX_AGE_MS } from '@idx/protocol/config-desktop';
import { findLastScreenshot, parseScreencaptureLocation, type DirEntry } from './screenshots';

const run = promisify(execFile);

async function readScreencaptureLocation(): Promise<string | null> {
  try {
    const { stdout } = await run('defaults', ['read', 'com.apple.screencapture', 'location'], { timeout: 2_000 });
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

export async function pickFolder(win: BrowserWindow | undefined): Promise<string | null> {
  const options = { properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

export function revealInFinder(absPath: string): void {
  shell.showItemInFolder(absPath);
}

const isExecutable = (p: string): boolean => {
  try { accessSync(p, fsConstants.X_OK); return true; } catch { return false; }
};

export function openPathInEditor(absPath: string, editor: EditorChoice): Promise<boolean> {
  return openInEditor(editor, absPath, {
    findOnPath: (name) => findOnPath(name, process.env['PATH'] ?? '', homedir(), isExecutable),
    exec: async (command, args) => {
      try { await run(command, args, { timeout: 10_000 }); return true; } catch { return false; }
    },
    openPath: async (p) => (await shell.openPath(p)) === '',
  });
}
