import { isAbsolute, join } from 'node:path';
import { EDITORS, type EditorChoice, type EditorId } from '@idx/protocol/config';

export type Editor = EditorChoice;
export type EditorAttempt = { kind: 'exec'; command: string; args: string[] } | { kind: 'openPath' };

export interface DetectDeps {
  /** Paths Spotlight knows for a bundle id (`mdfind kMDItemCFBundleIdentifier == …`). */
  mdfind(bundleId: string): Promise<string[]>;
  exists(path: string): boolean;
}

/** Installed editors, in EDITORS order. Spotlight by bundle id first (any folder), else /Applications/<app>.app. */
export async function detectEditors(d: DetectDeps): Promise<EditorId[]> {
  const hits = await Promise.all(EDITORS.map(async (e) => {
    const spotlight = await d.mdfind(e.bundleId).catch(() => [] as string[]);
    return spotlight.length > 0 || d.exists(`/Applications/${e.app}.app`);
  }));
  return EDITORS.filter((_, i) => hits[i]).map((e) => e.id);
}

/** Apps launched from Finder get a minimal PATH; also look where editor CLIs usually live. */
const EXTRA_BINS = ['/usr/local/bin', '/opt/homebrew/bin'];

export function findOnPath(name: string, pathEnv: string, home: string, isExecutable: (p: string) => boolean): string | null {
  const dirs = [...pathEnv.split(':').filter(Boolean), ...EXTRA_BINS, join(home, '.local/bin')];
  for (const dir of new Set(dirs)) {
    const candidate = join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function editorAttempts(editor: Editor, path: string, find: (name: string) => string | null): EditorAttempt[] {
  if (editor === 'default') return [{ kind: 'openPath' }];
  const e = EDITORS.find((x) => x.id === editor);
  if (!e) return [{ kind: 'openPath' }];
  const cli = find(e.cli);
  return [
    ...(cli ? [{ kind: 'exec' as const, command: cli, args: [path] }] : []),
    { kind: 'exec', command: 'open', args: ['-a', e.app, path] },
  ];
}

export interface EditorDeps {
  findOnPath(name: string): string | null;
  /** Resolves true when the command exited 0. */
  exec(command: string, args: string[]): Promise<boolean>;
  /** Resolves true when the OS opened the path. */
  openPath(path: string): Promise<boolean>;
}

export async function openInEditor(editor: Editor, path: string, d: EditorDeps): Promise<boolean> {
  if (!isAbsolute(path) || path.includes('\0')) return false;
  for (const a of editorAttempts(editor, path, (n) => d.findOnPath(n))) {
    const ok = a.kind === 'openPath' ? await d.openPath(path) : await d.exec(a.command, a.args);
    if (ok) return true;
  }
  return false;
}
