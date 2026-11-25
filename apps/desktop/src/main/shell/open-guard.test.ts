import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { OPEN_PATH_SAFETY } from '@idx/protocol/config-desktop';
import { openInEditor } from './editor';
import { decideOpen, guardedOpenPath, nearestExisting, runnableAncestor, type GuardedOpenDeps } from './open-guard';

// IDX-1333 (security review finding 4): a real folder on disk, so symlinks and execute bits are the OS's own.
const T = realpathSync(mkdtempSync(join(tmpdir(), 'idx-open-guard-')));
afterAll(() => { rmSync(T, { recursive: true, force: true }); });
const file = (rel: string, body = 'x', mode?: number): string => {
  const p = join(T, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, body);
  if (mode !== undefined) chmodSync(p, mode);
  return p;
};
const dir = (rel: string): string => { const p = join(T, rel); mkdirSync(p, { recursive: true }); return p; };

const deps = () => ({
  realpath: (p: string) => realpath(p),
  stat: async (p: string) => { try { const s = await stat(p); return { isFile: s.isFile(), isDirectory: s.isDirectory(), mode: s.mode }; } catch { return null; } },
  openPath: vi.fn(async (_p: string) => true),
  showItemInFolder: vi.fn((_p: string) => {}),
}) satisfies GuardedOpenDeps;

describe('IDX-1333 a bundle or a runnable is revealed in Finder, never opened', () => {
  it.each(OPEN_PATH_SAFETY.runnableExtensions.map((ext) => [ext]))('%s is revealed, openPath never called', async (ext) => {
    const p = ext === '.app' || ext === '.workflow' || ext === '.action' || ext === '.scptd' ? dir(`ext/Thing${ext}`) : file(`ext/thing${ext}`);
    const d = deps();
    expect(await guardedOpenPath(p, d)).toBe(true);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder).toHaveBeenCalledWith(p);
  });

  it('the extension check ignores case (APFS opens Evil.APP the same way)', async () => {
    const p = dir('case/Evil.APP');
    expect(await decideOpen(p, deps())).toEqual({ kind: 'reveal', path: p });
  });

  it('an .app bundle folder (macOS launches it) is revealed', async () => {
    const app = dir('apps/Evil.app/Contents/MacOS');
    expect(await decideOpen(join(app, '..', '..'), deps())).toEqual({ kind: 'reveal', path: join(T, 'apps/Evil.app') });
  });

  it('a path inside an .app is revealed as the bundle, even a plain document in it', async () => {
    const bin = file('inside/Evil.app/Contents/MacOS/evil', '#!/bin/sh\necho hi', 0o755);
    const plist = file('inside/Evil.app/Contents/Info.plist', '<plist/>');
    const d = deps();
    await guardedOpenPath(bin, d);
    await guardedOpenPath(plist, d);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder.mock.calls).toEqual([[join(T, 'inside/Evil.app')], [join(T, 'inside/Evil.app')]]);
  });

  it('a symlink to an .app is resolved first and the bundle is revealed', async () => {
    const app = dir('sym/Real.app');
    const link = join(T, 'sym/innocent-folder');
    symlinkSync(app, link);
    const d = deps();
    expect(await guardedOpenPath(link, d)).toBe(true);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder).toHaveBeenCalledWith(app);
  });

  it('a symlink to a file inside an .app is revealed as the bundle', async () => {
    const bin = file('sym2/X.app/Contents/MacOS/x', 'bin', 0o755);
    const link = join(T, 'sym2/readme.txt');
    symlinkSync(bin, link);
    expect(await decideOpen(link, deps())).toEqual({ kind: 'reveal', path: join(T, 'sym2/X.app') });
  });

  it('a link NAMED like a bundle is refused too', async () => {
    const plain = dir('sym3/plain');
    const link = join(T, 'sym3/Looks.app');
    symlinkSync(plain, link);
    expect((await decideOpen(link, deps())).kind).toBe('reveal');
  });

  it('an executable with no extension (Terminal would run it) is revealed', async () => {
    const p = file('bin/run-me', '#!/bin/sh\necho hi', 0o755);
    const d = deps();
    await guardedOpenPath(p, d);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder).toHaveBeenCalledWith(p);
  });

  it('an executable with an unknown extension is revealed; one with a document extension still opens', async () => {
    expect((await decideOpen(file('bin/tool.weird', 'x', 0o755), deps())).kind).toBe('reveal');
    expect(await decideOpen(file('bin/notes.md', '# hi', 0o755), deps())).toEqual({ kind: 'open', path: join(T, 'bin/notes.md') });
  });

  it('a normal document still opens with the default app', async () => {
    const p = file('docs/report.pdf', '%PDF');
    const d = deps();
    expect(await guardedOpenPath(p, d)).toBe(true);
    expect(d.openPath).toHaveBeenCalledWith(p);
    expect(d.showItemInFolder).not.toHaveBeenCalled();
  });

  it('a file with no extension and no execute bit still opens (IDX-1410: in the text editor, nothing runs)', async () => {
    const p = file('docs/LICENSE', 'MIT', 0o644);
    expect(await decideOpen(p, deps())).toEqual({ kind: 'text', path: p });
  });

  it('IDX-1419: a .jsonl log opens in the text editor (macOS has no app for it); .log keeps its own app', async () => {
    const j = file('logs/main.jsonl', '{"msg":"x"}\n', 0o644);
    expect(await decideOpen(j, deps())).toEqual({ kind: 'text', path: j });
    const l = file('logs/STATUS.log', 'step\n', 0o644);
    expect(await decideOpen(l, deps())).toEqual({ kind: 'open', path: l });
  });

  it('a plain folder is revealed by default (finding 4b); the gone-page fallback may open a plain folder', async () => {
    const p = dir('plain/folder');
    expect(await decideOpen(p, deps())).toEqual({ kind: 'reveal', path: p });
    expect(await decideOpen(p, deps(), 'open')).toEqual({ kind: 'open', path: p });
    expect(await decideOpen(dir('plain/B.app'), deps(), 'open')).toEqual({ kind: 'reveal', path: join(T, 'plain/B.app') });
  });

  it('a missing path opens nothing', async () => {
    const d = deps();
    expect(await guardedOpenPath(join(T, 'nope/missing.txt'), d)).toBe(false);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder).not.toHaveBeenCalled();
  });

  it('the editor "default" (the setting when none is chosen) goes through the guard', async () => {
    const app = dir('editor/Evil.app');
    const d = deps();
    const ok = await openInEditor('default', app, { findOnPath: () => null, exec: async () => false, openPath: (p) => guardedOpenPath(p, d) }, 'darwin');
    expect(ok).toBe(true);
    expect(d.openPath).not.toHaveBeenCalled();
    expect(d.showItemInFolder).toHaveBeenCalledWith(app);
  });

  it('runnableAncestor finds the outermost bundle; nearestExisting walks up to a folder that is there', () => {
    expect(runnableAncestor('/x/A.app/Contents/Resources/B.app/y')).toBe('/x/A.app');
    expect(runnableAncestor('/x/report.html')).toBeNull();
    expect(nearestExisting(join(T, 'apps/Evil.app/missing/deeper'), (p) => p === join(T, 'apps/Evil.app'))).toBe(join(T, 'apps/Evil.app'));
  });
});

