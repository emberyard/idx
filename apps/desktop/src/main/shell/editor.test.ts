import { describe, expect, it, vi } from 'vitest';
import { editorAttempts, findOnPath, openInEditor } from './editor';

const found = (names: Record<string, string>) => (n: string): string | null => names[n] ?? null;

describe('editorAttempts', () => {
  it('cursor: CLI on PATH first, then open -a Cursor', () => {
    expect(editorAttempts('cursor', '/p/a.ts', found({ cursor: '/opt/homebrew/bin/cursor' }))).toEqual([
      { kind: 'exec', command: '/opt/homebrew/bin/cursor', args: ['/p/a.ts'] },
      { kind: 'exec', command: 'open', args: ['-a', 'Cursor', '/p/a.ts'] },
    ]);
  });
  it('vscode without the code CLI falls straight to open -a', () => {
    expect(editorAttempts('vscode', '/p', found({}))).toEqual([{ kind: 'exec', command: 'open', args: ['-a', 'Visual Studio Code', '/p'] }]);
  });
  it('default uses the OS handler', () => {
    expect(editorAttempts('default', '/p', found({}))).toEqual([{ kind: 'openPath' }]);
  });
});

describe('openInEditor', () => {
  it('stops at the first attempt that works', async () => {
    const exec = vi.fn(async (cmd: string) => cmd === 'open');
    expect(await openInEditor('cursor', '/p', { findOnPath: found({ cursor: '/bin/cursor' }), exec, openPath: async () => false })).toBe(true);
    expect(exec.mock.calls.map((c) => c[0])).toEqual(['/bin/cursor', 'open']);
  });
  it('false when nothing works or the path is not absolute', async () => {
    const deps = { findOnPath: found({}), exec: async () => false, openPath: async () => false };
    expect(await openInEditor('vscode', '/p', deps)).toBe(false);
    expect(await openInEditor('default', 'rel/p', { ...deps, openPath: async () => true })).toBe(false);
  });
});

describe('findOnPath', () => {
  it('searches PATH plus the usual GUI-missing bins', () => {
    const ok = new Set(['/opt/homebrew/bin/code']);
    expect(findOnPath('code', '/usr/bin:/bin', '/Users/r', (p) => ok.has(p))).toBe('/opt/homebrew/bin/code');
    expect(findOnPath('cursor', '/usr/bin', '/Users/r', () => false)).toBeNull();
  });
});
