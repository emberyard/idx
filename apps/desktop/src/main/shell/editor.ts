import { isAbsolute, join } from 'node:path';
import { EDITORS, cliBinaryNames, type EditorChoice, type EditorId } from '@idx/protocol/config';

export type Editor = EditorChoice;
export type EditorAttempt = { kind: 'exec'; command: string; args: string[] } | { kind: 'openPath' };

export interface DetectDeps {
  /** Paths Spotlight knows for a bundle id (`mdfind kMDItemCFBundleIdentifier == …`). */
  mdfind(bundleId: string): Promise<string[]>;
  exists(path: string): boolean;
}

/** Installed editors, in EDITORS order. Spotlight by bundle id first (any folder), else /Applications/<app>.app. */
export async function detectEditors(d: DetectDeps, platform = 'darwin'): Promise<EditorId[]> {
  if (platform !== 'darwin') {
    // No Spotlight off macOS. Xcode is a Mac app. A known CLI on a usual path counts as installed.
    const roots = platform === 'win32'
      ? ['C:/Program Files', 'C:/Program Files (x86)']
      : ['/usr/bin', '/usr/local/bin', '/snap/bin', `${process.env.HOME ?? ''}/.local/bin`];
    return EDITORS.filter((e) => e.id !== 'xcode' && roots.some((root) => root && d.exists(`${root}/${e.cli}`))).map((e) => e.id);
  }
  const hits = await Promise.all(EDITORS.map(async (e) => {
    const spotlight = await d.mdfind(e.bundleId).catch(() => [] as string[]);
    return spotlight.length > 0 || d.exists(`/Applications/${e.app}.app`);
  }));
  return EDITORS.filter((_, i) => hits[i]).map((e) => e.id);
}

/** Apps launched from Finder get a minimal PATH; also look where editor CLIs usually live. */
const EXTRA_BINS = ['/usr/local/bin', '/opt/homebrew/bin'];

export function findOnPath(name: string, pathEnv: string, home: string, isExecutable: (p: string) => boolean, platform = 'darwin'): string | null {
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = [...pathEnv.split(sep).filter(Boolean), ...(platform === 'win32' ? [] : EXTRA_BINS), join(home, '.local/bin')];
  const names = platform === 'win32' ? [...cliBinaryNames(name, 'win32'), `${name}.cmd`] : [name];
  for (const dir of new Set(dirs)) {
    for (const bin of names) {
      const candidate = join(dir, bin);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export function editorAttempts(editor: Editor, path: string, find: (name: string) => string | null, platform = 'darwin'): EditorAttempt[] {
  if (editor === 'default') return [{ kind: 'openPath' }];
  const e = EDITORS.find((x) => x.id === editor);
  if (!e) return [{ kind: 'openPath' }];
  const cli = find(e.cli);
  const openApp = platform === 'darwin' ? [{ kind: 'exec' as const, command: 'open', args: ['-a', e.app, path] }] : [];
  return [
    ...(cli ? [{ kind: 'exec' as const, command: cli, args: [path] }] : []),
    ...openApp,
    ...(platform === 'darwin' ? [] : [{ kind: 'openPath' as const }]),
  ];
}

export interface EditorDeps {
  findOnPath(name: string): string | null;
  /** Resolves true when the command exited 0. */
  exec(command: string, args: string[]): Promise<boolean>;
  /** Resolves true when the OS opened the path. */
  openPath(path: string): Promise<boolean>;
}

export async function openInEditor(editor: Editor, path: string, d: EditorDeps, platform = 'darwin'): Promise<boolean> {
  if (!isAbsolute(path) || path.includes('\0')) return false;
  for (const a of editorAttempts(editor, path, (n) => d.findOnPath(n), platform)) {
    const ok = a.kind === 'openPath' ? await d.openPath(path) : await d.exec(a.command, a.args);
    if (ok) return true;
  }
  return false;
}
