import { isAbsolute, join } from 'node:path';

export type Editor = 'cursor' | 'vscode' | 'default';
export type EditorAttempt = { kind: 'exec'; command: string; args: string[] } | { kind: 'openPath' };

const EDITORS: Record<Exclude<Editor, 'default'>, { cli: string; app: string }> = {
  cursor: { cli: 'cursor', app: 'Cursor' },
  vscode: { cli: 'code', app: 'Visual Studio Code' },
};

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
  const e = EDITORS[editor];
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