describe('IDX-1410 plain text with no app of its own opens in the text editor, never through the type lookup', () => {
  const textDeps = () => ({ ...deps(), openText: vi.fn(async (_p: string) => true) });
  it.each([['tasks/b85740z0m.output'], ['logs/run.out'], ['logs/NOTES'], ['logs/job.stderr'], ['logs/RUN.OUTPUT']])('%s → openText, openPath never called', async (rel) => {
    const p = file(`plain/${rel}`, 'step 1/40\n');
    const d = textDeps();
    expect(await decideOpen(p, d)).toEqual({ kind: 'text', path: p });
    expect(await guardedOpenPath(p, d)).toBe(true);
    expect(d.openText).toHaveBeenCalledWith(p);
    expect(d.openPath).not.toHaveBeenCalled();
  });
  it('a document with its own app still opens with it; a folder and a bundle keep their rules; an executable with no extension is still only revealed', async () => {
    const d = textDeps();
    const md = file('plain/readme.md', '# hi');
    await guardedOpenPath(md, d);
    expect(d.openPath).toHaveBeenCalledWith(md);
    // A .log has an app on macOS (Console, or the person's choice): it keeps it.
    const log = file('plain/server.log', 'x');
    await guardedOpenPath(log, d);
    expect(d.openPath).toHaveBeenCalledWith(log);
    expect(await decideOpen(dir('plain/folder'), d)).toEqual({ kind: 'reveal', path: join(T, 'plain/folder') });
    const exe = file('plain/run-me', '#!/bin/sh\necho hi', 0o755);
    expect(await decideOpen(exe, d)).toEqual({ kind: 'reveal', path: exe });
    expect(d.openText).not.toHaveBeenCalled();
  });
  it('the default editor ("Open with default app") on a .output file goes to openText', async () => {
    const p = file('plain/editor/x.output', 'a\n');
    const d = textDeps();
    const ok = await openInEditor('default', p, { findOnPath: () => null, exec: async () => false, openPath: (q) => guardedOpenPath(q, d) });
    expect(ok).toBe(true);
    expect(d.openText).toHaveBeenCalledWith(p);
    expect(d.openPath).not.toHaveBeenCalled();
  });
  it('off macOS (no openText) the path is opened as before', async () => {
    const p = file('plain/linux/x.log', 'a\n');
    const d = deps();
    await guardedOpenPath(p, d);
    expect(d.openPath).toHaveBeenCalledWith(p);
  });
});
